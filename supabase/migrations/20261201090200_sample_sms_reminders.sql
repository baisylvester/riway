create table private.sample_sms_preferences (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  enabled boolean not null,
  revision integer not null check(revision>0),
  consent_version text not null check(consent_version='reorder-sms-sandbox-v1')
);
create table private.sample_sms_reminders (
  user_id uuid not null references private.sample_sms_preferences(user_id) on delete cascade,
  revision integer not null,
  status text not null default 'queued' check(status in ('queued','delivered','suppressed')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(user_id,revision)
);
create index sample_sms_queue on private.sample_sms_reminders(created_at,user_id) where status='queued';
alter table private.sample_sms_preferences enable row level security;
alter table private.sample_sms_reminders enable row level security;
revoke all on private.sample_sms_preferences,private.sample_sms_reminders from public,anon,authenticated,service_role;

create function private.my_sample_sms_preference()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('enabled',coalesce(p.enabled,false),'revision',coalesce(p.revision,0),
    'status',(select m.status from private.sample_sms_reminders m where m.user_id=p.user_id
      and (not p.enabled or m.revision=p.revision)
      order by m.revision desc limit 1))
  from (select private.app_user_id() as id) a left join private.sample_sms_preferences p on p.user_id=a.id
  where a.id is not null and current_setting('riway.sample_messaging_enabled',true)='on';
$$;

create function private.set_sample_sms_preference(p_enabled boolean,p_revision integer,p_version text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); prior private.sample_sms_preferences;
begin
  if actor is null or current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then
    raise exception 'Sample SMS unavailable' using errcode='42501'; end if;
  if p_enabled is null or p_version is distinct from 'reorder-sms-sandbox-v1' then
    raise exception 'Current sample consent required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,2901));
  select * into prior from private.sample_sms_preferences where user_id=actor for update;
  if p_revision is distinct from coalesce(prior.revision,0) then
    raise exception 'Sample SMS preference changed' using errcode='40001';
  end if;
  if p_enabled=coalesce(prior.enabled,false) then return; end if;
  insert into private.sample_sms_preferences(user_id,enabled,revision,consent_version) values(actor,p_enabled,1,p_version)
  on conflict(user_id) do update set enabled=excluded.enabled,revision=prior.revision+1;
  if not p_enabled then
    update private.sample_sms_reminders set status='suppressed' where user_id=actor and status='queued';
  end if;
  insert into public.audit_logs(actor_id,action,entity,entity_id) values(actor,
    case when p_enabled then 'SAMPLE_SMS_OPT_IN:reorder-sms-sandbox-v1' else 'SAMPLE_SMS_OPT_OUT' end,'app_users',actor::text);
end $$;

create function private.queue_sample_sms_reminder(p_revision integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); preference private.sample_sms_preferences;
begin
  if current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then return false; end if;
  select * into preference from private.sample_sms_preferences where user_id=actor for update;
  if not found or not preference.enabled or p_revision is distinct from preference.revision
    or private.optional_reminder_restricted(actor,'PH') then return false; end if;
  insert into private.sample_sms_reminders(user_id,revision) values(actor,preference.revision) on conflict do nothing;
  return true;
end $$;

-- Only the disposable fixture calls this routine. It returns a status and
-- never resolves a phone number or contacts a carrier.
create function private.deliver_sample_sms_reminder()
returns text language plpgsql security definer set search_path='' as $$
declare reminder private.sample_sms_reminders; next_status text;
begin
  if current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then return 'empty'; end if;
  select m.* into reminder from private.sample_sms_reminders m
    join private.sample_sms_preferences p using(user_id) where m.status='queued'
    order by m.created_at,m.user_id limit 1 for update of p skip locked;
  if not found then return 'empty'; end if;
  select case when p.enabled and p.revision=reminder.revision and not exists (
    select 1 from private.privacy_reminder_restrictions r where r.user_id=p.user_id and r.market='PH'
      and (r.released_at is null or reminder.created_at<=r.released_at))
    then 'delivered' else 'suppressed' end into next_status
    from private.sample_sms_preferences p where p.user_id=reminder.user_id;
  update private.sample_sms_reminders set status=next_status where user_id=reminder.user_id and revision=reminder.revision;
  return next_status;
end $$;

create function public.my_sample_sms_preference()
returns jsonb language sql stable security invoker set search_path='' as $$ select private.my_sample_sms_preference() $$;
create function public.set_sample_sms_preference(p_enabled boolean,p_revision integer,p_version text)
returns void language sql security invoker set search_path='' as $$ select private.set_sample_sms_preference(p_enabled,p_revision,p_version) $$;
create function public.queue_sample_sms_reminder(p_revision integer)
returns boolean language sql security invoker set search_path='' as $$ select private.queue_sample_sms_reminder(p_revision) $$;
create function public.deliver_sample_sms_reminder()
returns text language sql security invoker set search_path='' as $$ select private.deliver_sample_sms_reminder() $$;

revoke all on function private.my_sample_sms_preference(),public.my_sample_sms_preference(),
  private.set_sample_sms_preference(boolean,integer,text),public.set_sample_sms_preference(boolean,integer,text),
  private.queue_sample_sms_reminder(integer),public.queue_sample_sms_reminder(integer),
  private.deliver_sample_sms_reminder(),public.deliver_sample_sms_reminder() from public,anon,authenticated,service_role;
grant execute on function private.my_sample_sms_preference(),public.my_sample_sms_preference(),
  private.set_sample_sms_preference(boolean,integer,text),public.set_sample_sms_preference(boolean,integer,text),
  private.queue_sample_sms_reminder(integer),public.queue_sample_sms_reminder(integer) to authenticated;
grant execute on function private.deliver_sample_sms_reminder(),public.deliver_sample_sms_reminder() to service_role;

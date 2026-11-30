-- An approved restriction stops only optional reorder and replenishment email
-- for the case's market. It preserves consent, orders, and necessary notices.
create table private.privacy_reminder_restrictions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references private.privacy_requests(id),
  user_id uuid not null references public.app_users(id),
  market text not null references public.markets(code),
  applied_at timestamptz not null default clock_timestamp(),
  applied_by uuid not null references public.app_users(id),
  approval_reference text not null check(length(btrim(approval_reference)) between 3 and 120),
  released_at timestamptz,
  released_by uuid references public.app_users(id),
  release_reference text check(length(btrim(release_reference)) between 3 and 120),
  check ((released_at is null) = (released_by is null) and (released_at is null) = (release_reference is null)),
  check (released_at is null or released_at >= applied_at)
);
create unique index privacy_reminder_one_active
  on private.privacy_reminder_restrictions(user_id,market) where released_at is null;
create index privacy_reminder_history
  on private.privacy_reminder_restrictions(user_id,market,released_at);
alter table private.privacy_reminder_restrictions enable row level security;
revoke all on private.privacy_reminder_restrictions from public,anon,authenticated,service_role;

create function private.update_privacy_reminder_restriction(
  p_case uuid, p_revision integer, p_apply boolean, p_approval_reference text, p_message text
) returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.app_user_id();
  r private.privacy_requests;
  active private.privacy_reminder_restrictions;
  approval text:=btrim(p_approval_reference);
  reply text:=btrim(p_message);
begin
  if actor is null then raise exception 'Privacy staff access required' using errcode='42501'; end if;
  select * into r from private.privacy_requests where id=p_case for update;
  if not found or r.user_id=actor or not private.has_role(r.market,array['admin','compliance']) then
    raise exception 'Privacy request unavailable' using errcode='42501';
  end if;
  if p_revision is null or p_revision<>r.revision then
    raise exception 'Privacy request changed' using errcode='40001';
  end if;
  if r.kind<>'restriction' or r.verified_at is null or p_apply is null
      or approval is null or length(approval) not between 3 and 120 or approval ~ '[[:cntrl:]]'
      or reply is null or length(reply) not between 10 and 2000 or reply ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' then
    raise exception 'An approved, verified restriction case and customer reply are required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(r.user_id::text||':'||r.market,7632));
  select * into active from private.privacy_reminder_restrictions
    where user_id=r.user_id and market=r.market and released_at is null;
  if p_apply then
    if r.status<>'in_review' or active.id is not null then
      raise exception 'The case is not ready or a restriction already exists' using errcode='22023';
    end if;
    insert into private.privacy_reminder_restrictions(case_id,user_id,market,applied_by,approval_reference)
      values(r.id,r.user_id,r.market,actor,approval);
  else
    if active.id is null or active.case_id<>r.id then
      raise exception 'Open the case that applied the restriction' using errcode='22023';
    end if;
    update private.privacy_reminder_restrictions
      set released_at=clock_timestamp(),released_by=actor,release_reference=approval
      where id=active.id;
  end if;

  update private.privacy_requests set revision=revision+1,updated_at=clock_timestamp() where id=r.id;
  insert into private.privacy_request_events(request_id,actor_id,revision,by_staff,status,message)
    values(r.id,actor,r.revision+1,true,r.status,reply);
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,case when p_apply then 'PRIVACY_REMINDER_RESTRICTED' else 'PRIVACY_REMINDER_RESTRICTION_RELEASED' end,
      'privacy_requests',r.id::text);
  return r.revision+1;
end $$;
create function public.update_privacy_reminder_restriction(
  p_case uuid, p_revision integer, p_apply boolean, p_approval_reference text, p_message text
) returns integer language sql security invoker set search_path='' as $$
  select private.update_privacy_reminder_restriction(p_case,p_revision,p_apply,p_approval_reference,p_message)
$$;

alter function private.get_privacy_request(uuid,boolean,integer) rename to get_privacy_request_before_reminder_restriction;
create function private.get_privacy_request(p_id uuid,p_staff boolean,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb:=private.get_privacy_request_before_reminder_restriction(p_id,p_staff,p_page);
  active_case uuid;
begin
  if result->>'kind'<>'restriction' then return result; end if;
  select hold.case_id into active_case
    from private.privacy_requests r join private.privacy_reminder_restrictions hold using(user_id,market)
    where r.id=p_id and hold.released_at is null;
  return result||jsonb_build_object('reminderRestriction',jsonb_build_object(
    'active',active_case is not null,
    'appliedByThisCase',coalesce(active_case=p_id,false)));
end $$;
create or replace function public.get_privacy_request(p_id uuid,p_staff boolean default false,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.get_privacy_request(p_id,p_staff,p_page)
$$;

create function private.optional_reminder_restricted(p_user uuid,p_market text)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.privacy_reminder_restrictions
    where user_id=p_user and market=p_market and released_at is null)
$$;

create function private.my_reminder_restrictions()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.app_user_id();
begin
  if actor is null then raise exception 'Sign in required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(market order by market)
    from private.privacy_reminder_restrictions where user_id=actor and released_at is null),'[]'::jsonb);
end $$;
create function public.my_reminder_restrictions()
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.my_reminder_restrictions()
$$;

alter function private.notification_authorized(uuid,uuid) rename to notification_authorized_before_privacy_restriction;
create function private.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.notification_authorized_before_privacy_restriction(job,token),false)
    and not exists(
      select 1 from private.notification_jobs j
      where j.id=job and j.kind in ('reorder_reminder','replenishment_reminder')
        and (coalesce(j.context->>'market','') not in ('PH','SG','MY') or exists(
          select 1 from private.privacy_reminder_restrictions r
          where r.user_id=j.user_id and r.market=j.context->>'market'
            and (r.released_at is null or j.created_at<=r.released_at)
        ))
    )
$$;
create or replace function public.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select private.notification_authorized(job,token)
$$;

alter function private.export_my_data() rename to export_my_data_before_reminder_restrictions;
create function private.export_my_data()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  document jsonb:=private.export_my_data_before_reminder_restrictions();
  actor uuid:=private.app_user_id();
  history jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'caseId',case_id,'market',market,'appliedAt',applied_at,'releasedAt',released_at
  ) order by applied_at,id),'[]'::jsonb) into history
    from private.privacy_reminder_restrictions where user_id=actor;
  return document||jsonb_build_object('optionalReminderRestrictions',history);
end $$;
create or replace function public.export_my_data()
returns jsonb language sql security invoker set search_path='' as $$
  select private.export_my_data()
$$;

revoke all on function
  private.update_privacy_reminder_restriction(uuid,integer,boolean,text,text),
  public.update_privacy_reminder_restriction(uuid,integer,boolean,text,text),
  private.get_privacy_request_before_reminder_restriction(uuid,boolean,integer),
  private.get_privacy_request(uuid,boolean,integer), public.get_privacy_request(uuid,boolean,integer),
  private.optional_reminder_restricted(uuid,text),
  private.my_reminder_restrictions(), public.my_reminder_restrictions(),
  private.notification_authorized_before_privacy_restriction(uuid,uuid),
  private.notification_authorized(uuid,uuid), public.notification_authorized(uuid,uuid),
  private.export_my_data_before_reminder_restrictions(),
  private.export_my_data(),public.export_my_data()
  from public,anon,authenticated,service_role;
grant execute on function
  private.update_privacy_reminder_restriction(uuid,integer,boolean,text,text),
  public.update_privacy_reminder_restriction(uuid,integer,boolean,text,text),
  private.get_privacy_request(uuid,boolean,integer), public.get_privacy_request(uuid,boolean,integer),
  private.my_reminder_restrictions(), public.my_reminder_restrictions(),
  private.export_my_data(),public.export_my_data()
  to authenticated;
grant execute on function private.notification_authorized(uuid,uuid),
  public.notification_authorized(uuid,uuid) to service_role;

-- Skip restricted markets before scanning the bounded candidate queue.
create or replace function private.queue_reorder_reminders()returns integer language plpgsql security definer set search_path='' as $$
declare candidate record;r uuid;total integer:=0;begin
 for candidate in
 select o.id as order_id,o.user_id,o.market,i.product_id,p.replenishment_days as cycle_days,p.reorder_lead_days as lead_days,p.reorder_timing_reference,
 o.created_at+make_interval(days=>p.replenishment_days*i.quantity)as due_at,pref.revision,pref.unsubscribe_token
 from public.orders o join public.order_items i on i.order_id=o.id join public.products p on p.id=i.product_id
 join private.reorder_preferences pref on pref.user_id=o.user_id and pref.email_enabled
 join public.product_offers f on f.product_id=p.id and f.market=o.market join public.markets market_policy on market_policy.code=o.market
 join public.inventory stock on stock.product_id=p.id and stock.market=o.market
 where not private.optional_reminder_restricted(o.user_id,o.market)
 and o.payment_status='paid' and o.refunded_minor=0
 and not exists(select 1 from private.return_cases rc where rc.order_id=o.id and rc.status in('open','in_review'))
 and o.status in('paid','fulfilling','shipped','delivered')and p.status='published'
 and p.replenishment_days is not null and p.reorder_lead_days is not null and f.regulatory_approved and market_policy.online_sales_approved and market_policy.payments_ready and stock.on_hand>stock.reserved
 and o.created_at+make_interval(days=>p.replenishment_days*i.quantity)>now()
 and o.created_at+make_interval(days=>p.replenishment_days*i.quantity-p.reorder_lead_days)<=now()
 and not exists(select 1 from public.orders later join public.order_items li on li.order_id=later.id
  where later.user_id=o.user_id and later.market=o.market and li.product_id=p.id and later.payment_status='paid'
  and later.status in('paid','fulfilling','shipped','delivered')and(later.created_at,later.id)>(o.created_at,o.id))
 and not exists(select 1 from private.reorder_reminders rr where rr.order_id=o.id and rr.product_id=p.id)
 order by o.created_at limit 100 loop
  insert into private.reorder_reminders(user_id,order_id,product_id,due_at,cycle_days,lead_days,timing_reference,consent_revision)
  values(candidate.user_id,candidate.order_id,candidate.product_id,candidate.due_at,candidate.cycle_days,candidate.lead_days,candidate.reorder_timing_reference,candidate.revision)
  on conflict do nothing returning id into r;
  if r is not null then
   insert into private.notification_jobs(user_id,kind,reference,context,created_at)values(candidate.user_id,'reorder_reminder',r,jsonb_build_object('orderId',candidate.order_id,'market',candidate.market,'unsubscribeToken',candidate.unsubscribe_token),clock_timestamp());total:=total+1;
  end if;
 end loop;return total;
end $$;

create or replace function private.replenishment_reminder_candidates()
returns table (
 schedule_id uuid, user_id uuid, market text, cycle integer, due_at timestamptz, lead_days integer,
 timing_reference text, consent_revision integer, unsubscribe_token uuid
) language sql stable security invoker set search_path='' as $$
 select s.id,s.user_id,s.market,s.cycle,s.next_due_at,p.reorder_lead_days,p.reorder_timing_reference,
  pref.revision,pref.unsubscribe_token
 from private.replenishment_schedules s
 join private.replenishment_rules r on r.id=s.rule_id and r.withdrawn_at is null
 join private.reorder_preferences pref on pref.user_id=s.user_id and pref.email_enabled
 join public.products p on p.id=s.product_id and p.category<>'Packages' and p.status='published'
 join public.product_offers f on f.product_id=s.product_id and f.market=s.market
 join public.markets m on m.code=s.market
 join public.inventory stock on stock.product_id=s.product_id and stock.market=s.market
 join public.orders source on source.id=s.source_order_id and source.user_id=s.user_id
 join public.sponsor_attributions a on a.user_id=s.user_id and a.distributor_id=s.sponsor_id
 join public.distributor_profiles d on d.user_id=s.sponsor_id and d.active and d.verified_at is not null
 left join lateral private.replenishment_current_order(s.id,s.cycle) renewal on true
 where not private.optional_reminder_restricted(s.user_id,s.market)
  and s.state='active' and p.reorder_lead_days is not null and p.reorder_timing_reference is not null
  and s.next_due_at>now()-interval '24 hours' and s.next_due_at<=now()+interval '30 days'
  and s.next_due_at<=now()+make_interval(days=>p.reorder_lead_days)
  and f.regulatory_approved and f.approval_reference is not null and s.quantity<=f.max_quantity
  and m.online_sales_approved and m.payments_ready and m.policy_reference is not null
  and stock.on_hand-stock.reserved>=s.quantity
  and source.payment_status='paid' and source.status in ('paid','fulfilling','shipped','delivered') and source.refunded_minor=0
  and not exists(select 1 from private.return_cases c where c.order_id=source.id and c.status in ('open','in_review'))
  and (renewal.id is null or (renewal.status='cancelled' and renewal.payment_status<>'paid'))
$$;

create or replace function private.queue_replenishment_reminders()
returns integer language sql security definer set search_path='' as $$
 with candidates as materialized (
  select c.* from private.replenishment_reminder_candidates() c
  where not exists(select 1 from private.replenishment_reminders r where r.schedule_id=c.schedule_id and r.cycle=c.cycle)
  order by c.due_at,c.schedule_id limit 100
 ), scheduled as (
  insert into private.replenishment_reminders(schedule_id,cycle,due_at,lead_days,timing_reference,consent_revision)
  select c.schedule_id,c.cycle,c.due_at,c.lead_days,c.timing_reference,c.consent_revision from candidates c
  on conflict(schedule_id,cycle) do nothing returning id,schedule_id,cycle
 ), queued as (
  insert into private.notification_jobs(user_id,kind,reference,context,created_at)
  select c.user_id,'replenishment_reminder',s.id,jsonb_build_object(
   'scheduleId',s.schedule_id,'market',c.market,'dueDate',to_char(c.due_at at time zone 'UTC','YYYY-MM-DD'),
   'unsubscribeToken',c.unsubscribe_token),clock_timestamp()
  from scheduled s join candidates c using(schedule_id,cycle) returning id
 )
 select count(*)::integer from queued
$$;

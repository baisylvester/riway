alter table private.notification_jobs drop constraint notification_jobs_kind_check;
alter table private.notification_jobs add constraint notification_jobs_kind_check check(kind in (
  'support_received','event_registered','inventory_alert','store_owner_onboarding','low_inventory_report',
  'membership_requested','membership_confirmed','order_shipped','order_delivered','sales_report',
  'order_confirmed','corporate_low_stock','consultation_update','consultation_reminder','reorder_reminder',
  'return_update','replenishment_reminder','test_renewal_payment_failed','test_event_ticket_paid','test_event_ticket_refunded',
  'worker_incident_alert'
));

create table private.worker_alert_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id),
  market text not null references public.markets(code),
  deployment text not null,
  worker text not null,
  threshold_minutes integer not null check(threshold_minutes between 2 and 60),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120),
  enabled boolean not null default true,
  updated_at timestamptz not null default clock_timestamp(),
  foreign key(deployment,worker) references private.integration_worker_observations(deployment,worker),
  unique(user_id,market,deployment,worker)
);
create index worker_alert_subscriptions_scope on private.worker_alert_subscriptions(deployment,market,worker,user_id) where enabled;
create table private.worker_alert_incidents (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references private.worker_alert_subscriptions(id),
  reason text not null check(reason in ('failed','late')),
  opened_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz
);
create unique index worker_alert_one_open_incident on private.worker_alert_incidents(subscription_id) where resolved_at is null;
alter table private.worker_alert_subscriptions enable row level security;
alter table private.worker_alert_incidents enable row level security;
revoke all on private.worker_alert_subscriptions,private.worker_alert_incidents from public,anon,authenticated,service_role;

create function private.save_worker_alert_subscription(p_market text,p_deployment text,p_worker text,p_threshold integer,p_reference text,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); sub uuid;
begin
  if actor is null or p_market is null or not private.has_role(p_market,array['admin','operations']) then
    raise exception 'Market operations access is required' using errcode='42501';
  end if;
  if p_enabled is true then
    if not exists(select 1 from private.integration_worker_observations where deployment=p_deployment and worker=p_worker) then
      raise exception 'Select an observed deployment worker' using errcode='22023';
    end if;
    insert into private.worker_alert_subscriptions(user_id,market,deployment,worker,threshold_minutes,approval_reference)
      values(actor,p_market,p_deployment,p_worker,p_threshold,btrim(p_reference))
    on conflict(user_id,market,deployment,worker) do update set threshold_minutes=excluded.threshold_minutes,
      approval_reference=excluded.approval_reference,enabled=true,updated_at=clock_timestamp()
    returning id into sub;
  elsif p_enabled is false then
    update private.worker_alert_subscriptions set enabled=false,updated_at=clock_timestamp()
      where user_id=actor and market=p_market and deployment=p_deployment and worker=p_worker and enabled returning id into sub;
    if sub is not null then
      update private.worker_alert_incidents set resolved_at=clock_timestamp() where subscription_id=sub and resolved_at is null;
    end if;
  else
    raise exception 'Select a subscription action' using errcode='22023';
  end if;
  if sub is not null then
    insert into public.audit_logs(actor_id,action,entity,entity_id) values(actor,
      case when p_enabled then 'WORKER_ALERT_SUBSCRIBED' else 'WORKER_ALERT_WITHDRAWN' end,'worker_alert_subscriptions',sub::text);
  end if;
end $$;

create function private.my_worker_alert_subscriptions(p_market text,p_deployment text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('worker',s.worker,'threshold',s.threshold_minutes,
    'approvalReference',s.approval_reference,'incidentOpenedAt',i.opened_at) order by s.worker),'[]'::jsonb)
  from private.worker_alert_subscriptions s left join private.worker_alert_incidents i on i.subscription_id=s.id and i.resolved_at is null
  where s.user_id=private.app_user_id() and s.market=p_market and s.deployment=p_deployment and s.enabled
    and p_market is not null and private.has_role(p_market,array['admin','operations'])
$$;

create function private.worker_alert_reason(o private.integration_worker_observations,threshold integer)
returns text language sql stable security definer set search_path='' as $$
  select case
    when o.outcome='disabled' then null
    when o.last_scheduled_at<=now()-make_interval(mins=>threshold) then 'late'
    when o.outcome='failed' and (o.last_success_at is null or o.last_success_at<=now()-make_interval(mins=>threshold)) then 'failed'
    else null end
$$;

create function private.queue_worker_alerts(p_deployment text)
returns integer language plpgsql security definer set search_path='' as $$
declare inserted integer;
begin
  if p_deployment is null or p_deployment !~ '^[a-z0-9][a-z0-9.-]{0,127}$' then
    raise exception 'Invalid deployment scope' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('worker-alerts:'||p_deployment,0)) then return 0; end if;
  update private.worker_alert_incidents i set resolved_at=clock_timestamp()
    from private.worker_alert_subscriptions s
    join private.integration_worker_observations o on o.deployment=s.deployment and o.worker=s.worker
    where i.subscription_id=s.id and i.resolved_at is null and s.deployment=p_deployment
      and (not s.enabled or private.worker_alert_reason(o,s.threshold_minutes) is null
        or not exists(select 1 from public.staff_roles r where r.user_id=s.user_id and r.market=s.market and r.role in ('admin','operations')));
  with incidents as (
    insert into private.worker_alert_incidents(subscription_id,reason)
      select s.id,private.worker_alert_reason(o,s.threshold_minutes)
      from private.worker_alert_subscriptions s
      join private.integration_worker_observations o on o.deployment=s.deployment and o.worker=s.worker
      where s.deployment=p_deployment and s.enabled and private.worker_alert_reason(o,s.threshold_minutes) is not null
        and exists(select 1 from public.staff_roles r where r.user_id=s.user_id and r.market=s.market and r.role in ('admin','operations'))
        and not exists(select 1 from private.worker_alert_incidents i where i.subscription_id=s.id and i.resolved_at is null)
      order by s.updated_at,s.id limit 100 on conflict(subscription_id) where resolved_at is null do nothing
      returning id,subscription_id,reason
  )
    insert into private.notification_jobs(user_id,kind,reference,context)
    select s.user_id,'worker_incident_alert',i.id,jsonb_build_object('market',s.market,'worker',s.worker,'reason',i.reason,'deployment',s.deployment)
      from incidents i join private.worker_alert_subscriptions s on s.id=i.subscription_id
    on conflict(kind,reference,user_id) do nothing;
  get diagnostics inserted=row_count;
  return inserted;
end $$;

alter function private.notification_authorized(uuid,uuid) rename to notification_authorized_before_worker_alerts;
create function private.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.notification_authorized_before_worker_alerts(job,token),false)
    and not exists(select 1 from private.notification_jobs j where j.id=job and j.kind='worker_incident_alert'
      and not exists(select 1 from private.worker_alert_incidents i join private.worker_alert_subscriptions s on s.id=i.subscription_id
        join private.integration_worker_observations o on o.deployment=s.deployment and o.worker=s.worker
        where i.id=j.reference and i.resolved_at is null and s.user_id=j.user_id and s.enabled
          and private.worker_alert_reason(o,s.threshold_minutes) is not null
          and exists(select 1 from public.staff_roles r where r.user_id=s.user_id and r.market=s.market and r.role in ('admin','operations'))))
$$;
create or replace function public.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security invoker set search_path='' as $$ select private.notification_authorized(job,token) $$;
create function public.save_worker_alert_subscription(p_market text,p_deployment text,p_worker text,p_threshold integer,p_reference text,p_enabled boolean)
returns void language sql security invoker set search_path='' as $$
  select private.save_worker_alert_subscription(p_market,p_deployment,p_worker,p_threshold,p_reference,p_enabled)
$$;
create function public.my_worker_alert_subscriptions(p_market text,p_deployment text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.my_worker_alert_subscriptions(p_market,p_deployment)
$$;
create function public.queue_worker_alerts(p_deployment text)
returns integer language sql security invoker set search_path='' as $$ select private.queue_worker_alerts(p_deployment) $$;
revoke all on function private.save_worker_alert_subscription(text,text,text,integer,text,boolean),
  public.save_worker_alert_subscription(text,text,text,integer,text,boolean),
  private.my_worker_alert_subscriptions(text,text),public.my_worker_alert_subscriptions(text,text),
  private.worker_alert_reason(private.integration_worker_observations,integer),
  private.queue_worker_alerts(text),public.queue_worker_alerts(text),
  private.notification_authorized_before_worker_alerts(uuid,uuid),private.notification_authorized(uuid,uuid),public.notification_authorized(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.save_worker_alert_subscription(text,text,text,integer,text,boolean),
  public.save_worker_alert_subscription(text,text,text,integer,text,boolean),
  private.my_worker_alert_subscriptions(text,text),public.my_worker_alert_subscriptions(text,text) to authenticated;
grant execute on function private.queue_worker_alerts(text),public.queue_worker_alerts(text),
  private.notification_authorized(uuid,uuid),public.notification_authorized(uuid,uuid) to service_role;

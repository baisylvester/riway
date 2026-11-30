-- Only scheduler identity, outcome and timestamps are stored. Read visibility
-- is market-scoped and includes counts rather than individual payment data.
create table private.integration_worker_observations (
  deployment text not null check(deployment ~ '^[a-z0-9][a-z0-9.-]{0,127}$'),
  worker text not null check(worker in ('payments','refunds','email','compensation')),
  outcome text not null check(outcome in ('succeeded','failed','disabled')),
  last_scheduled_at timestamptz not null,
  last_success_at timestamptz,
  primary key(deployment,worker)
);
alter table private.integration_worker_observations enable row level security;
revoke all on private.integration_worker_observations from public,anon,authenticated,service_role;

create function private.record_integration_worker_observation(
  p_deployment text,p_worker text,p_outcome text,p_scheduled_at timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_deployment is null or p_deployment !~ '^[a-z0-9][a-z0-9.-]{0,127}$'
    or p_worker is null or p_worker not in ('payments','refunds','email','compensation')
    or p_outcome is null or p_outcome not in ('succeeded','failed','disabled')
    or p_scheduled_at is null or not isfinite(p_scheduled_at)
    or p_scheduled_at < clock_timestamp()-interval '1 hour'
    or p_scheduled_at > clock_timestamp()+interval '2 minutes' then
    raise exception 'Invalid scheduler observation' using errcode='22023';
  end if;
  insert into private.integration_worker_observations as previous(deployment,worker,outcome,last_scheduled_at,last_success_at)
  values(p_deployment,p_worker,p_outcome,p_scheduled_at,case when p_outcome='succeeded' then p_scheduled_at end)
  on conflict(deployment,worker) do update set
    outcome=case when excluded.last_scheduled_at>previous.last_scheduled_at
      or (excluded.last_scheduled_at=previous.last_scheduled_at and excluded.outcome='succeeded')
      then excluded.outcome else previous.outcome end,
    last_scheduled_at=greatest(previous.last_scheduled_at,excluded.last_scheduled_at),
    last_success_at=greatest(previous.last_success_at,excluded.last_success_at);
  return true;
end $$;
create function public.record_integration_worker_observation(
  p_deployment text,p_worker text,p_outcome text,p_scheduled_at timestamptz
) returns boolean language sql security invoker set search_path='' as $$
  select private.record_integration_worker_observation(p_deployment,p_worker,p_outcome,p_scheduled_at)
$$;

create index notification_monitor_market on private.notification_jobs ((context->>'market'),status,created_at)
  where status in ('pending','processing','failed');

create function private.staff_integration_health(p_market text,p_deployment text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare queues jsonb;
begin
  if p_market is null or p_market not in ('PH','SG','MY')
    or not private.has_role(p_market,array['admin','operations']) then
    raise exception 'Market operations access required' using errcode='42501';
  end if;
  if p_deployment is not null and p_deployment !~ '^[a-z0-9][a-z0-9.-]{0,127}$' then
    raise exception 'Invalid deployment' using errcode='22023';
  end if;

  with queue_keys(id) as (
    values ('stripe_test'),('stripe_live'),('xendit_test'),('xendit_live'),
      ('refunds_test'),('refunds_live'),('market_email'),('compensation')
  ), recent as (
    select case when s.livemode then 'stripe_live' else 'stripe_test' end as id,
      s.phase in ('preparing','open','processing') as waiting,
      s.next_check_at as due_at,s.phase='review' as review,
      s.phase='failed' and s.updated_at>=now()-interval '1 day' as recent_failure
    from private.stripe_checkouts s join public.orders o on o.id=s.order_id
    where o.market=p_market and s.phase in ('preparing','open','processing','review','failed')
    union all
    select case when x.livemode then 'xendit_live' else 'xendit_test' end,
      x.phase in ('preparing','open'),x.next_check_at,x.phase='review',false
    from private.xendit_payments x
    where x.market=p_market and x.phase in ('preparing','open','review')
    union all
    select case when r.livemode then 'refunds_live' else 'refunds_test' end,
      r.phase in ('approved','processing','pending'),greatest(r.next_check_at,r.lease_until),
      r.phase='review',r.phase='failed' and r.updated_at>=now()-interval '1 day'
    from private.order_refunds r join public.orders o on o.id=r.order_id
    where o.market=p_market and r.phase in ('approved','processing','pending','review','failed')
    union all
    select 'market_email',j.status in ('pending','processing'),greatest(j.next_attempt_at,j.lease_until),
      false,j.status='failed' and j.created_at>=now()-interval '1 day'
    from private.notification_jobs j
    where j.context->>'market'=p_market and j.status in ('pending','processing','failed')
    union all
    select 'compensation',e.status in ('pending','processing') and held.reason is null,
      greatest(e.next_attempt_at,e.lease_until),held.reason is not null,
      e.status='failed' and e.created_at>=now()-interval '1 day'
    from private.compensation_volume_events e
    left join lateral (
      select case when e.status='pending' then private.compensation_hold_reason(e) end as reason
    ) held on true
    where e.market=p_market and e.status in ('pending','processing','failed')
  ), counts as (
    select k.id,count(*) filter(where r.waiting) as waiting,
      count(*) filter(where r.waiting and r.due_at<=now()) as due,
      count(*) filter(where r.review) as review,count(*) filter(where r.recent_failure) as recent_failure,
      min(r.due_at) filter(where r.waiting and r.due_at<=now()) as oldest_due
    from queue_keys k left join recent r on k.id=r.id group by k.id
  ) select jsonb_agg(jsonb_build_object('key',id,'waiting',waiting,'due',due,'review',review,
    'recentFailures',recent_failure,'oldestDueAt',oldest_due) order by id) into queues from counts;

  return jsonb_build_object(
    'market',p_market,'checkedAt',now(),'queues',queues,
    'workers',coalesce((select jsonb_agg(jsonb_build_object(
      'key',worker,'outcome',outcome,'lastScheduledAt',last_scheduled_at,'lastSuccessAt',last_success_at
    ) order by worker) from private.integration_worker_observations where deployment=p_deployment),'[]'::jsonb));
end $$;
create function public.staff_integration_health(p_market text,p_deployment text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.staff_integration_health(p_market,p_deployment)
$$;
revoke all on function
  private.record_integration_worker_observation(text,text,text,timestamptz),
  public.record_integration_worker_observation(text,text,text,timestamptz),
  private.staff_integration_health(text,text),public.staff_integration_health(text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.record_integration_worker_observation(text,text,text,timestamptz),
  public.record_integration_worker_observation(text,text,text,timestamptz) to service_role;
grant execute on function private.staff_integration_health(text,text),
  public.staff_integration_health(text,text) to authenticated;

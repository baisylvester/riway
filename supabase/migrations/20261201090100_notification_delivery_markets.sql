-- Freeze the source market when a job is queued so its delivery outcome can
-- appear in the authorized market dashboard without exposing recipient data.
create function private.notification_source_market(p_kind text,p_reference uuid,p_user uuid)
returns text language sql stable security invoker set search_path='' as $$
  select case
    when p_kind='support_received' then (
      select t.market from public.support_tickets t where t.id=p_reference and t.user_id=p_user)
    when p_kind='event_registered' then (
      select e.market from public.event_registrations r join public.content_entries e on e.id=r.event_id
      where r.id=p_reference and r.user_id=p_user)
    when p_kind in ('membership_requested','membership_confirmed') then (
      select e.market from private.membership_enrollments e where e.id=p_reference and e.user_id=p_user)
    when p_kind in ('order_shipped','order_delivered') then (
      select f.market from private.order_fulfilment_events f join public.orders o on o.id=f.order_id
      where f.id=p_reference and o.user_id=p_user)
  end;
$$;

create function private.freeze_notification_source_market()
returns trigger language plpgsql security definer set search_path='' as $$
declare source_market text;
begin
  source_market:=private.notification_source_market(new.kind,new.reference,new.user_id);
  if source_market is not null then
    new.context:=new.context||jsonb_build_object('market',source_market);
  end if;
  return new;
end $$;

create trigger freeze_notification_source_market before insert on private.notification_jobs
  for each row when (new.kind in ('support_received','event_registered','membership_requested',
    'membership_confirmed','order_shipped','order_delivered') and new.context->>'market' is null)
  execute function private.freeze_notification_source_market();

-- Backfill the existing dashboard window where the source has a stable market.
-- The market of an older event registration cannot be inferred after event edits.
with sourced as materialized (
  select id,private.notification_source_market(kind,reference,user_id) as market
  from private.notification_jobs where created_at>=now()-interval '7 days' and context->>'market' is null
    and kind in ('support_received','membership_requested','membership_confirmed','order_shipped','order_delivered')
)
update private.notification_jobs j set context=j.context||jsonb_build_object('market',s.market)
  from sourced s where j.id=s.id and s.market is not null;

revoke all on function private.notification_source_market(text,uuid,uuid),private.freeze_notification_source_market()
  from public,anon,authenticated,service_role;

alter table private.notification_jobs drop constraint notification_jobs_kind_check;
alter table private.notification_jobs add constraint notification_jobs_kind_check check(kind in (
  'support_received','event_registered','inventory_alert','store_owner_onboarding','low_inventory_report',
  'membership_requested','membership_confirmed','order_shipped','order_delivered','sales_report',
  'order_confirmed','corporate_low_stock','consultation_update','consultation_reminder','reorder_reminder',
  'return_update','replenishment_reminder','test_renewal_payment_failed','test_event_ticket_paid','test_event_ticket_refunded'
));

create or replace function private.enqueue_notification()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if TG_TABLE_NAME='event_registrations' then
    if exists(select 1 from private.test_event_ticket_policies where event_id=NEW.event_id) then return NEW; end if;
  end if;
  insert into private.notification_jobs(user_id,kind,reference)
    values(NEW.user_id,case when TG_TABLE_NAME='support_tickets' then 'support_received' else 'event_registered' end,NEW.id)
    on conflict(kind,reference,user_id) do nothing;
  return NEW;
end $$;

create function private.queue_trial_ticket_status()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if OLD.status is distinct from NEW.status and NEW.status in ('paid','refunded') then
    insert into private.notification_jobs(user_id,kind,reference,context)
      select NEW.user_id,'test_event_ticket_'||NEW.status,NEW.id,jsonb_build_object('path',NEW.checkout_path,'market',e.market)
        from public.content_entries e where id=NEW.event_id
      on conflict(kind,reference,user_id) do nothing;
  end if;
  return NEW;
end $$;
create trigger test_ticket_status_notice after update of status on private.test_event_tickets
  for each row execute function private.queue_trial_ticket_status();

create function private.queue_trial_renewal_failure()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if NEW.phase='failed' and OLD.phase is distinct from NEW.phase and not NEW.livemode
    and NEW.test_mandate_id is not null and NEW.test_dispatch_at is not null and NEW.payment_intent is not null then
    insert into private.notification_jobs(user_id,kind,reference,context)
      select o.user_id,'test_renewal_payment_failed',NEW.id,jsonb_build_object('market',o.market)
        from public.orders o where o.id=NEW.order_id
      on conflict(kind,reference,user_id) do nothing;
  end if;
  return NEW;
end $$;
create trigger test_renewal_failure_notice after update of phase on private.stripe_checkouts
  for each row execute function private.queue_trial_renewal_failure();

alter function private.notification_authorized(uuid,uuid) rename to notification_authorized_before_sandbox_payment;
create function private.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.notification_authorized_before_sandbox_payment(job,token),false)
    and coalesce((select case j.kind
      when 'test_renewal_payment_failed' then exists(
        select 1 from private.stripe_checkouts c
        join private.test_replenishment_mandates m on m.id=c.test_mandate_id
        join private.replenishment_schedules s on s.id=m.schedule_id
        where c.id=j.reference and c.phase='failed' and not c.livemode and c.test_dispatch_at is not null
          and s.user_id=j.user_id and s.state='active' and s.cycle=c.test_mandate_cycle)
      when 'test_event_ticket_paid' then exists(
        select 1 from private.test_event_tickets t join public.content_entries e on e.id=t.event_id
        where t.id=j.reference and t.user_id=j.user_id and t.status='paid'
          and e.status='published' and coalesce(e.unpublish_at>now(),true))
      when 'test_event_ticket_refunded' then exists(
        select 1 from private.test_event_tickets t where t.id=j.reference and t.user_id=j.user_id and t.status='refunded')
      else true end from private.notification_jobs j where j.id=job),false)
$$;
create or replace function public.notification_authorized(job uuid,token uuid)
returns boolean language sql stable security invoker set search_path='' as $$ select private.notification_authorized(job,token) $$;
revoke all on function private.queue_trial_ticket_status(),private.queue_trial_renewal_failure(),
  private.notification_authorized_before_sandbox_payment(uuid,uuid),private.notification_authorized(uuid,uuid),
  public.notification_authorized(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.notification_authorized(uuid,uuid),public.notification_authorized(uuid,uuid) to service_role;

alter function private.export_my_data() rename to export_my_data_before_sandbox_tickets;
create function private.export_my_data()
returns jsonb language plpgsql security definer set search_path='' as $$
declare data jsonb:=private.export_my_data_before_sandbox_tickets(); booking jsonb; actor uuid:=private.app_user_id();
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'eventId',event_id,'status',status,'createdAt',created_at,'paidAt',paid_at,'refundedAt',refunded_at,
      'amountMinor',amount_minor,'currency',currency
    ) order by created_at,id),'[]'::jsonb) into booking from private.test_event_tickets where user_id=actor;
  return data||jsonb_build_object('sandboxEventTickets',booking);
end $$;
create or replace function public.export_my_data()
returns jsonb language sql security invoker set search_path='' as $$ select private.export_my_data() $$;
revoke all on function private.export_my_data_before_sandbox_tickets(),private.export_my_data(),public.export_my_data()
  from public,anon,authenticated,service_role;
grant execute on function private.export_my_data(),public.export_my_data() to authenticated;

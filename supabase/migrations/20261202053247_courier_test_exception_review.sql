-- The carrier ledger accepts references of up to 80 characters. Preserve the
-- exact reference when copying a verified shipment into the order timeline.
alter table private.order_fulfilment_events
  drop constraint order_fulfilment_events_tracking_number_check,
  add constraint order_fulfilment_events_tracking_number_check
    check(tracking_number ~ '^[A-Za-z0-9][A-Za-z0-9 -]{2,78}[A-Za-z0-9]$');

create table private.courier_test_issue_reviews (
  order_id uuid not null,
  occurred_at timestamptz not null,
  carrier_status text not null check(carrier_status in ('delivery_exception','returning','returned')),
  next_step text not null check(next_step in ('carrier_follow_up','customer_follow_up','return_inspection')),
  reviewed_by uuid not null references public.app_users(id),
  reviewed_at timestamptz not null default clock_timestamp(),
  primary key(order_id,occurred_at,carrier_status),
  foreign key(order_id,occurred_at,carrier_status)
    references private.courier_test_events(order_id,occurred_at,status)
);
alter table private.courier_test_issue_reviews enable row level security;
revoke all on private.courier_test_issue_reviews from public,anon,authenticated,service_role;

create index courier_test_shipments_issue_queue_idx
  on private.courier_test_shipments(market,last_status_at,order_id)
  where last_status in ('delivery_exception','returning','returned');

-- An issue belongs to the reserved delivery and a matching settled test payment.
-- Keep reviewing existing shipments when a market stops accepting new bookings.
create function private.courier_test_issue_active(o public.orders,s private.courier_test_shipments)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(
    o.id=s.order_id and o.market=s.market and s.tracking_id is not null
    and s.last_status_at is not null and s.last_status in ('delivery_exception','returning','returned')
    and o.status in ('paid','fulfilling','shipped') and o.payment_status='paid'
    and o.checkout_fulfilment->>'method' is distinct from 'collection'
    and (select count(*)=1 and bool_and(not p.livemode) from private.billing_order_payment(o.id) p),
    false
  )
$$;

create function private.staff_courier_test_issues()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('orderId',q.order_id,'market',q.market,
    'status',q.last_status,'occurredAt',q.last_status_at) order by q.last_status_at,q.order_id),'[]'::jsonb)
  from (
    select s.order_id,s.market,s.last_status,s.last_status_at
    from public.markets m
    join private.courier_test_shipments s on s.market=m.code
    join public.orders o on o.id=s.order_id
    where private.has_role(m.code,array['admin','operations'])
      and s.last_status in ('delivery_exception','returning','returned')
      and private.courier_test_issue_active(o,s)
      and not exists(select 1 from private.courier_test_issue_reviews r
        where r.order_id=s.order_id and r.occurred_at=s.last_status_at and r.carrier_status=s.last_status)
    order by s.last_status_at,s.order_id
    limit 20
  ) q
$$;

create function private.review_courier_test_issue(p_order uuid,p_status text,p_occurred_at timestamptz,p_next_step text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  s private.courier_test_shipments;
  actor uuid:=private.app_user_id();
begin
  select * into o from public.orders
    where id=p_order and private.has_role(market,array['admin','operations']) for update;
  if not found or actor is null then
    raise exception 'Order fulfilment access denied' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('delivery_exception','returning','returned') or p_occurred_at is null
    or p_next_step is null or p_next_step not in ('carrier_follow_up','customer_follow_up','return_inspection') then
    raise exception 'Invalid courier issue review' using errcode='22023';
  end if;
  select * into s from private.courier_test_shipments where order_id=o.id for update;
  if not found or not private.courier_test_issue_active(o,s)
    or p_status is distinct from s.last_status or p_occurred_at is distinct from s.last_status_at then
    return false;
  end if;
  insert into private.courier_test_issue_reviews(order_id,occurred_at,carrier_status,next_step,reviewed_by)
    values(o.id,p_occurred_at,p_status,p_next_step,actor) on conflict do nothing;
  if found then
    insert into public.audit_logs(actor_id,action,entity,entity_id)
      values(actor,'COURIER_TEST_ISSUE_REVIEWED:'||o.market,'orders',o.id::text);
    return true;
  end if;
  -- An identical retry succeeds without changing who reviewed the event or when.
  return exists(select 1 from private.courier_test_issue_reviews r where r.order_id=o.id
    and r.occurred_at=p_occurred_at and r.carrier_status=p_status and r.next_step=p_next_step);
end $$;

create or replace function private.courier_test_tracking(p_order uuid,p_staff boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
  o public.orders;
  s private.courier_test_shipments;
  step text;
  issue jsonb;
begin
  result:=private.courier_test_tracking_before_reconciliation(p_order,p_staff);
  if result is null or not p_staff then return result; end if;
  select * into o from public.orders where id=p_order;
  select * into s from private.courier_test_shipments where order_id=p_order;
  step:=private.test_carrier_reconciliation_step(o,s);
  if private.courier_test_issue_active(o,s) then
    issue:=jsonb_build_object('status',s.last_status,'occurredAt',s.last_status_at,'review',(
      select jsonb_build_object('nextStep',r.next_step,'reviewedAt',r.reviewed_at)
      from private.courier_test_issue_reviews r where r.order_id=o.id
        and r.occurred_at=s.last_status_at and r.carrier_status=s.last_status
    ));
  end if;
  return result||jsonb_build_object(
    'reconciliation',case when step is not null then jsonb_build_object('step',step,'seenAt',s.last_status_at) end,
    'issue',issue
  );
end $$;

-- Ordinary fulfilment already locks the order before recording a milestone.
-- Lock the shipment in the same order as staff review and carrier reconciliation.
create function private.hold_fulfilment_for_courier_test_issue()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  o public.orders;
  s private.courier_test_shipments;
begin
  select * into s from private.courier_test_shipments where order_id=new.order_id for update;
  if not found then return new; end if;
  select * into o from public.orders where id=new.order_id;
  if private.courier_test_issue_active(o,s) then
    raise exception 'The sandbox shipment has a carrier issue' using errcode='CR001';
  end if;
  return new;
end $$;
create trigger hold_fulfilment_for_courier_test_issue before insert on private.order_fulfilment_events
  for each row when (new.to_status in ('shipped','delivered'))
  execute function private.hold_fulfilment_for_courier_test_issue();

create function public.staff_courier_test_issues()
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.staff_courier_test_issues()
$$;
create function public.review_courier_test_issue(p_order uuid,p_status text,p_occurred_at timestamptz,p_next_step text)
returns boolean language sql security invoker set search_path='' as $$
  select private.review_courier_test_issue(p_order,p_status,p_occurred_at,p_next_step)
$$;
revoke all on function private.courier_test_issue_active(public.orders,private.courier_test_shipments),
  private.hold_fulfilment_for_courier_test_issue(),private.staff_courier_test_issues(),public.staff_courier_test_issues(),
  private.review_courier_test_issue(uuid,text,timestamptz,text),public.review_courier_test_issue(uuid,text,timestamptz,text)
  from public,anon,authenticated,service_role;
grant execute on function private.staff_courier_test_issues(),public.staff_courier_test_issues(),
  private.review_courier_test_issue(uuid,text,timestamptz,text),public.review_courier_test_issue(uuid,text,timestamptz,text)
  to authenticated;

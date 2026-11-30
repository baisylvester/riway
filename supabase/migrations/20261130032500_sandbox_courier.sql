-- An isolated database owner enables a market for the courier pilot. No rows
-- are seeded, and this ledger cannot advance a real order's fulfilment state.
create table private.courier_test_markets (
  market text primary key references public.markets(code),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120)
);
create table private.courier_test_shipments (
  order_id uuid primary key references public.orders(id),
  market text not null references public.markets(code),
  requested_tracking text not null unique check(requested_tracking ~ '^[A-Z0-9]{9}$'),
  tracking_id text unique check(tracking_id ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and length(tracking_id) between 9 and 80),
  payload jsonb not null check(jsonb_typeof(payload)='object' and length(payload::text)<=8000),
  created_by uuid not null references public.app_users(id),
  created_at timestamptz not null default clock_timestamp(),
  submit_after timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  last_status text check(last_status in ('ready','in_transit','out_for_delivery','delivery_exception','returning','returned','cancelled','delivered')),
  last_status_at timestamptz,
  cancellation_requested_at timestamptz,
  waybill_requested_at timestamptz,
  waybill_pdf bytea check(octet_length(waybill_pdf) between 5 and 524288 and substring(waybill_pdf from 1 for 5)=decode('255044462d','hex'))
);
create table private.courier_test_events (
  order_id uuid not null references private.courier_test_shipments(order_id),
  occurred_at timestamptz not null,
  status text not null check(status in ('ready','in_transit','out_for_delivery','delivery_exception','returning','returned','cancelled','delivered')),
  primary key(order_id,occurred_at,status)
);
create table private.courier_test_oauth (
  client_hash text primary key check(client_hash ~ '^[a-f0-9]{64}$'),
  ciphertext text not null check(length(ciphertext) between 40 and 8192),
  expires_at timestamptz not null
);
alter table private.courier_test_markets enable row level security;
alter table private.courier_test_shipments enable row level security;
alter table private.courier_test_events enable row level security;
alter table private.courier_test_oauth enable row level security;
revoke all on private.courier_test_markets,private.courier_test_shipments,private.courier_test_events,private.courier_test_oauth
  from public,anon,authenticated,service_role;

create function private.courier_test_eligible(p_order uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.orders o join private.courier_test_markets m on m.market=o.market
    where o.id=p_order and o.status in ('paid','fulfilling') and o.payment_status='paid'
      and coalesce(o.checkout_fulfilment->>'method','delivery')='delivery'
      and (exists(select 1 from private.stripe_checkouts s where s.order_id=o.id and s.phase='paid' and not s.livemode)
        or exists(select 1 from private.xendit_payments x where x.order_id=o.id and x.phase='paid' and not x.livemode)))
$$;

create function private.staff_courier_test_access(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; a uuid:=private.app_user_id();
begin
  select * into o from public.orders where id=p_order;
  if a is null or o.id is null or not private.has_role(o.market,array['admin','operations']) then return null; end if;
  return jsonb_build_object('actor',a,'market',o.market,'canBook',private.courier_test_eligible(o.id));
end $$;

create function private.courier_test_tracking(p_order uuid,p_staff boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; s private.courier_test_shipments; a uuid:=private.app_user_id();
begin
  select * into o from public.orders where id=p_order;
  if a is null or o.id is null or p_staff is null or
    (p_staff and not private.has_role(o.market,array['admin','operations'])) or (not p_staff and o.user_id<>a) then return null; end if;
  select * into s from private.courier_test_shipments where order_id=o.id;
  if s.order_id is null and (not p_staff or not private.courier_test_eligible(o.id)) then return null; end if;
  return jsonb_build_object('exists',s.order_id is not null,'canBook',p_staff and private.courier_test_eligible(o.id),
    'status',s.last_status,'trackingId',s.tracking_id,
    'waybillAvailable',p_staff and s.waybill_pdf is not null,
    'waybillRequested',p_staff and s.waybill_requested_at is not null,
    'cancellationRequested',p_staff and s.cancellation_requested_at is not null,
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e."occurredAt" desc,e.status) from (
      select status,occurred_at as "occurredAt" from private.courier_test_events where order_id=o.id
      order by occurred_at desc,status limit 20) e),'[]'::jsonb));
end $$;

create function private.get_courier_test_waybill(p_order uuid)
returns text language sql stable security definer set search_path='' as $$
  select encode(s.waybill_pdf,'base64') from private.courier_test_shipments s
  where s.order_id=p_order and private.has_role(s.market,array['admin','operations'])
$$;

create function public.staff_courier_test_access(p_order uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.staff_courier_test_access(p_order) $$;
create function public.courier_test_tracking(p_order uuid,p_staff boolean)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.courier_test_tracking(p_order,p_staff) $$;
create function public.get_courier_test_waybill(p_order uuid)
returns text language sql stable security invoker set search_path='' as $$ select private.get_courier_test_waybill(p_order) $$;
revoke all on function private.courier_test_eligible(uuid),private.staff_courier_test_access(uuid),public.staff_courier_test_access(uuid),
  private.courier_test_tracking(uuid,boolean),public.courier_test_tracking(uuid,boolean),
  private.get_courier_test_waybill(uuid),public.get_courier_test_waybill(uuid) from public,anon,authenticated,service_role;
grant execute on function private.staff_courier_test_access(uuid),public.staff_courier_test_access(uuid),
  private.courier_test_tracking(uuid,boolean),public.courier_test_tracking(uuid,boolean),
  private.get_courier_test_waybill(uuid),public.get_courier_test_waybill(uuid) to authenticated;

create function public.prepare_courier_test_shipment(p_order uuid,p_actor uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; s private.courier_test_shipments; requested text;
begin
  select * into o from public.orders where id=p_order for update;
  if p_actor is null or not private.courier_test_eligible(p_order) or p_payload is null
    or p_payload->'from'->'address'->>'country' is distinct from o.market
    or p_payload->'to'->'address'->>'country' is distinct from o.market
    or p_payload->>'service_type' is distinct from 'Parcel'
    or p_payload->>'service_level' is distinct from 'Standard'
    or p_payload->'parcel_job'->>'is_pickup_required' is distinct from 'false'
    or p_payload->'parcel_job' ? 'cash_on_delivery' then
    raise exception 'Order is unavailable for the courier pilot' using errcode='22023';
  end if;
  select * into s from private.courier_test_shipments where order_id=o.id for update;
  if s.order_id is null then
    requested:=upper(left(replace(gen_random_uuid()::text,'-',''),9));
    insert into private.courier_test_shipments(order_id,market,requested_tracking,payload,created_by)
      values(o.id,o.market,requested,p_payload || jsonb_build_object('requested_tracking_number',requested,
        'reference',jsonb_build_object('merchant_order_number','RWY-TEST-'||o.id)),p_actor)
      returning * into s;
    insert into public.audit_logs(actor_id,action,entity,entity_id) values(p_actor,'COURIER_PILOT_RESERVED','orders',o.id::text);
  end if;
  if s.tracking_id is not null then return jsonb_build_object('state','accepted'); end if;
  if s.submit_after>clock_timestamp() then return jsonb_build_object('state','waiting'); end if;
  update private.courier_test_shipments set submit_after=clock_timestamp()+interval '2 minutes' where order_id=o.id;
  return jsonb_build_object('state','submit','payload',s.payload);
end $$;

create function public.bind_courier_test_shipment(p_order uuid,p_requested text,p_tracking text)
returns void language plpgsql security definer set search_path='' as $$
begin
  update private.courier_test_shipments set tracking_id=p_tracking,accepted_at=coalesce(accepted_at,clock_timestamp())
    where order_id=p_order and requested_tracking=p_requested and (tracking_id is null or tracking_id=p_tracking);
  if not found or p_tracking is null then raise exception 'Courier response does not match the reserved shipment' using errcode='22023'; end if;
end $$;

create function public.apply_courier_test_event(p_order uuid,p_tracking text,p_status text,p_at timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare s private.courier_test_shipments;
begin
  select * into s from private.courier_test_shipments
    where (p_order is not null and order_id=p_order) or (p_order is null and tracking_id=p_tracking) for update;
  if not found then return 'ignored'; end if;
  if p_tracking is null or (s.tracking_id is not null and s.tracking_id<>p_tracking)
    or p_at is null or p_at<s.created_at-interval '5 minutes' or p_at>clock_timestamp()+interval '5 minutes'
    or p_status is null or p_status not in ('ready','in_transit','out_for_delivery','delivery_exception','returning','returned','cancelled','delivered') then
    raise exception 'Courier event facts do not match the shipment' using errcode='22023';
  end if;
  if s.tracking_id is null then
    update private.courier_test_shipments set tracking_id=p_tracking,accepted_at=clock_timestamp() where order_id=s.order_id;
  end if;
  insert into private.courier_test_events(order_id,occurred_at,status) values(s.order_id,p_at,p_status) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  if (s.last_status_at is null or p_at>s.last_status_at
      or (p_at=s.last_status_at and p_status in ('returned','cancelled','delivered')))
    and coalesce(s.last_status,'') not in ('returned','cancelled','delivered') then
    update private.courier_test_shipments set last_status=p_status,last_status_at=p_at where order_id=s.order_id;
  end if;
  return 'recorded';
end $$;

create function public.claim_courier_test_operation(p_order uuid,p_operation text)
returns text language plpgsql security definer set search_path='' as $$
declare s private.courier_test_shipments;
begin
  select * into s from private.courier_test_shipments where order_id=p_order for update;
  if not found or s.last_status is distinct from 'ready' or s.tracking_id is null
    or not exists(select 1 from private.courier_test_markets where market=s.market) then return null; end if;
  if p_operation='waybill' and s.waybill_requested_at is null and s.cancellation_requested_at is null then
    update private.courier_test_shipments set waybill_requested_at=clock_timestamp() where order_id=s.order_id;
    return s.tracking_id;
  end if;
  if p_operation='cancel' and s.cancellation_requested_at is null then
    update private.courier_test_shipments set cancellation_requested_at=clock_timestamp() where order_id=s.order_id;
    return s.tracking_id;
  end if;
  return null;
end $$;

create function public.store_courier_test_waybill(p_order uuid,p_tracking text,p_pdf text)
returns void language plpgsql security definer set search_path='' as $$
declare bytes bytea;
begin
  if p_pdf is null or length(p_pdf)>699052 then raise exception 'Waybill exceeds the upload limit' using errcode='22023'; end if;
  bytes:=decode(p_pdf,'base64');
  update private.courier_test_shipments set waybill_pdf=bytes
    where order_id=p_order and tracking_id=p_tracking and waybill_requested_at is not null
      and (waybill_pdf is null or waybill_pdf=bytes);
  if not found then raise exception 'Waybill does not match the reserved shipment' using errcode='22023'; end if;
end $$;

create function public.read_courier_test_oauth(p_hash text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ciphertext',ciphertext,'expiresAt',expires_at)
  from private.courier_test_oauth where client_hash=p_hash and expires_at>now()+interval '5 minutes'
$$;
create function public.write_courier_test_oauth(p_hash text,p_ciphertext text,p_expiry timestamptz)
returns void language sql security definer set search_path='' as $$
  insert into private.courier_test_oauth(client_hash,ciphertext,expires_at) values(p_hash,p_ciphertext,p_expiry)
  on conflict(client_hash) do update set ciphertext=excluded.ciphertext,expires_at=excluded.expires_at
  where excluded.expires_at>=private.courier_test_oauth.expires_at
$$;
revoke all on function public.prepare_courier_test_shipment(uuid,uuid,jsonb),public.bind_courier_test_shipment(uuid,text,text),
  public.apply_courier_test_event(uuid,text,text,timestamptz),public.claim_courier_test_operation(uuid,text),
  public.store_courier_test_waybill(uuid,text,text),public.read_courier_test_oauth(text),
  public.write_courier_test_oauth(text,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.prepare_courier_test_shipment(uuid,uuid,jsonb),public.bind_courier_test_shipment(uuid,text,text),
  public.apply_courier_test_event(uuid,text,text,timestamptz),public.claim_courier_test_operation(uuid,text),
  public.store_courier_test_waybill(uuid,text,text),public.read_courier_test_oauth(text),
  public.write_courier_test_oauth(text,text,timestamptz) to service_role;

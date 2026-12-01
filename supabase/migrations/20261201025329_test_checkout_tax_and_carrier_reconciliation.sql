-- A database operator explicitly enables a market in an isolated environment.
-- Published policies describe tax already included in product prices.
create table private.test_checkout_tax_markets (
  market text primary key references public.markets(code),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120)
);
create table private.test_checkout_tax_policies (
  id uuid primary key default gen_random_uuid(),
  market text not null references public.markets(code),
  version text not null check(version ~ '^[A-Za-z0-9._-]{3,80}$'),
  rates jsonb not null check(jsonb_typeof(rates)='object'),
  approved_by uuid not null references public.app_users(id),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120),
  approved_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  unique (market,version)
);
create unique index test_checkout_tax_active on private.test_checkout_tax_policies(market) where withdrawn_at is null;
alter table private.test_checkout_tax_markets enable row level security;
alter table private.test_checkout_tax_policies enable row level security;
revoke all on private.test_checkout_tax_markets,private.test_checkout_tax_policies from public,anon,authenticated,service_role;

create function private.publish_test_checkout_tax(p_market text,p_version text,p_rates jsonb,p_reference text,p_prior uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); active private.test_checkout_tax_policies; saved uuid; rate record;
begin
  if actor is null or p_market is null or not private.has_role(p_market,array['admin','compliance']) then
    raise exception 'Market billing access required' using errcode='42501';
  end if;
  perform 1 from public.markets where code=p_market for update;
  if not exists(select 1 from private.test_checkout_tax_markets where market=p_market for share) then
    raise exception 'Tax pilot is unavailable' using errcode='22023';
  end if;
  if p_rates is null or jsonb_typeof(p_rates)<>'object' or p_rates='{}'::jsonb or octet_length(p_rates::text)>32768 then
    raise exception 'Provide approved product tax rates' using errcode='22023';
  end if;
  for rate in select * from jsonb_each(p_rates) loop
    if rate.key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or not private.commerce_draft_integer(rate.value,0,10000) then
      raise exception 'Invalid product or tax rate' using errcode='22023';
    end if;
    if not exists(select 1 from public.product_offers o where o.product_id=rate.key::uuid and o.market=p_market) then
      raise exception 'Tax rates require market products' using errcode='22023';
    end if;
  end loop;
  select * into active from private.test_checkout_tax_policies where market=p_market and withdrawn_at is null;
  if active.id is not null and active.version=p_version and active.rates=p_rates and active.approval_reference=btrim(p_reference) then
    return active.id;
  end if;
  if active.id is distinct from p_prior then raise exception 'Tax policy changed; reload' using errcode='40001'; end if;
  update private.test_checkout_tax_policies set withdrawn_at=clock_timestamp() where id=active.id;
  insert into private.test_checkout_tax_policies(market,version,rates,approved_by,approval_reference)
    values(p_market,p_version,p_rates,actor,btrim(p_reference)) returning id into saved;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'TEST_CHECKOUT_TAX_PUBLISHED','test_checkout_tax_policies',saved::text);
  return saved;
end $$;

create function private.withdraw_test_checkout_tax(p_market text,p_policy uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id();
begin
  if actor is null or p_market is null or not private.has_role(p_market,array['admin','compliance']) then
    raise exception 'Market billing access required' using errcode='42501';
  end if;
  perform 1 from public.markets where code=p_market for update;
  update private.test_checkout_tax_policies set withdrawn_at=clock_timestamp()
    where market=p_market and id=p_policy and withdrawn_at is null;
  if not found then return false; end if;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'TEST_CHECKOUT_TAX_WITHDRAWN','test_checkout_tax_policies',p_policy::text);
  return true;
end $$;

create function private.staff_test_checkout_tax(p_market text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or not private.has_role(p_market,array['admin','compliance']) then return null; end if;
  return jsonb_build_object(
    'enabled',exists(select 1 from private.test_checkout_tax_markets where market=p_market),
    'current',(select jsonb_build_object('id',id,'version',version,'rates',rates,'reference',approval_reference)
      from private.test_checkout_tax_policies where market=p_market and withdrawn_at is null)
  );
end $$;

alter table public.orders add column checkout_tax_snapshot jsonb;
alter function private.plan_commerce_checkout(text,jsonb,text,boolean) rename to plan_commerce_checkout_before_test_tax;
create function private.plan_commerce_checkout(p_market text,p_items jsonb,p_code text,p_order boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare plan jsonb; q jsonb; policy private.test_checkout_tax_policies; item jsonb; bps integer;
  gross bigint; tax bigint; total bigint:=0; lines jsonb:='[]'; snapshot jsonb;
begin
  plan:=private.plan_commerce_checkout_before_test_tax(p_market,p_items,p_code,p_order);
  if not exists(select 1 from private.test_checkout_tax_markets where market=p_market for share) then return plan; end if;
  select * into policy from private.test_checkout_tax_policies where market=p_market and withdrawn_at is null for share;
  if not found then return plan; end if;
  q:=plan->'quote';
  for item in select value from jsonb_array_elements(q->'items') loop
    bps:=(policy.rates->>(item->>'productId'))::integer;
    if bps is null then raise exception 'Basket is missing an approved test tax rate' using errcode='22023'; end if;
    gross:=(item->>'netMinor')::bigint;
    tax:=round(gross::numeric*bps/(10000+bps))::bigint;
    total:=total+tax;
    lines:=lines||jsonb_build_array(jsonb_build_object('productId',item->>'productId',
      'rateBps',bps,'taxableGrossMinor',gross,'taxMinor',tax));
  end loop;
  snapshot:=jsonb_build_object('policyId',policy.id,'version',policy.version,'mode','test',
    'currency',q->>'currency','taxMinor',total,'lines',lines);
  q:=q||jsonb_build_object('tax',snapshot,'quoteHash',encode(sha256(convert_to(jsonb_build_object(
    'previousHash',q->>'quoteHash','tax',snapshot)::text,'UTF8')),'hex'));
  return jsonb_set(plan,'{quote}',q);
end $$;

-- Extend the existing atomic pricing and reservation transaction.
do $$
declare definition text; marker text;
begin
  definition:=pg_get_functiondef('private.create_commerce_order_without_membership(text,jsonb,jsonb,uuid,text,text,text)'::regprocedure);
  marker:='if quote_hash is not null and quote_hash is distinct from quote->>''quoteHash''';
  if strpos(definition,marker)=0 or strpos(definition,'refund_policy_snapshot,address')=0
    or strpos(definition,'quote->''refundPolicy'',delivery,sponsor')=0 then raise exception 'Unexpected checkout pricing baseline'; end if;
  definition:=replace(definition,marker,
    'if quote ? ''tax'' and quote_hash is null then raise exception ''Review the test tax quote'' using errcode=''40001''; end if; '||marker);
  definition:=replace(definition,'refund_policy_snapshot,address','refund_policy_snapshot,checkout_tax_snapshot,address');
  definition:=replace(definition,'quote->''refundPolicy'',delivery,sponsor','quote->''refundPolicy'',quote->''tax'',delivery,sponsor');
  execute definition;
end $$;

create function private.protect_checkout_tax() returns trigger language plpgsql set search_path='' as $$
begin
  if new.checkout_tax_snapshot is distinct from old.checkout_tax_snapshot then
    raise exception 'Checkout tax snapshot is immutable' using errcode='22023';
  end if;
  return new;
end $$;
create trigger checkout_tax_immutable before update of checkout_tax_snapshot on public.orders
  for each row execute function private.protect_checkout_tax();

create function private.block_live_test_tax_checkout() returns trigger language plpgsql set search_path='' as $$
begin
  if new.livemode and exists(select 1 from public.orders where id=new.order_id and checkout_tax_snapshot is not null) then
    raise exception 'Test-tax orders cannot use live payments' using errcode='22023';
  end if;
  return new;
end $$;
create trigger stripe_test_tax_guard before insert or update of livemode,order_id on private.stripe_checkouts
  for each row execute function private.block_live_test_tax_checkout();
create trigger xendit_test_tax_guard before insert or update of livemode,order_id on private.xendit_payments
  for each row execute function private.block_live_test_tax_checkout();

create function private.match_billing_checkout_tax() returns trigger language plpgsql set search_path='' as $$
declare tax jsonb;
begin
  select checkout_tax_snapshot into tax from public.orders where id=new.order_id;
  if tax is not null and new.tax_minor is distinct from (tax->>'taxMinor')::bigint then
    raise exception 'Billing tax differs from the locked checkout amount' using errcode='BIL02';
  end if;
  return new;
end $$;
create trigger billing_checkout_tax_guard before insert on private.order_billing_documents
  for each row when (new.kind in ('invoice','receipt')) execute function private.match_billing_checkout_tax();

create function public.publish_test_checkout_tax(p_market text,p_version text,p_rates jsonb,p_reference text,p_prior uuid)
returns uuid language sql security invoker set search_path='' as $$
  select private.publish_test_checkout_tax(p_market,p_version,p_rates,p_reference,p_prior)
$$;
create function public.withdraw_test_checkout_tax(p_market text,p_policy uuid)
returns boolean language sql security invoker set search_path='' as $$
  select private.withdraw_test_checkout_tax(p_market,p_policy)
$$;
create function public.staff_test_checkout_tax(p_market text)
returns jsonb language sql stable security invoker set search_path='' as $$select private.staff_test_checkout_tax(p_market)$$;

create function private.staff_order_checkout_tax(p_order uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select checkout_tax_snapshot from public.orders where id=p_order
    and private.has_role(market,array['admin','compliance'])
$$;
create function public.staff_order_checkout_tax(p_order uuid)
returns jsonb language sql stable security invoker set search_path='' as $$select private.staff_order_checkout_tax(p_order)$$;
revoke all on function private.plan_commerce_checkout(text,jsonb,text,boolean),private.protect_checkout_tax(),
  private.block_live_test_tax_checkout(),private.match_billing_checkout_tax(),
  private.publish_test_checkout_tax(text,text,jsonb,text,uuid),public.publish_test_checkout_tax(text,text,jsonb,text,uuid),
  private.withdraw_test_checkout_tax(text,uuid),public.withdraw_test_checkout_tax(text,uuid),
  private.staff_test_checkout_tax(text),public.staff_test_checkout_tax(text),
  private.staff_order_checkout_tax(uuid),public.staff_order_checkout_tax(uuid) from public,anon,authenticated,service_role;
grant execute on function private.publish_test_checkout_tax(text,text,jsonb,text,uuid),
  public.publish_test_checkout_tax(text,text,jsonb,text,uuid),private.withdraw_test_checkout_tax(text,uuid),
  public.withdraw_test_checkout_tax(text,uuid),private.staff_test_checkout_tax(text),public.staff_test_checkout_tax(text),
  private.staff_order_checkout_tax(uuid),public.staff_order_checkout_tax(uuid) to authenticated;

-- Staff may copy a verified milestone onto the test order's existing timeline.
-- A separate evidence row binds it to exactly one carrier event and staff action.
create table private.test_carrier_reconciliations (
  order_id uuid not null references private.courier_test_shipments(order_id),
  step text not null check(step in ('shipped','delivered')),
  carrier_status text not null,
  occurred_at timestamptz not null,
  tracking_id text not null,
  order_event uuid not null unique references private.order_fulfilment_events(id),
  recorded_by uuid not null references public.app_users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(order_id,step),
  foreign key(order_id,occurred_at,carrier_status)
    references private.courier_test_events(order_id,occurred_at,status)
);
alter table private.test_carrier_reconciliations enable row level security;
revoke all on private.test_carrier_reconciliations from public,anon,authenticated,service_role;

create function private.test_carrier_reconciliation_step(o public.orders,s private.courier_test_shipments)
returns text language sql stable set search_path='' as $$
  select case
    when o.status='fulfilling' and s.last_status in ('in_transit','out_for_delivery','delivered') then 'shipped'
    when o.status='shipped' and s.last_status='delivered' and exists(
      select 1 from private.test_carrier_reconciliations e where e.order_id=o.id
        and e.step='shipped' and e.tracking_id=s.tracking_id
    ) then 'delivered'
  end
  where o.id=s.order_id and o.market=s.market and s.tracking_id is not null and s.cancellation_requested_at is null
    and o.payment_status='paid' and o.refunded_minor=0
    and o.checkout_fulfilment->>'method' is distinct from 'collection'
    and exists(select 1 from private.courier_test_markets where market=o.market)
    and exists(select 1 from private.billing_order_payment(o.id) p where not p.livemode)
    and not exists(select 1 from private.billing_order_payment(o.id) p where p.livemode)
    and not exists(select 1 from private.return_cases c where c.order_id=o.id and c.status in ('open','in_review'));
$$;

create function private.apply_test_carrier_reconciliation(p_order uuid,p_step text,p_seen_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare o public.orders; s private.courier_test_shipments; e private.order_fulfilment_events; actor uuid:=private.app_user_id();
begin
  select * into o from public.orders where id=p_order for update;
  if not found or actor is null or not private.has_role(o.market,array['admin','operations']) then
    raise exception 'Order fulfilment access denied' using errcode='42501';
  end if;
  if p_step is null or p_step not in ('shipped','delivered') or p_seen_at is null then
    raise exception 'Invalid reconciliation step' using errcode='22023';
  end if;
  select * into s from private.courier_test_shipments where order_id=p_order for update;
  if not found then return false; end if;
  if exists(select 1 from private.test_carrier_reconciliations where order_id=o.id and step=p_step and occurred_at=p_seen_at) then
    return true;
  end if;
  if p_seen_at is distinct from s.last_status_at
    or p_step is distinct from private.test_carrier_reconciliation_step(o,s) then
    return false;
  end if;
  if p_step='shipped' then
    perform private.advance_order_fulfilment(o.id,p_step,'courier','Ninja Van sandbox',s.tracking_id,null,'Verified sandbox carrier dispatch.');
  else
    perform private.advance_order_fulfilment(o.id,p_step,null,null,null,null,'Verified sandbox carrier delivery.');
  end if;
  select * into strict e from private.order_fulfilment_events where order_id=o.id and to_status=p_step;
  insert into private.test_carrier_reconciliations(order_id,step,carrier_status,occurred_at,tracking_id,order_event,recorded_by)
    values(o.id,p_step,s.last_status,s.last_status_at,s.tracking_id,e.id,actor);
  -- Keep synthetic courier evidence from generating ordinary customer mail.
  update private.notification_jobs set status='suppressed' where user_id=o.user_id
    and kind='order_'||p_step and reference=e.id and status='pending';
  return true;
end $$;

alter function private.courier_test_tracking(uuid,boolean) rename to courier_test_tracking_before_reconciliation;
create function private.courier_test_tracking(p_order uuid,p_staff boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; o public.orders; s private.courier_test_shipments; step text;
begin
  result:=private.courier_test_tracking_before_reconciliation(p_order,p_staff);
  if result is null or not p_staff then return result; end if;
  select * into o from public.orders where id=p_order;
  select * into s from private.courier_test_shipments where order_id=p_order;
  step:=private.test_carrier_reconciliation_step(o,s);
  return result||jsonb_build_object('reconciliation',case when step is not null
    then jsonb_build_object('step',step,'seenAt',s.last_status_at) end);
end $$;
create or replace function public.courier_test_tracking(p_order uuid,p_staff boolean)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.courier_test_tracking(p_order,p_staff) $$;
create function public.apply_test_carrier_reconciliation(p_order uuid,p_step text,p_seen_at timestamptz)
returns boolean language sql security invoker set search_path='' as $$
  select private.apply_test_carrier_reconciliation(p_order,p_step,p_seen_at)
$$;
revoke all on function private.courier_test_tracking_before_reconciliation(uuid,boolean),private.courier_test_tracking(uuid,boolean),
  private.test_carrier_reconciliation_step(public.orders,private.courier_test_shipments),
  private.apply_test_carrier_reconciliation(uuid,text,timestamptz),public.apply_test_carrier_reconciliation(uuid,text,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function private.courier_test_tracking(uuid,boolean),
  private.apply_test_carrier_reconciliation(uuid,text,timestamptz),public.apply_test_carrier_reconciliation(uuid,text,timestamptz)
  to authenticated;

-- A sandbox renewal must reserve a normal RIWAY order before it can charge.
-- Reuse the normal Stripe stock, refund, sponsor and order settlement path.
alter table private.stripe_checkouts
  add column test_mandate_id uuid references private.test_replenishment_mandates(id),
  add column test_mandate_cycle integer,
  add column test_dispatch_at timestamptz,
  add column test_lease uuid,
  add column test_lease_until timestamptz,
  add constraint stripe_test_replenishment_only check(
    (test_mandate_id is null and test_mandate_cycle is null and test_dispatch_at is null and test_lease is null and test_lease_until is null)
    or (not livemode and test_mandate_id is not null and test_mandate_cycle>0 and session_id is null and checkout_url is null
      and (test_lease is null)=(test_lease_until is null))
  );
create unique index stripe_one_test_cycle on private.stripe_checkouts(test_mandate_id,test_mandate_cycle)
  where test_mandate_id is not null;
create index stripe_test_renewal_queue on private.stripe_checkouts(next_check_at,id)
  where test_mandate_id is not null and phase in ('preparing','processing');

create function private.prepare_test_replenishment_charges(p_origin text,p_limit integer,p_schedule uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  candidate record;
  view jsonb;
  renewal_order uuid;
  original_claims text:=coalesce(current_setting('request.jwt.claims',true),'{}');
  count_ready integer:=0;
begin
  if p_origin is null or p_origin !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?$'
    or p_limit is null or p_limit not between 1 and 10 then
    raise exception 'Invalid sandbox charge worker configuration' using errcode='22023';
  end if;
  for candidate in
    select s.id,s.revision,s.cycle,s.user_id,s.market,s.product_id,s.source_order_id,
      a.id as mandate_id,p.max_minor,p.currency,p.checkout_terms_version,auth_user.id as auth_id
    from private.replenishment_schedules s
    join private.replenishment_rules r on r.id=s.rule_id and r.withdrawn_at is null
    join private.test_replenishment_mandates a on a.schedule_id=s.id and a.state='authorized' and a.last_block_reason is null
    join private.test_replenishment_policies p on p.id=a.policy_id and p.rule_id=r.id and p.withdrawn_at is null
    join public.markets m on m.code=s.market and m.checkout_terms_version=p.checkout_terms_version
      and m.currency=p.currency and m.online_sales_approved and m.payments_ready and m.policy_reference is not null
    join public.app_users u on u.id=s.user_id
    join auth.users auth_user on auth_user.id=u.auth_user_id and auth_user.email_confirmed_at is not null
    left join lateral private.replenishment_current_order(s.id,s.cycle) past on true
    where s.state='active' and s.next_due_at<=now() and (p_schedule is null or s.id=p_schedule)
      and (past.id is null or (past.status='cancelled' and past.payment_status not in ('paid','refunded')))
      and not exists(select 1 from private.stripe_checkouts pay where pay.test_mandate_id=a.id and pay.test_mandate_cycle=s.cycle)
    order by s.next_due_at,s.id limit p_limit for update of s skip locked
  loop
    begin
      -- The principal comes from the locked schedule and verified native
      -- account, never from a request argument. Only a service worker can call
      -- this routine. The existing checkout revalidates ownership and terms.
      perform set_config('request.jwt.claims',jsonb_build_object('sub',candidate.auth_id,
        'role','authenticated','aal','aal1')::text,true);
      view:=private.build_replenishment_quote(candidate.id,candidate.revision);
      -- A changed promotion/bonus or disputed source requires an on-session
      -- review. The test mandate never forwards an unsolicited gift or price.
      if view->>'terms' is distinct from candidate.checkout_terms_version
         or upper(view->'quote'->>'currency') is distinct from candidate.currency
         or coalesce((view->'quote'->>'totalMinor')::bigint,0) not between 1 and candidate.max_minor
         or coalesce(view->'quote'->'bonusItems','[]'::jsonb)<>'[]'::jsonb
         or exists(select 1 from private.return_cases rc where rc.order_id=candidate.source_order_id and rc.status in ('open','in_review')) then
        raise exception 'Sandbox renewal needs an on-session review' using errcode='22023';
      end if;
      renewal_order:=private.create_replenishment_order(candidate.id,candidate.revision,view->'quote'->>'quoteHash',view->>'terms');
      perform set_config('request.jwt.claims',original_claims,true);
      perform public.prepare_stripe_checkout(renewal_order,candidate.user_id,false,p_origin);
      update private.stripe_checkouts set test_mandate_id=candidate.mandate_id,test_mandate_cycle=candidate.cycle
        where stripe_checkouts.order_id=renewal_order;
      count_ready:=count_ready+1;
    exception
      when invalid_parameter_value or serialization_failure or insufficient_privilege or raise_exception then
        perform set_config('request.jwt.claims',original_claims,true);
        update private.test_replenishment_mandates set last_blocked_at=clock_timestamp(),last_block_reason='review_required'
          where id=candidate.mandate_id and state='authorized';
    end;
  end loop;
  return count_ready;
end $$;

create function private.claim_test_replenishment_charges(p_limit integer,p_schedule uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 10 then
    raise exception 'Invalid sandbox renewal batch size' using errcode='22023';
  end if;
  with due as (
    select id from private.stripe_checkouts
    where not livemode and test_mandate_id is not null and phase in ('preparing','processing')
      and next_check_at<=now() and coalesce(test_lease_until,now())<=now()
      and (p_schedule is null or exists(
        select 1 from private.test_replenishment_mandates a
        where a.id=test_mandate_id and a.schedule_id=p_schedule
      ))
    order by next_check_at,id limit p_limit for update skip locked
  ), claimed as (
    update private.stripe_checkouts c set test_lease=gen_random_uuid(),test_lease_until=clock_timestamp()+interval '2 minutes',
      next_check_at=clock_timestamp()+interval '2 minutes'
    from due where due.id=c.id returning c.*
  ) select coalesce(jsonb_agg(jsonb_build_object('attemptId',c.id,'orderId',c.order_id,'lease',c.test_lease)
    order by c.next_check_at,c.id),'[]'::jsonb) into result from claimed c;
  return result;
end $$;

-- Canonical payment settlement can also consume a test-only Stripe
-- PaymentIntent. Existing checkout events keep the session requirement.
alter function public.apply_stripe_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean)
  set schema private;
alter function private.apply_stripe_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean)
  rename to apply_stripe_settlement_event;
do $$
declare definition text; marker text;
begin
  definition:=pg_get_functiondef('private.apply_stripe_settlement_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean)'::regprocedure);
  marker:='p_session is null or p_session !~ ''^cs_[A-Za-z0-9_]+$''';
  if position(marker in definition)=0 then raise exception 'Unexpected Stripe session validation baseline'; end if;
  definition:=replace(definition,marker,'(p_session is not null and p_session !~ ''^cs_[A-Za-z0-9_]+$'')');
  marker:='or c.currency is distinct from p_currency or (c.session_id is not null and c.session_id<>p_session) then';
  if position(marker in definition)=0 then raise exception 'Unexpected Stripe checkout binding baseline'; end if;
  definition:=replace(definition,marker,'or c.currency is distinct from p_currency or (c.session_id is not null and c.session_id<>p_session)
    or (c.test_mandate_id is null)<>(p_session is not null)
    or (c.test_mandate_id is not null and p_live) then');
  execute definition;
end $$;
create function public.apply_stripe_checkout_event(p_event text,p_attempt uuid,p_order uuid,p_session text,
  p_live boolean,p_amount bigint,p_currency text,p_status text,p_payment text,p_intent text,p_failed boolean default false)
returns text language plpgsql security definer set search_path='' as $$
begin
  if p_session is null then raise exception 'Hosted Stripe session required'; end if;
  return private.apply_stripe_settlement_event(p_event,p_attempt,p_order,p_session,p_live,p_amount,p_currency,p_status,p_payment,p_intent,p_failed);
end $$;
revoke all on function private.apply_stripe_settlement_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean),
  public.apply_stripe_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.apply_stripe_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean) to service_role;

-- Protect this order from creating a parallel hosted intent, and leave the
-- existing Xendit/cancellation/expiry guards in place (they see a Stripe row).
do $$
declare definition text; marker text;
begin
  definition:=pg_get_functiondef('public.prepare_stripe_checkout(uuid,uuid,boolean,text)'::regprocedure);
  marker:='if c.livemode is distinct from p_live then raise exception ''Payment mode mismatch''; end if;';
  if position(marker in definition)=0 then raise exception 'Unexpected Stripe prepare baseline'; end if;
  execute replace(definition,marker,'if c.test_mandate_id is not null then raise exception ''Sandbox replenishment already manages this payment''; end if; '||marker);
  definition:=pg_get_functiondef('public.pending_stripe_checkouts(boolean)'::regprocedure);
  marker:='where s.livemode=p_live and s.phase';
  if position(marker in definition)=0 then raise exception 'Unexpected Stripe polling baseline'; end if;
  execute replace(definition,marker,'where s.livemode=p_live and s.test_mandate_id is null and s.phase');
end $$;

-- Run directly before any network request. The first claim either records
-- dispatch intent or cancels the unsubmitted attempt. A later worker can poll
-- a known intent even after revocation. An unbound request is only replayed
-- with the same key, within the provider's idempotency window.
create function private.dispatch_test_replenishment_charge(p_attempt uuid,p_lease uuid,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c private.stripe_checkouts;
  a private.test_replenishment_mandates;
  s private.replenishment_schedules;
  o public.orders;
  policy private.test_replenishment_policies;
  action text;
begin
  select * into c from private.stripe_checkouts where id=p_attempt;
  if not found then return null; end if;
  select * into o from public.orders where id=c.order_id for update;
  select * into c from private.stripe_checkouts where id=p_attempt for update;
  if c.test_mandate_id is null or c.livemode or c.test_lease is distinct from p_lease
    or p_lease is null or c.test_lease_until<=clock_timestamp() or c.phase not in ('preparing','processing') then return null; end if;
  select * into a from private.test_replenishment_mandates where id=c.test_mandate_id;
  select * into s from private.replenishment_schedules where id=a.schedule_id for update;
  select * into a from private.test_replenishment_mandates where id=c.test_mandate_id for update;
  select * into policy from private.test_replenishment_policies where id=a.policy_id for share;
  if c.payment_intent is not null then action:='retrieve';
  elsif c.test_dispatch_at is not null and (not coalesce(p_enabled,false) or c.test_dispatch_at<clock_timestamp()-interval '20 hours'
    or a.state<>'authorized' or s.state<>'active' or s.cycle<>c.test_mandate_cycle or policy.withdrawn_at is not null) then
    update private.stripe_checkouts set phase='review',attention='Confirm the sandbox PaymentIntent before releasing stock',
      test_lease=null,test_lease_until=null,updated_at=clock_timestamp() where id=c.id;
    update private.test_replenishment_mandates set last_blocked_at=clock_timestamp(),last_block_reason='provider_review'
      where id=a.id and state='authorized';
    return null;
  elsif c.test_dispatch_at is not null then action:='create';
  elsif not coalesce(p_enabled,false) or a.state<>'authorized' or s.state<>'active' or s.cycle<>c.test_mandate_cycle
    or policy.withdrawn_at is not null or c.amount_minor>policy.max_minor
    or o.payment_status<>'pending' or o.status<>'awaiting_payment'
    or not private.commerce_manifest_matches(o.id)
    or not exists(select 1 from private.replenishment_rules r join public.markets m on m.code=r.market
      join public.products p on p.id=s.product_id and p.status='published'
      join public.product_offers offer on offer.product_id=p.id and offer.market=m.code
      join public.sponsor_attributions attribution on attribution.user_id=s.user_id and attribution.distributor_id=s.sponsor_id
      join public.distributor_profiles sponsor on sponsor.user_id=s.sponsor_id and sponsor.active and sponsor.verified_at is not null
      join public.orders source on source.id=s.source_order_id and source.user_id=s.user_id
      where r.id=s.rule_id and r.withdrawn_at is null and policy.rule_id=r.id and m.online_sales_approved
        and m.payments_ready and m.policy_reference is not null and m.checkout_terms_version=policy.checkout_terms_version
        and m.currency=policy.currency and offer.regulatory_approved and offer.approval_reference is not null
        and s.quantity<=offer.max_quantity and source.payment_status='paid' and source.refunded_minor=0
        and not exists(select 1 from private.return_cases rc where rc.order_id=source.id and rc.status in ('open','in_review'))) then
    perform private.apply_stripe_settlement_event('test-renewal-unsubmitted:'||c.id,c.id,c.order_id,null,false,
      c.amount_minor,c.currency,'complete','unpaid',null,true);
    update private.stripe_checkouts set test_lease=null,test_lease_until=null where id=c.id;
    update private.test_replenishment_mandates set last_blocked_at=clock_timestamp(),
      last_block_reason=case when coalesce(p_enabled,false) then 'review_required' else 'payment_disabled' end
      where id=a.id and state='authorized';
    return null;
  else
    update private.stripe_checkouts set test_dispatch_at=clock_timestamp(),phase='processing',updated_at=clock_timestamp()
      where id=c.id;
    action:='create';
  end if;
  return jsonb_build_object('action',action,'attemptId',c.id,'orderId',o.id,
    'customer',a.stripe_customer,'method',a.stripe_payment_method,'currency',c.currency,
    'amount',c.amount_minor,'intentId',c.payment_intent,'mandateId',a.id);
end $$;

create function private.apply_test_replenishment_payment(p_attempt uuid,p_order uuid,p_live boolean,p_event text,
 p_intent text,p_customer text,p_method text,p_amount bigint,p_currency text,p_status text,p_received bigint)
returns text language plpgsql security definer set search_path='' as $$
declare
  c private.stripe_checkouts;
  a private.test_replenishment_mandates;
  result text;
begin
  if p_live is distinct from false or p_intent is null or p_intent !~ '^pi_[A-Za-z0-9]+$'
    or p_event is null or length(p_event) not between 3 and 255
    or p_status is null or p_status not in ('succeeded','processing','canceled','requires_payment_method','requires_action','requires_confirmation','requires_capture')
    or (p_status='succeeded' and p_received is distinct from p_amount) then
    raise exception 'Invalid sandbox Stripe payment observation' using errcode='22023';
  end if;
  perform 1 from public.orders where id=p_order for update;
  select * into c from private.stripe_checkouts where id=p_attempt and order_id=p_order for update;
  if not found or c.livemode or c.test_mandate_id is null or c.test_dispatch_at is null
    or c.amount_minor is distinct from p_amount or c.currency is distinct from p_currency
    or (c.payment_intent is not null and c.payment_intent<>p_intent) then
    raise exception 'Sandbox PaymentIntent does not match the reserved order' using errcode='22023';
  end if;
  select * into a from private.test_replenishment_mandates where id=c.test_mandate_id;
  if a.stripe_customer is distinct from p_customer
     or ((p_status='succeeded' or p_method is not null) and a.stripe_payment_method is distinct from p_method) then
    raise exception 'Sandbox PaymentIntent does not match the authorized card' using errcode='22023';
  end if;
  if c.phase in ('paid','failed','expired') then return c.phase; end if;
  if p_status in ('succeeded','canceled') then
    if p_status='canceled' and c.phase='review' and exists(
      select 1 from public.orders where id=p_order and status='awaiting_payment' and payment_status='pending'
    ) then
      update private.stripe_checkouts set phase='processing' where id=c.id;
    end if;
    result:=private.apply_stripe_settlement_event(p_event,c.id,c.order_id,null,false,c.amount_minor,c.currency,
      'complete',case when p_status='succeeded' then 'paid' else 'unpaid' end,p_intent,p_status='canceled');
    update private.stripe_checkouts set test_lease=null,test_lease_until=null where id=c.id;
    if p_status='canceled' then
      update private.test_replenishment_mandates set last_blocked_at=clock_timestamp(),last_block_reason='provider_declined'
        where id=a.id and state='authorized';
    end if;
    return result;
  end if;
  update private.stripe_checkouts set payment_intent=p_intent,updated_at=clock_timestamp(),
    phase=case when phase='review' then phase else 'processing' end,
    next_check_at=clock_timestamp()+interval '2 minutes',test_lease=null,test_lease_until=null where id=c.id;
  return 'processing';
end $$;

create function public.prepare_test_replenishment_charges(p_origin text,p_limit integer default 5,p_schedule uuid default null)
returns integer language sql security invoker set search_path='' as $$select private.prepare_test_replenishment_charges(p_origin,p_limit,p_schedule)$$;
create function public.claim_test_replenishment_charges(p_limit integer default 5,p_schedule uuid default null)
returns jsonb language sql security invoker set search_path='' as $$select private.claim_test_replenishment_charges(p_limit,p_schedule)$$;
create function public.dispatch_test_replenishment_charge(p_attempt uuid,p_lease uuid,p_enabled boolean)
returns jsonb language sql security invoker set search_path='' as $$select private.dispatch_test_replenishment_charge(p_attempt,p_lease,p_enabled)$$;
create function public.apply_test_replenishment_payment(p_attempt uuid,p_order uuid,p_live boolean,p_event text,
 p_intent text,p_customer text,p_method text,p_amount bigint,p_currency text,p_status text,p_received bigint)
returns text language sql security invoker set search_path='' as $$
 select private.apply_test_replenishment_payment(p_attempt,p_order,p_live,p_event,p_intent,p_customer,p_method,p_amount,p_currency,p_status,p_received)
$$;

create or replace function private.stripe_checkout_status(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.orders; begin
  select * into o from public.orders where id=p_order;
  if not found or private.app_user_id() is null or (o.user_id<>private.app_user_id()
    and not private.has_role(o.market,array['admin','operations'])) then return null; end if;
  return (select jsonb_build_object('phase',phase,'livemode',livemode,'attention',attention,
    'updatedAt',updated_at,'testRenewal',test_mandate_id is not null)
    from private.stripe_checkouts where order_id=o.id);
end $$;

revoke all on function
  private.prepare_test_replenishment_charges(text,integer,uuid),public.prepare_test_replenishment_charges(text,integer,uuid),
  private.claim_test_replenishment_charges(integer,uuid),public.claim_test_replenishment_charges(integer,uuid),
  private.dispatch_test_replenishment_charge(uuid,uuid,boolean),public.dispatch_test_replenishment_charge(uuid,uuid,boolean),
  private.apply_test_replenishment_payment(uuid,uuid,boolean,text,text,text,text,bigint,text,text,bigint),
  public.apply_test_replenishment_payment(uuid,uuid,boolean,text,text,text,text,bigint,text,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function
  private.prepare_test_replenishment_charges(text,integer,uuid),public.prepare_test_replenishment_charges(text,integer,uuid),
  private.claim_test_replenishment_charges(integer,uuid),public.claim_test_replenishment_charges(integer,uuid),
  private.dispatch_test_replenishment_charge(uuid,uuid,boolean),public.dispatch_test_replenishment_charge(uuid,uuid,boolean),
  private.apply_test_replenishment_payment(uuid,uuid,boolean,text,text,text,text,bigint,text,text,bigint),
  public.apply_test_replenishment_payment(uuid,uuid,boolean,text,text,text,text,bigint,text,text,bigint)
  to service_role;

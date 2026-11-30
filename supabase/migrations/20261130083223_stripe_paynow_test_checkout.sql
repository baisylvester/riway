-- Freeze hosted Checkout options before the first provider call. Attempts
-- created before this migration keep their original idempotency parameters.
alter table private.stripe_checkouts
  add column paynow_configuration text,
  add column exclude_paynow boolean not null default false,
  add constraint stripe_paynow_test_only check (
    paynow_configuration is null or (
      paynow_configuration ~ '^pmc_[A-Za-z0-9]+$'
      and not livemode and currency='sgd' and test_mandate_id is null
      and amount_minor between 50 and 20000000
    )
  );
alter table private.stripe_checkouts alter column exclude_paynow set default true;

create function public.prepare_hosted_stripe_checkout(
  p_order uuid, p_user uuid, p_live boolean, p_origin text,
  p_method text default null, p_paynow_configuration text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  c private.stripe_checkouts;
  existing boolean;
  attempt jsonb;
begin
  if p_method is not null and p_method not in ('standard','paynow') then
    raise exception 'Invalid Stripe payment method';
  end if;
  -- Use the existing Stripe/Xendit order lock before checking the attempt.
  select * into o from public.orders where id=p_order and user_id=p_user for update;
  if not found then raise exception 'Order unavailable'; end if;
  select * into c from private.stripe_checkouts where order_id=o.id;
  existing:=found;
  if existing and p_method is not null and
     (p_method='paynow') is distinct from (c.paynow_configuration is not null) then
    raise exception 'Use the payment method already selected for this order' using errcode='PWN01';
  end if;
  if not existing and p_method='paynow' and (
    p_paynow_configuration is null or p_paynow_configuration !~ '^pmc_[A-Za-z0-9]+$'
    or p_live is distinct from false or o.market<>'SG' or o.currency<>'SGD'
    or o.total_minor not between 50 and 20000000
  ) then
    raise exception 'PayNow test checkout is unavailable for this order' using errcode='PWN01';
  end if;
  attempt:=public.prepare_stripe_checkout(p_order,p_user,p_live,p_origin);
  if not existing then
    if p_method='paynow' then
      update private.stripe_checkouts
        set paynow_configuration=p_paynow_configuration,exclude_paynow=false
        where id=(attempt->>'id')::uuid returning * into c;
    else
      select * into c from private.stripe_checkouts where id=(attempt->>'id')::uuid;
    end if;
  end if;
  return attempt || jsonb_build_object(
    'payNowConfiguration',c.paynow_configuration,'excludePayNow',c.exclude_paynow
  );
end
$$;

-- Keep the existing entry point for standard Checkout and enforce separate
-- verified PayNow evidence before using the same settlement transaction.
create or replace function public.apply_stripe_checkout_event(
  p_event text,p_attempt uuid,p_order uuid,p_session text,p_live boolean,
  p_amount bigint,p_currency text,p_status text,p_payment text,p_intent text,p_failed boolean default false
) returns text language plpgsql security definer set search_path='' as $$
begin
  if p_session is null then raise exception 'Hosted Stripe session required'; end if;
  if exists(select 1 from private.stripe_checkouts where id=p_attempt and paynow_configuration is not null) then
    raise exception 'PayNow checkout evidence required';
  end if;
  return private.apply_stripe_settlement_event(
    p_event,p_attempt,p_order,p_session,p_live,p_amount,p_currency,p_status,p_payment,p_intent,p_failed
  );
end
$$;

create function public.apply_stripe_paynow_checkout_event(
  p_event text,p_attempt uuid,p_order uuid,p_session text,p_live boolean,
  p_amount bigint,p_currency text,p_status text,p_payment text,p_intent text,
  p_failed boolean,p_configuration text,p_verified_method text
) returns text language plpgsql security definer set search_path='' as $$
begin
  if p_session is null or p_live is distinct from false or p_currency is distinct from 'sgd'
     or p_configuration is null or not exists (
       select 1 from private.stripe_checkouts where id=p_attempt and paynow_configuration=p_configuration
     ) or (p_payment='paid' and p_verified_method is distinct from 'paynow') then
    raise exception 'PayNow checkout evidence does not match';
  end if;
  return private.apply_stripe_settlement_event(
    p_event,p_attempt,p_order,p_session,p_live,p_amount,p_currency,p_status,p_payment,p_intent,p_failed
  );
end
$$;

revoke all on function public.prepare_hosted_stripe_checkout(uuid,uuid,boolean,text,text,text),
  public.apply_stripe_paynow_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.prepare_hosted_stripe_checkout(uuid,uuid,boolean,text,text,text),
  public.apply_stripe_paynow_checkout_event(text,uuid,uuid,text,boolean,bigint,text,text,text,text,boolean,text,text)
  to service_role;

create or replace function private.stripe_checkout_status(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.orders; begin
  select * into o from public.orders where id=p_order;
  if not found or private.app_user_id() is null or (o.user_id<>private.app_user_id()
    and not private.has_role(o.market,array['admin','operations'])) then return null; end if;
  return (select jsonb_build_object('phase',phase,'livemode',livemode,'attention',attention,
    'updatedAt',updated_at,'testRenewal',test_mandate_id is not null,'payNow',paynow_configuration is not null)
    from private.stripe_checkouts where order_id=o.id);
end $$;

create or replace function private.staff_stripe_payments() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
    select s.order_id,o.market,s.phase,s.livemode,s.amount_minor,s.currency,s.attention,s.updated_at,
      case when s.paynow_configuration is not null then 'paynow'
           when s.test_mandate_id is not null then 'renewal' else 'checkout' end as method
    from private.stripe_checkouts s join public.orders o on o.id=s.order_id
    where private.has_role(o.market,array['admin','operations']) order by s.updated_at desc limit 100
  ) r;
$$;

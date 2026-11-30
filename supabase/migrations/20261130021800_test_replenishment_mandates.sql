-- Stripe setup sessions for a separate, sandbox-only replenishment mandate.
-- No live mandate may enter this table, and completing setup makes no payment.
create table private.test_replenishment_policies (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references private.replenishment_rules(id),
  currency text not null check(currency in ('PHP','SGD','MYR')),
  max_minor bigint not null check(max_minor between 1 and 9007199254740991),
  version text not null check(length(version) between 3 and 120),
  terms text not null check(length(terms) between 20 and 8000),
  checkout_terms_version text not null,
  approval_reference text not null check(length(approval_reference) between 5 and 160),
  approved_by uuid not null references public.app_users(id),
  approved_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  unique(rule_id,version)
);
create unique index test_replenishment_current_policy on private.test_replenishment_policies(rule_id)
  where withdrawn_at is null;

create table private.test_replenishment_mandates (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references private.replenishment_schedules(id),
  policy_id uuid not null references private.test_replenishment_policies(id),
  schedule_revision integer not null,
  state text not null default 'pending' check(state in ('pending','authorized','revoked','expired','rejected')),
  stripe_customer text unique check(stripe_customer ~ '^cus_[A-Za-z0-9]{6,100}$'),
  stripe_session text unique check(stripe_session ~ '^cs_test_[A-Za-z0-9]{6,180}$'),
  stripe_setup_intent text unique check(stripe_setup_intent ~ '^seti_[A-Za-z0-9]{6,100}$'),
  stripe_payment_method text check(stripe_payment_method ~ '^pm_[A-Za-z0-9]{6,100}$'),
  consented_at timestamptz not null default clock_timestamp(),
  setup_expires_at timestamptz not null,
  authorized_at timestamptz,
  ended_at timestamptz,
  last_blocked_at timestamptz,
  last_block_reason text check(last_block_reason in
    ('review_required','provider_declined','provider_review','payment_disabled')),
  check((stripe_setup_intent is null)=(stripe_payment_method is null)),
  check(state<>'authorized' or (authorized_at is not null and stripe_setup_intent is not null and stripe_session is not null))
);
create unique index test_replenishment_open_mandate on private.test_replenishment_mandates(schedule_id)
  where state in ('pending','authorized');
create index test_replenishment_mandate_history on private.test_replenishment_mandates(schedule_id,consented_at desc);
alter table private.test_replenishment_policies enable row level security;
alter table private.test_replenishment_mandates enable row level security;
revoke all on private.test_replenishment_policies,private.test_replenishment_mandates from public,anon,authenticated,service_role;

create function private.approve_test_replenishment_policy(
  p_rule uuid,p_max_minor bigint,p_version text,p_terms text,p_reference text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  rule private.replenishment_rules;
  m public.markets;
  actor uuid:=private.app_user_id();
  result uuid;
begin
  select * into rule from private.replenishment_rules where id=p_rule for update;
  if not found or actor is null or not private.has_role(rule.market,array['admin','compliance']) then
    raise exception 'Market schedule approval required' using errcode='42501';
  end if;
  select * into m from public.markets where code=rule.market;
  if rule.withdrawn_at is not null or m.checkout_terms_version is null
    or p_max_minor is null or p_max_minor not between 1 and 9007199254740991
    or p_version is null or length(btrim(p_version)) not between 3 and 120 or p_version ~ '[[:cntrl:]]'
    or p_terms is null or length(btrim(p_terms)) not between 20 and 8000 or p_terms ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'
    or p_reference is null or length(btrim(p_reference)) not between 5 and 160 or p_reference ~ '[[:cntrl:]]' then
    raise exception 'Versioned sandbox approval, amount and terms are required' using errcode='22023';
  end if;
  insert into private.test_replenishment_policies(rule_id,currency,max_minor,version,terms,checkout_terms_version,
    approval_reference,approved_by) values(rule.id,m.currency,p_max_minor,btrim(p_version),btrim(p_terms),
    m.checkout_terms_version,btrim(p_reference),actor) returning id into result;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'TEST_REPLENISHMENT_POLICY_APPROVED','test_replenishment_policies',result::text);
  return result;
end $$;

create function private.withdraw_test_replenishment_policy(p_policy uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  r private.replenishment_rules;
  actor uuid:=private.app_user_id();
begin
  select rule.* into r from private.replenishment_rules rule join private.test_replenishment_policies p
    on p.rule_id=rule.id where p.id=p_policy for update of rule;
  if not found or actor is null or not private.has_role(r.market,array['admin','compliance']) then
    raise exception 'Market schedule approval required' using errcode='42501';
  end if;
  update private.test_replenishment_policies set withdrawn_at=clock_timestamp() where id=p_policy and withdrawn_at is null;
  if found then
    insert into public.audit_logs(actor_id,action,entity,entity_id)
      values(actor,'TEST_REPLENISHMENT_POLICY_WITHDRAWN','test_replenishment_policies',p_policy::text);
  end if;
end $$;

create function private.staff_test_replenishment_policies(p_market text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or not private.has_role(p_market,array['admin','compliance']) then
    raise exception 'Market schedule approval required' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'ruleId',p.rule_id,'version',p.version,
    'currency',p.currency,'maxMinor',p.max_minor,'approvalReference',p.approval_reference,
    'checkoutTermsCurrent',p.checkout_terms_version=m.checkout_terms_version) order by p.approved_at,p.id)
    from private.test_replenishment_policies p join private.replenishment_rules r on r.id=p.rule_id
    join public.markets m on m.code=r.market
    where r.market=p_market and r.withdrawn_at is null and p.withdrawn_at is null),'[]'::jsonb);
end $$;

create function private.my_test_replenishment_mandates()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.app_user_id();
begin
  if actor is null then raise exception 'Sign in required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('scheduleId',s.id,
    'policy',case when p.id is not null and r.withdrawn_at is null and p.checkout_terms_version=m.checkout_terms_version
      then jsonb_build_object('id',p.id,'version',p.version,'terms',p.terms,'currency',p.currency,'maxMinor',p.max_minor) end,
    'mandate',case when a.id is not null then jsonb_build_object('id',a.id,
      'state',case when a.state='pending' and a.setup_expires_at<=now() then 'expired' else a.state end,
      'policyId',a.policy_id,'authorizedAt',a.authorized_at,
      'blockReason',a.last_block_reason,
      'usable',coalesce(s.state='active' and a.state='authorized' and p.id=a.policy_id and r.withdrawn_at is null
         and p.checkout_terms_version=m.checkout_terms_version and m.online_sales_approved and m.payments_ready
         and a.last_block_reason is null,false)) end
  ) order by s.consented_at,s.id)
    from (select * from private.replenishment_schedules where user_id=actor and state<>'cancelled'
      order by consented_at desc,id limit 100) s
    join private.replenishment_rules r on r.id=s.rule_id join public.markets m on m.code=s.market
    left join private.test_replenishment_policies p on p.rule_id=s.rule_id and p.withdrawn_at is null
    left join lateral (select id,policy_id,state,authorized_at,setup_expires_at,last_block_reason from private.test_replenishment_mandates
      where schedule_id=s.id order by consented_at desc,id limit 1) a on true
    where p.id is not null or a.id is not null),'[]'::jsonb);
end $$;

create function private.begin_test_replenishment_mandate(p_schedule uuid,p_revision integer,p_policy uuid,p_version text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  s private.replenishment_schedules;
  p private.test_replenishment_policies;
  mandate private.test_replenishment_mandates;
  actor uuid:=private.app_user_id();
  result uuid;
begin
  select * into s from private.replenishment_schedules where id=p_schedule and user_id=actor for update;
  if not found or actor is null then raise exception 'Schedule unavailable' using errcode='42501'; end if;
  if s.revision is distinct from p_revision then raise exception 'Schedule changed' using errcode='40001'; end if;
  select policy.* into p from private.test_replenishment_policies policy
    join private.replenishment_rules r on r.id=policy.rule_id join public.markets market on market.code=r.market
    where policy.id=p_policy and r.id=s.rule_id and r.withdrawn_at is null and policy.withdrawn_at is null
      and market.checkout_terms_version=policy.checkout_terms_version and market.currency=policy.currency
      and market.online_sales_approved and market.payments_ready for share of policy,r;
  if not found or s.state<>'active' or p.version is distinct from p_version then
    raise exception 'Current sandbox schedule terms are required' using errcode='22023';
  end if;
  select * into mandate from private.test_replenishment_mandates where schedule_id=s.id and state in ('pending','authorized') for update;
  if found then
    if mandate.state='authorized' then
      raise exception 'Revoke the existing mandate before setting up a new one' using errcode='22023';
    end if;
    if mandate.setup_expires_at>clock_timestamp() and mandate.policy_id=p.id and mandate.schedule_revision=s.revision then
      return mandate.id;
    end if;
    update private.test_replenishment_mandates set state='expired',ended_at=clock_timestamp() where id=mandate.id;
  end if;
  perform private.check_rate('test_replenishment_setup',5,3600);
  insert into private.test_replenishment_mandates(schedule_id,policy_id,schedule_revision,setup_expires_at)
    values(s.id,p.id,s.revision,clock_timestamp()+interval '1 hour') returning id into result;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'TEST_REPLENISHMENT_MANDATE_CONSENT','test_replenishment_mandates',result::text);
  return result;
end $$;

create function private.revoke_test_replenishment_mandate(p_schedule uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s private.replenishment_schedules;
  mandate uuid;
  actor uuid:=private.app_user_id();
begin
  select * into s from private.replenishment_schedules where id=p_schedule and user_id=actor for update;
  if not found or actor is null then raise exception 'Schedule unavailable' using errcode='42501'; end if;
  update private.test_replenishment_mandates set state='revoked',ended_at=clock_timestamp()
    where schedule_id=s.id and state in ('pending','authorized') returning id into mandate;
  if mandate is not null then
    insert into public.audit_logs(actor_id,action,entity,entity_id)
      values(actor,'TEST_REPLENISHMENT_MANDATE_REVOKED','test_replenishment_mandates',mandate::text);
  end if;
  return true;
end $$;

create function private.cancel_test_replenishment_mandate()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update private.test_replenishment_mandates set state='revoked',ended_at=clock_timestamp()
    where schedule_id=new.id and state in ('pending','authorized');
  return new;
end $$;
create trigger test_replenishment_cancel_mandate after update of state on private.replenishment_schedules
  for each row when (new.state='cancelled' and old.state<>'cancelled')
  execute function private.cancel_test_replenishment_mandate();

create function private.test_replenishment_setup(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',a.id,'currency',lower(p.currency),'customer',a.stripe_customer,
    'session',a.stripe_session,'expiresAt',floor(extract(epoch from a.setup_expires_at))::bigint)
  from private.test_replenishment_mandates a join private.test_replenishment_policies p on p.id=a.policy_id
  join private.replenishment_schedules s on s.id=a.schedule_id
  where a.id=p_id and a.state='pending' and s.state='active' and s.revision=a.schedule_revision
    and p.withdrawn_at is null and a.setup_expires_at>now()
$$;

create function private.bind_test_replenishment_setup(p_id uuid,p_customer text,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
declare m private.test_replenishment_mandates;
begin
  if p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{6,100}$'
    or (p_session is not null and p_session !~ '^cs_test_[A-Za-z0-9]{6,180}$') then
    raise exception 'Invalid Stripe sandbox setup reference' using errcode='22023';
  end if;
  select * into m from private.test_replenishment_mandates where id=p_id for update;
  if found and m.state='authorized' and m.stripe_customer=p_customer and m.stripe_session=p_session then
    return true;
  end if;
  if not found or m.state<>'pending' or m.setup_expires_at<=clock_timestamp()
    or (m.stripe_customer is not null and m.stripe_customer<>p_customer)
    or (m.stripe_session is not null and p_session is not null and m.stripe_session<>p_session) then return false; end if;
  update private.test_replenishment_mandates set stripe_customer=p_customer,stripe_session=coalesce(stripe_session,p_session)
    where id=p_id;
  return true;
end $$;

create function private.apply_test_replenishment_setup(p_id uuid,p_live boolean,p_customer text,p_session text,
  p_outcome text,p_intent text,p_method text)
returns text language plpgsql security definer set search_path='' as $$
declare
  a private.test_replenishment_mandates;
  s private.replenishment_schedules;
  owner uuid;
begin
  if p_live is distinct from false or p_id is null or p_customer is null or p_session is null
    or p_outcome is null or p_outcome not in ('authorized','expired','rejected')
    or (p_outcome='authorized' and (p_intent is null or p_intent !~ '^seti_[A-Za-z0-9]{6,100}$'
      or p_method is null or p_method !~ '^pm_[A-Za-z0-9]{6,100}$')) then
    raise exception 'Invalid verified sandbox setup outcome' using errcode='22023';
  end if;
  select * into a from private.test_replenishment_mandates where id=p_id;
  if not found then return 'unknown'; end if;
  select * into s from private.replenishment_schedules where id=a.schedule_id for update;
  select * into a from private.test_replenishment_mandates where id=p_id for update;
  if a.stripe_customer is distinct from p_customer or
     (a.stripe_session is not null and a.stripe_session<>p_session)
     or p_session !~ '^cs_test_[A-Za-z0-9]{6,180}$' then
    raise exception 'Stripe sandbox session is not bound to this consent' using errcode='22023';
  end if;
  if a.state='authorized' then
    if p_outcome='authorized' and (a.stripe_setup_intent is distinct from p_intent
      or a.stripe_payment_method is distinct from p_method) then
      raise exception 'Stripe setup evidence changed' using errcode='22023';
    end if;
    return a.state;
  end if;
  if a.state<>'pending' then return a.state; end if;
  owner:=s.user_id;
  if p_outcome='authorized' then
    if s.state<>'active' or s.revision<>a.schedule_revision or not exists(
      select 1 from private.test_replenishment_policies p join private.replenishment_rules r on r.id=p.rule_id
      join public.markets m on m.code=r.market
      where p.id=a.policy_id and p.withdrawn_at is null and r.withdrawn_at is null
        and m.checkout_terms_version=p.checkout_terms_version and m.online_sales_approved and m.payments_ready
    ) then
      update private.test_replenishment_mandates set state='revoked',ended_at=clock_timestamp() where id=a.id;
      return 'revoked';
    end if;
    update private.test_replenishment_mandates set state='authorized',stripe_session=p_session,stripe_setup_intent=p_intent,
      stripe_payment_method=p_method,authorized_at=clock_timestamp() where id=a.id;
    insert into public.audit_logs(actor_id,action,entity,entity_id)
      values(owner,'TEST_REPLENISHMENT_MANDATE_AUTHORIZED','test_replenishment_mandates',a.id::text);
  else
    update private.test_replenishment_mandates set state=p_outcome,stripe_session=p_session,ended_at=clock_timestamp() where id=a.id;
  end if;
  return p_outcome;
end $$;

create function public.approve_test_replenishment_policy(p_rule uuid,p_max_minor bigint,p_version text,p_terms text,p_reference text)
returns uuid language sql security invoker set search_path='' as $$
 select private.approve_test_replenishment_policy(p_rule,p_max_minor,p_version,p_terms,p_reference)
$$;
create function public.withdraw_test_replenishment_policy(p_policy uuid)
returns void language sql security invoker set search_path='' as $$select private.withdraw_test_replenishment_policy(p_policy)$$;
create function public.staff_test_replenishment_policies(p_market text)
returns jsonb language sql stable security invoker set search_path='' as $$select private.staff_test_replenishment_policies(p_market)$$;
create function public.my_test_replenishment_mandates()
returns jsonb language sql stable security invoker set search_path='' as $$select private.my_test_replenishment_mandates()$$;
create function public.begin_test_replenishment_mandate(p_schedule uuid,p_revision integer,p_policy uuid,p_version text)
returns uuid language sql security invoker set search_path='' as $$
 select private.begin_test_replenishment_mandate(p_schedule,p_revision,p_policy,p_version)
$$;
create function public.revoke_test_replenishment_mandate(p_schedule uuid)
returns boolean language sql security invoker set search_path='' as $$select private.revoke_test_replenishment_mandate(p_schedule)$$;
create function public.test_replenishment_setup(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$select private.test_replenishment_setup(p_id)$$;
create function public.bind_test_replenishment_setup(p_id uuid,p_customer text,p_session text)
returns boolean language sql security invoker set search_path='' as $$select private.bind_test_replenishment_setup(p_id,p_customer,p_session)$$;
create function public.apply_test_replenishment_setup(p_id uuid,p_live boolean,p_customer text,p_session text,p_outcome text,p_intent text,p_method text)
returns text language sql security invoker set search_path='' as $$
 select private.apply_test_replenishment_setup(p_id,p_live,p_customer,p_session,p_outcome,p_intent,p_method)
$$;

revoke all on function
  private.cancel_test_replenishment_mandate(),
  private.approve_test_replenishment_policy(uuid,bigint,text,text,text),public.approve_test_replenishment_policy(uuid,bigint,text,text,text),
  private.withdraw_test_replenishment_policy(uuid),public.withdraw_test_replenishment_policy(uuid),
  private.staff_test_replenishment_policies(text),public.staff_test_replenishment_policies(text),
  private.my_test_replenishment_mandates(),public.my_test_replenishment_mandates(),
  private.begin_test_replenishment_mandate(uuid,integer,uuid,text),public.begin_test_replenishment_mandate(uuid,integer,uuid,text),
  private.revoke_test_replenishment_mandate(uuid),public.revoke_test_replenishment_mandate(uuid),
  private.test_replenishment_setup(uuid),public.test_replenishment_setup(uuid),
  private.bind_test_replenishment_setup(uuid,text,text),public.bind_test_replenishment_setup(uuid,text,text),
  private.apply_test_replenishment_setup(uuid,boolean,text,text,text,text,text),public.apply_test_replenishment_setup(uuid,boolean,text,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function
  private.approve_test_replenishment_policy(uuid,bigint,text,text,text),public.approve_test_replenishment_policy(uuid,bigint,text,text,text),
  private.withdraw_test_replenishment_policy(uuid),public.withdraw_test_replenishment_policy(uuid),
  private.staff_test_replenishment_policies(text),public.staff_test_replenishment_policies(text),
  private.my_test_replenishment_mandates(),public.my_test_replenishment_mandates(),
  private.begin_test_replenishment_mandate(uuid,integer,uuid,text),public.begin_test_replenishment_mandate(uuid,integer,uuid,text),
  private.revoke_test_replenishment_mandate(uuid),public.revoke_test_replenishment_mandate(uuid)
  to authenticated;
grant execute on function
  private.test_replenishment_setup(uuid),public.test_replenishment_setup(uuid),
  private.bind_test_replenishment_setup(uuid,text,text),public.bind_test_replenishment_setup(uuid,text,text),
  private.apply_test_replenishment_setup(uuid,boolean,text,text,text,text,text),public.apply_test_replenishment_setup(uuid,boolean,text,text,text,text,text)
  to service_role;

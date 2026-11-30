-- Existing-member verification has an independent identity ledger. It neither
-- changes the sponsor frozen on an order nor grants commercial entitlements.
create table private.riway_member_review_markets (
  market text primary key references public.markets(code),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120)
);
create table private.riway_member_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id),
  market text not null references public.markets(code),
  member_id text not null check(length(member_id) between 2 and 128 and member_id !~ '[[:cntrl:]]'),
  challenge text not null default replace(gen_random_uuid()::text,'-',''),
  status text not null default 'pending' check(status in ('pending','verified','withdrawn','expired')),
  created_at timestamptz not null default clock_timestamp(),
  valid_until timestamptz not null default clock_timestamp()+interval '2 days',
  verified_sponsor_id text check(length(verified_sponsor_id) between 1 and 128 and verified_sponsor_id !~ '[[:cntrl:]]'),
  verification_reference text check(length(verification_reference) between 5 and 200 and verification_reference !~ '[[:cntrl:]]'),
  reviewed_by uuid references public.app_users(id),
  reviewed_at timestamptz,
  check ((status='verified')=(reviewed_by is not null and reviewed_at is not null and verification_reference is not null)),
  check (verified_sponsor_id is distinct from member_id)
);
create unique index riway_member_claim_one_open on private.riway_member_claims(user_id) where status in ('pending','verified');
create unique index riway_member_claim_verified_id on private.riway_member_claims(member_id) where status='verified';
create index riway_member_claim_owner_history on private.riway_member_claims(user_id,created_at desc,id);
create index riway_member_claim_staff_queue on private.riway_member_claims(market,created_at,id) where status='pending';
alter table private.riway_member_review_markets enable row level security;
alter table private.riway_member_claims enable row level security;
revoke all on private.riway_member_review_markets,private.riway_member_claims from public,anon,authenticated,service_role;

create function private.my_riway_member_claim(p_market text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); c private.riway_member_claims;
begin
  if actor is null then return null; end if;
  select * into c from private.riway_member_claims where user_id=actor order by created_at desc,id desc limit 1;
  return jsonb_build_object('available',exists(select 1 from private.riway_member_review_markets where market=p_market),
    'claim',case when c.id is not null then jsonb_build_object('id',c.id,'market',c.market,'memberId',c.member_id,
      'status',case when c.status='pending' and c.valid_until<=now() then 'expired' else c.status end,
      'validUntil',c.valid_until,'challenge',case when c.status='pending' and c.valid_until>now() then c.challenge end,
      'reviewedAt',c.reviewed_at,'verifiedSponsorId',c.verified_sponsor_id) end);
end $$;

create function private.submit_riway_member_claim(p_market text,p_member text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id(); c private.riway_member_claims; m text:=btrim(p_member);
begin
  if actor is null or not exists(select 1 from private.riway_member_review_markets where market=p_market) then
    raise exception 'Existing-membership review unavailable' using errcode='42501';
  end if;
  if m is null or length(m) not between 2 and 128 or m ~ '[[:cntrl:]]' then
    raise exception 'Invalid member ID' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('membership:'||actor::text,0));
  update private.riway_member_claims set status='expired' where user_id=actor and status='pending' and valid_until<=clock_timestamp();
  select * into c from private.riway_member_claims where user_id=actor and status in ('pending','verified');
  if c.id is not null then
    if c.status='pending' and c.market=p_market and c.member_id=m then return c.id; end if;
    raise exception 'Already under review or verified' using errcode='40001';
  end if;
  if (select count(*) from private.riway_member_claims where user_id=actor and created_at>now()-interval '1 day')>=3 then
    raise exception 'Please try again tomorrow' using errcode='57014';
  end if;
  insert into private.riway_member_claims(user_id,market,member_id) values(actor,p_market,m) returning * into c;
  return c.id;
end $$;

create function private.withdraw_riway_member_claim(p_claim uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id();
begin
  if actor is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('membership:'||actor::text,0));
  update private.riway_member_claims set status='withdrawn' where id=p_claim and user_id=actor and status='pending';
  return found;
end $$;

create function private.staff_riway_member_claims(p_market text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or not private.has_role(p_market,array['admin','compliance']) then return null; end if;
  if p_page is null or p_page not between 1 and 1000 then return null; end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r."createdAt",r.id) from (
    select id,member_id as "memberId",market,created_at as "createdAt",valid_until as "validUntil"
    from private.riway_member_claims where market=p_market and status='pending' and valid_until>now()
    order by created_at,id limit 25 offset ((p_page-1)*25)
  ) r),'[]'::jsonb);
end $$;

create function private.verify_riway_member_claim(p_claim uuid,p_challenge text,p_member text,p_sponsor text,p_reference text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c private.riway_member_claims; actor uuid:=private.app_user_id(); intro text;
  m text:=btrim(p_member); sponsor text:=nullif(btrim(p_sponsor),''); reference text:=btrim(p_reference);
begin
  select * into c from private.riway_member_claims where id=p_claim;
  if c.id is null or actor is null or actor=c.user_id or not private.has_role(c.market,array['admin','compliance'])
    or not exists(select 1 from private.riway_member_review_markets where market=c.market) then
    raise exception 'Existing-member review access denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('membership:'||c.user_id::text,0));
  select * into c from private.riway_member_claims where id=p_claim for update;
  if c.challenge is distinct from p_challenge or c.member_id is distinct from m or reference is null or
    length(reference) not between 5 and 200 or reference ~ '[[:cntrl:]]' or
    (sponsor is not null and (length(sponsor)>128 or sponsor ~ '[[:cntrl:]]' or sponsor=m)) then
    raise exception 'Verified RIWAY identity details do not match the claim' using errcode='22023';
  end if;
  if c.status='verified' then
    if (c.verified_sponsor_id,c.verification_reference) is not distinct from (sponsor,reference) then return true; end if;
    raise exception 'Claim was verified with other evidence' using errcode='40001';
  end if;
  if c.status<>'pending' or c.valid_until<=clock_timestamp() then
    raise exception 'A current membership claim is required' using errcode='22023';
  end if;
  select d.external_member_id into intro from public.sponsor_attributions s
    join public.distributor_profiles d on d.user_id=s.distributor_id where s.user_id=c.user_id;
  if intro is not null and intro is distinct from sponsor then
    raise exception 'RIWAY placement differs from the existing website introduction' using errcode='23514';
  end if;
  update private.riway_member_claims set status='verified',verified_sponsor_id=sponsor,verification_reference=reference,
    reviewed_by=actor,reviewed_at=clock_timestamp() where id=c.id;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'RIWAY_EXISTING_MEMBER_VERIFIED','riway_member_claims',c.id::text);
  return true;
end $$;

-- Existing-member links and qualifying-purchase links must agree about the
-- same application identity. A single external-ID lock covers both writers.
create function private.guard_riway_member_identity()
returns trigger language plpgsql security definer set search_path='' as $$
declare linked_user uuid; linked_member text;
begin
  if TG_TABLE_NAME='riway_member_claims' then
    if NEW.status<>'verified' then return NEW; end if;
    linked_member:=NEW.member_id;
  else
    linked_member:=NEW.external_member_id;
  end if;
  linked_user:=NEW.user_id;
  perform pg_advisory_xact_lock(hashtextextended('membership:'||linked_user::text,0));
  perform pg_advisory_xact_lock(hashtextextended('riway-member:'||linked_member,0));
  if exists(select 1 from private.riway_member_claims where status='verified' and
      ((user_id=linked_user and member_id<>linked_member) or (member_id=linked_member and user_id<>linked_user)))
    or (TG_TABLE_NAME='riway_member_claims' and (
      exists(select 1 from public.memberships
        where (user_id=linked_user and external_member_id<>linked_member) or (external_member_id=linked_member and user_id<>linked_user))
      or exists(select 1 from public.distributor_profiles
        where (user_id=linked_user and external_member_id<>linked_member) or (external_member_id=linked_member and user_id<>linked_user)))) then
    raise exception 'RIWAY identity does not match an existing binding' using errcode='23505';
  end if;
  return NEW;
end $$;
create trigger verify_riway_member_claim_identity before update of status on private.riway_member_claims
  for each row execute function private.guard_riway_member_identity();
create trigger membership_riway_identity_binding before insert or update of user_id,external_member_id on public.memberships
  for each row execute function private.guard_riway_member_identity();
create trigger distributor_riway_identity_binding before insert or update of user_id,external_member_id on public.distributor_profiles
  for each row execute function private.guard_riway_member_identity();

create table private.riway_volume_ack_evidence (
  event_id uuid primary key references private.compensation_volume_events(id),
  acknowledgement_reference text not null check(length(acknowledgement_reference) between 5 and 200),
  recorded_by uuid not null references public.app_users(id),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.riway_volume_ack_evidence enable row level security;
revoke all on private.riway_volume_ack_evidence from public,anon,authenticated,service_role;

create function private.staff_riway_volume_ack_target(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e private.compensation_volume_events;
begin
  select * into e from private.compensation_volume_events where id=p_event;
  if e.id is null or not private.has_role(e.market,array['admin','compliance']) then return null; end if;
  return jsonb_build_object('id',e.id,'orderId',e.order_id,'market',e.market,'eventType',e.event_type,
    'status',e.status,'attempts',e.attempts,'externalReference',e.external_reference,
    'amountMinor',e.payload->'totalMinor','currency',e.payload->>'currency');
end $$;

create function private.reconcile_riway_volume_ack(p_event uuid,p_external text,p_amount bigint,p_currency text,p_reference text)
returns boolean language plpgsql security definer set search_path='' as $$
declare e private.compensation_volume_events; actor uuid:=private.app_user_id(); reference text:=btrim(p_reference);
begin
  select * into e from private.compensation_volume_events where id=p_event for update;
  if e.id is null or actor is null or not private.has_role(e.market,array['admin','compliance']) then
    raise exception 'Volume acknowledgement access denied' using errcode='42501';
  end if;
  if e.external_reference is distinct from p_external or e.payload->>'totalMinor' is distinct from p_amount::text
    or e.payload->>'currency' is distinct from p_currency or reference is null or
    length(reference) not between 5 and 200 or reference ~ '[[:cntrl:]]' then
    raise exception 'RIWAY acknowledgement does not match frozen event facts' using errcode='22023';
  end if;
  if e.status='acknowledged' then
    if e.ack_reference=reference then return true; end if;
    raise exception 'Event was acknowledged with another reference' using errcode='40001';
  end if;
  if e.attempts<1 or (e.status='processing' and e.lease_until>clock_timestamp())
    or private.compensation_hold_reason(e) is not null then
    raise exception 'Event is in progress, held, or has not been sent' using errcode='22023';
  end if;
  insert into private.riway_volume_ack_evidence(event_id,acknowledgement_reference,recorded_by) values(e.id,reference,actor);
  update private.compensation_volume_events set status='acknowledged',ack_reference=reference,acknowledged_at=clock_timestamp(),
    last_error_code=null,lease=null,lease_until=null where id=e.id;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'RIWAY_VOLUME_ACK_RECONCILED:'||e.event_type,'compensation_volume_events',e.id::text);
  return true;
end $$;

create function public.my_riway_member_claim(p_market text) returns jsonb language sql stable security invoker set search_path='' as $$select private.my_riway_member_claim(p_market)$$;
create function public.submit_riway_member_claim(p_market text,p_member text) returns uuid language sql security invoker set search_path='' as $$select private.submit_riway_member_claim(p_market,p_member)$$;
create function public.withdraw_riway_member_claim(p_claim uuid) returns boolean language sql security invoker set search_path='' as $$select private.withdraw_riway_member_claim(p_claim)$$;
create function public.staff_riway_member_claims(p_market text,p_page integer) returns jsonb language sql stable security invoker set search_path='' as $$select private.staff_riway_member_claims(p_market,p_page)$$;
create function public.verify_riway_member_claim(p_claim uuid,p_challenge text,p_member text,p_sponsor text,p_reference text) returns boolean language sql security invoker set search_path='' as $$select private.verify_riway_member_claim(p_claim,p_challenge,p_member,p_sponsor,p_reference)$$;
create function public.staff_riway_volume_ack_target(p_event uuid) returns jsonb language sql stable security invoker set search_path='' as $$select private.staff_riway_volume_ack_target(p_event)$$;
create function public.reconcile_riway_volume_ack(p_event uuid,p_external text,p_amount bigint,p_currency text,p_reference text) returns boolean language sql security invoker set search_path='' as $$select private.reconcile_riway_volume_ack(p_event,p_external,p_amount,p_currency,p_reference)$$;

revoke all on function private.guard_riway_member_identity(),
 private.my_riway_member_claim(text),public.my_riway_member_claim(text),private.submit_riway_member_claim(text,text),public.submit_riway_member_claim(text,text),
 private.withdraw_riway_member_claim(uuid),public.withdraw_riway_member_claim(uuid),private.staff_riway_member_claims(text,integer),public.staff_riway_member_claims(text,integer),
 private.verify_riway_member_claim(uuid,text,text,text,text),public.verify_riway_member_claim(uuid,text,text,text,text),
 private.staff_riway_volume_ack_target(uuid),public.staff_riway_volume_ack_target(uuid),
 private.reconcile_riway_volume_ack(uuid,text,bigint,text,text),public.reconcile_riway_volume_ack(uuid,text,bigint,text,text)
 from public,anon,authenticated,service_role;
grant execute on function
 private.my_riway_member_claim(text),public.my_riway_member_claim(text),private.submit_riway_member_claim(text,text),public.submit_riway_member_claim(text,text),
 private.withdraw_riway_member_claim(uuid),public.withdraw_riway_member_claim(uuid),private.staff_riway_member_claims(text,integer),public.staff_riway_member_claims(text,integer),
 private.verify_riway_member_claim(uuid,text,text,text,text),public.verify_riway_member_claim(uuid,text,text,text,text),
 private.staff_riway_volume_ack_target(uuid),public.staff_riway_volume_ack_target(uuid),
 private.reconcile_riway_volume_ack(uuid,text,bigint,text,text),public.reconcile_riway_volume_ack(uuid,text,bigint,text,text)
 to authenticated;

alter function private.export_my_data() rename to export_my_data_before_riway_claims;
create function private.export_my_data() returns jsonb language plpgsql security definer set search_path='' as $$
declare exported jsonb:=private.export_my_data_before_riway_claims(); owner uuid:=private.app_user_id(); claims jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'market',market,'memberId',member_id,
    'status',case when status='pending' and valid_until<=now() then 'expired' else status end,
    'createdAt',created_at,'reviewedAt',reviewed_at,'verifiedSponsorId',verified_sponsor_id) order by created_at,id),'[]'::jsonb)
    into claims from private.riway_member_claims where user_id=owner;
  return exported||jsonb_build_object('riwayMemberClaims',claims);
end $$;
create or replace function public.export_my_data() returns jsonb language sql security invoker set search_path='' as $$select private.export_my_data()$$;
revoke all on function private.export_my_data_before_riway_claims(),private.export_my_data(),public.export_my_data()
 from public,anon,authenticated,service_role;
grant execute on function private.export_my_data(),public.export_my_data() to authenticated;

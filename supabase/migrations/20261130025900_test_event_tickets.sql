-- Payment identifiers are visible only to the server and to authorized staff.
-- Ticket policies and payments in this ledger are restricted to test mode.
create table private.test_event_ticket_runtime (
  singleton boolean primary key default true check (singleton),
  enabled_at timestamptz not null default clock_timestamp()
);
alter table private.test_event_ticket_runtime enable row level security;
revoke all on private.test_event_ticket_runtime from public,anon,authenticated,service_role;

create table private.test_event_ticket_policies (
  event_id uuid primary key references public.content_entries(id),
  amount_minor integer not null check (amount_minor between 1 and 9999999),
  currency text not null check (currency in ('PHP','SGD','MYR')),
  terms text not null check (length(btrim(terms)) between 20 and 4000),
  approval_reference text not null check (length(btrim(approval_reference)) between 5 and 120),
  approved_by uuid not null references public.app_users(id),
  approved_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz
);
create table private.test_event_tickets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references private.test_event_ticket_policies(event_id),
  user_id uuid not null references public.app_users(id),
  label text not null check (length(label) between 1 and 120),
  origin text not null check (origin ~ '^https://[a-z0-9.-]+(:[0-9]+)?$'),
  checkout_path text not null check (checkout_path ~ '^/events/[a-z0-9-]+$'),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null check (currency in ('PHP','SGD','MYR')),
  status text not null default 'pending' check (status in ('pending','paid','expired','refunded')),
  session_id text unique check (session_id ~ '^cs_test_[A-Za-z0-9_]{6,180}$'),
  payment_id text unique check (payment_id ~ '^pi_[A-Za-z0-9_]{6,180}$'),
  refund_id text unique check (refund_id ~ '^re_[A-Za-z0-9_]{6,180}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at bigint not null,
  dispatched_at timestamptz,
  next_check_at timestamptz not null default clock_timestamp()+interval '2 minutes',
  paid_at timestamptz,
  refunded_at timestamptz,
  check ((status in ('paid','refunded')) = (payment_id is not null and paid_at is not null)),
  check ((status='refunded') = (refund_id is not null and refunded_at is not null))
);
create unique index test_event_tickets_active on private.test_event_tickets(event_id,user_id) where status in ('pending','paid');
create index test_event_tickets_history on private.test_event_tickets(event_id,user_id,created_at desc);
create index test_event_tickets_due_check on private.test_event_tickets(next_check_at,id) where status='pending' and session_id is not null;
alter table private.test_event_ticket_policies enable row level security;
alter table private.test_event_tickets enable row level security;
revoke all on private.test_event_ticket_policies,private.test_event_tickets from public,anon,authenticated,service_role;

create function private.approve_test_event_tickets(p_event uuid,p_amount integer,p_terms text,p_reference text)
returns void language plpgsql security definer set search_path='' as $$
declare e public.content_entries; curr text;
begin
  select * into e from public.content_entries where id=p_event for update;
  if e.id is null or e.kind<>'event' or e.market is null or e.starts_at<=clock_timestamp()
    or not private.has_role(e.market,array['admin','compliance']) then
    raise exception 'Ticket approval denied' using errcode='42501';
  end if;
  -- Convert only new, market-specific events with an explicit capacity.
  if not exists(select 1 from private.test_event_ticket_runtime) or e.starts_at is null
    or not exists(select 1 from private.event_admission_rules where event_id=e.id)
    or exists(select 1 from public.event_registrations where event_id=e.id) then
    raise exception 'Approve capacity before any registrations' using errcode='22023';
  end if;
  select currency into curr from public.markets where code=e.market;
  insert into private.test_event_ticket_policies(event_id,amount_minor,currency,terms,approval_reference,approved_by)
    values(e.id,p_amount,curr,btrim(p_terms),btrim(p_reference),private.app_user_id());
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(private.app_user_id(),'TEST_EVENT_TICKETS_APPROVED','content_entries',e.id::text);
end $$;

create function private.close_test_event_tickets(p_event uuid)
returns void language plpgsql security definer set search_path='' as $$
declare e public.content_entries;
begin
  select * into e from public.content_entries where id=p_event for update;
  if e.id is null or e.market is null or not private.has_role(e.market,array['admin','compliance']) then
    raise exception 'Ticket access denied' using errcode='42501';
  end if;
  update private.test_event_ticket_policies set closed_at=clock_timestamp() where event_id=e.id and closed_at is null;
  if found then insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(private.app_user_id(),'TEST_EVENT_TICKETS_CLOSED','content_entries',e.id::text); end if;
end $$;

create function private.test_event_ticket_view(p_event uuid,p_staff boolean,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e public.content_entries; p private.test_event_ticket_policies; actor uuid:=private.app_user_id();
begin
  select * into e from public.content_entries where id=p_event and kind='event';
  select * into p from private.test_event_ticket_policies where event_id=p_event;
  if e.id is null or p.event_id is null or p_staff is null or p_page is null or p_page not between 0 and 10000
    or (p_staff and not private.has_role(e.market,array['admin','operations','compliance']))
    or (not p_staff and not(e.status='published' and coalesce(e.publish_at<=now(),true) and coalesce(e.unpublish_at>now(),true))
      and not exists(select 1 from private.test_event_tickets where event_id=e.id and user_id=actor)) then return null; end if;
  return jsonb_build_object('amountMinor',p.amount_minor,'currency',p.currency,'terms',p.terms,
    'open',p.closed_at is null and e.status='published' and e.starts_at>now()+interval '35 minutes'
      and coalesce(e.unpublish_at>now()+interval '35 minutes',true),
    'closed',p.closed_at is not null,
    'approvalReference',case when p_staff then p.approval_reference end,
    'total',(select count(*) from private.test_event_tickets t where event_id=e.id and(p_staff or t.user_id=actor)),
    'tickets',coalesce((select jsonb_agg(to_jsonb(t) order by t."createdAt" desc,t.id) from (
      select a.id,a.status,a.created_at as "createdAt",to_timestamp(a.expires_at) as "expiresAt",
        case when p_staff then a.session_id end as "sessionId",
        case when p_staff then a.payment_id end as "paymentId",
        case when p_staff then a.refund_id end as "refundId"
      from private.test_event_tickets a where a.event_id=e.id and(p_staff or a.user_id=actor)
      order by a.created_at desc,a.id limit 25 offset p_page*25) t),'[]'::jsonb));
end $$;

create function public.approve_test_event_tickets(p_event uuid,p_amount integer,p_terms text,p_reference text)
returns void language sql security invoker set search_path='' as $$ select private.approve_test_event_tickets(p_event,p_amount,p_terms,p_reference) $$;
create function public.close_test_event_tickets(p_event uuid)
returns void language sql security invoker set search_path='' as $$ select private.close_test_event_tickets(p_event) $$;
create function public.test_event_ticket_view(p_event uuid,p_staff boolean default false,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.test_event_ticket_view(p_event,p_staff,p_page) $$;
revoke all on function private.approve_test_event_tickets(uuid,integer,text,text),public.approve_test_event_tickets(uuid,integer,text,text),
  private.close_test_event_tickets(uuid),public.close_test_event_tickets(uuid),
  private.test_event_ticket_view(uuid,boolean,integer),public.test_event_ticket_view(uuid,boolean,integer) from public,anon,authenticated,service_role;
grant execute on function private.approve_test_event_tickets(uuid,integer,text,text),public.approve_test_event_tickets(uuid,integer,text,text),
  private.close_test_event_tickets(uuid),public.close_test_event_tickets(uuid),
  private.test_event_ticket_view(uuid,boolean,integer),public.test_event_ticket_view(uuid,boolean,integer) to authenticated;
grant execute on function private.test_event_ticket_view(uuid,boolean,integer),public.test_event_ticket_view(uuid,boolean,integer) to anon;

create function public.prepare_test_event_ticket(p_event uuid,p_user uuid,p_market text,p_origin text,p_amount integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.content_entries; p private.test_event_ticket_policies; a private.test_event_tickets; cap integer;
begin
  select * into e from public.content_entries where id=p_event for update;
  select * into p from private.test_event_ticket_policies where event_id=p_event;
  if e.id is null or e.kind<>'event' or e.market is distinct from p_market or p.event_id is null
    or not exists(select 1 from private.test_event_ticket_runtime)
    or p.amount_minor is distinct from p_amount or p.closed_at is not null or e.status<>'published'
    or e.starts_at is null or e.starts_at<=clock_timestamp()+interval '35 minutes'
    or e.publish_at>now() or e.unpublish_at<=clock_timestamp()+interval '35 minutes'
    or exists(select 1 from public.event_registrations where event_id=e.id and user_id=p_user and checked_in_at is not null) then
    raise exception 'Tickets are unavailable' using errcode='22023';
  end if;
  select * into a from private.test_event_tickets where event_id=e.id and user_id=p_user and status in ('pending','paid');
  if a.status='pending' and a.dispatched_at is null and a.expires_at<=extract(epoch from clock_timestamp()) then
    update private.test_event_tickets set status='expired' where id=a.id;
    a:=null;
  end if;
  if a.id is null then
    select capacity into cap from private.event_admission_rules where event_id=e.id;
    if cap is null or (select count(*) from private.test_event_tickets where event_id=e.id and status in ('pending','paid'))>=cap then
      raise exception 'All seats are reserved' using errcode='23514';
    end if;
    insert into private.test_event_tickets(event_id,user_id,label,origin,checkout_path,amount_minor,currency,expires_at)
      values(e.id,p_user,left(e.title,120),p_origin,'/events/'||e.slug,p.amount_minor,p.currency,
        floor(extract(epoch from clock_timestamp()+interval '35 minutes'))::bigint) returning * into a;
  end if;
  return jsonb_build_object('id',a.id,'amountMinor',a.amount_minor,'currency',a.currency,'label',a.label,
    'origin',a.origin,'path',a.checkout_path,'status',a.status,'sessionId',a.session_id,'expiresAt',a.expires_at);
end $$;

create function public.dispatch_test_event_checkout(p_ticket uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare a private.test_event_tickets;
begin
  select * into a from private.test_event_tickets where id=p_ticket for update;
  if a.id is null or a.status<>'pending' or a.session_id is not null
    or a.expires_at<=extract(epoch from clock_timestamp()+interval '30 minutes')
    or not exists(select 1 from private.test_event_ticket_runtime) then return false; end if;
  update private.test_event_tickets set dispatched_at=clock_timestamp() where id=a.id and dispatched_at is null;
  return true;
end $$;

create function public.claim_test_event_checkout_checks(p_limit integer)
returns jsonb language sql security definer set search_path='' as $$
  with release_unsubmitted as (
    update private.test_event_tickets set status='expired'
      where status='pending' and dispatched_at is null and expires_at<=extract(epoch from clock_timestamp())
  ), candidates as (
    select id from private.test_event_tickets
    where status='pending' and session_id is not null and next_check_at<=clock_timestamp()
    order by next_check_at,id limit least(10,greatest(0,coalesce(p_limit,0))) for update skip locked
  ), claimed as (
    update private.test_event_tickets a set next_check_at=clock_timestamp()+interval '5 minutes'
      from candidates c where a.id=c.id returning a.id,a.session_id
  ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'sessionId',session_id)), '[]'::jsonb) from claimed
$$;

create function public.apply_test_event_checkout(p_ticket uuid,p_session text,p_status text,p_payment text,p_amount integer,p_currency text)
returns text language plpgsql security definer set search_path='' as $$
declare a private.test_event_tickets; e public.content_entries;
begin
  select * into e from public.content_entries where id=(select event_id from private.test_event_tickets where id=p_ticket) for update;
  select * into a from private.test_event_tickets where id=p_ticket for update;
  if a.id is null or a.dispatched_at is null or a.amount_minor is distinct from p_amount or a.currency is distinct from p_currency
    or p_status is null or p_status not in ('pending','expired','paid') or p_session is null or p_session !~ '^cs_test_[A-Za-z0-9_]{6,180}$'
    or (a.session_id is not null and a.session_id<>p_session)
    or (p_status='paid' and (p_payment is null or p_payment !~ '^pi_[A-Za-z0-9_]{6,180}$')) then
    raise exception 'Ticket payment facts mismatch' using errcode='22023';
  end if;
  if a.status in ('paid','refunded') then
    if p_status='paid' and a.payment_id<>p_payment then raise exception 'Ticket payment changed' using errcode='22023'; end if;
    return a.status;
  end if;
  if a.status='expired' then
    if p_status='paid' then raise exception 'Payment on an expired ticket requires review' using errcode='22023'; end if;
    return a.status;
  end if;
  if p_status='paid' then
    update private.test_event_tickets set status='paid',session_id=p_session,payment_id=p_payment,paid_at=clock_timestamp() where id=a.id;
    -- Even when content is subsequently withdrawn, the holder keeps a ledger and
    -- registration. Published status is still checked at check-in.
    insert into public.event_registrations(event_id,user_id) values(a.event_id,a.user_id)
      on conflict(event_id,user_id) do update set status='registered',revision=public.event_registrations.revision+1;
  else
    update private.test_event_tickets set status=p_status,session_id=p_session where id=a.id;
  end if;
  return p_status;
end $$;

create function private.test_event_reconciliation_access(p_ticket uuid,p_finance boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a private.test_event_tickets; m text; roles text[];
begin
  select * into a from private.test_event_tickets where id=p_ticket;
  select market into m from public.content_entries where id=a.event_id;
  roles:=case when p_finance then array['admin','compliance'] else array['admin','operations','compliance'] end;
  if a.id is null or m is null or p_finance is null or not private.has_role(m,roles) then
    raise exception 'Ticket access denied' using errcode='42501';
  end if;
  return jsonb_build_object('id',a.id,'eventId',a.event_id,'status',a.status,'amountMinor',a.amount_minor,
    'currency',a.currency,'sessionId',a.session_id,'paymentId',a.payment_id,'actor',private.app_user_id());
end $$;
create function public.test_event_reconciliation_access(p_ticket uuid,p_finance boolean)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.test_event_reconciliation_access(p_ticket,p_finance) $$;
revoke all on function private.test_event_reconciliation_access(uuid,boolean),public.test_event_reconciliation_access(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.test_event_reconciliation_access(uuid,boolean),public.test_event_reconciliation_access(uuid,boolean) to authenticated;

create function public.apply_test_event_refund(p_ticket uuid,p_refund text,p_payment text,p_amount integer,p_currency text,p_actor uuid)
returns void language plpgsql security definer set search_path='' as $$
declare a private.test_event_tickets; e public.content_entries;
begin
  select * into e from public.content_entries where id=(select event_id from private.test_event_tickets where id=p_ticket) for update;
  select * into a from private.test_event_tickets where id=p_ticket for update;
  if a.id is null or a.status not in ('paid','refunded') or a.payment_id is distinct from p_payment
    or a.amount_minor is distinct from p_amount or a.currency is distinct from p_currency
    or p_refund is null or p_refund !~ '^re_[A-Za-z0-9_]{6,180}$' or p_actor is null then
    raise exception 'Ticket refund facts mismatch' using errcode='22023';
  end if;
  if a.status='refunded' and a.refund_id=p_refund then return; end if;
  if a.status='refunded' then raise exception 'Ticket refund changed' using errcode='22023'; end if;
  update private.test_event_tickets set status='refunded',refund_id=p_refund,refunded_at=clock_timestamp() where id=a.id;
  update public.event_registrations set status='cancelled',revision=revision+1 where event_id=a.event_id and user_id=a.user_id and status='registered';
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(p_actor,'TEST_EVENT_REFUND_RECONCILED','test_event_tickets',a.id::text);
end $$;

revoke all on function public.prepare_test_event_ticket(uuid,uuid,text,text,integer),
  public.dispatch_test_event_checkout(uuid),public.claim_test_event_checkout_checks(integer),
  public.apply_test_event_checkout(uuid,text,text,text,integer,text),public.apply_test_event_refund(uuid,text,text,integer,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.prepare_test_event_ticket(uuid,uuid,text,text,integer),
  public.dispatch_test_event_checkout(uuid),public.claim_test_event_checkout_checks(integer),
  public.apply_test_event_checkout(uuid,text,text,text,integer,text),public.apply_test_event_refund(uuid,text,text,integer,text,uuid) to service_role;

create or replace function private.guard_event_admission()
returns trigger language plpgsql security definer set search_path='' as $$
declare e public.content_entries; cap integer; gated boolean;
begin
  if TG_OP='INSERT' then NEW.status:='registered'; NEW.checked_in_at:=null; NEW.checked_in_by:=null; NEW.revision:=0; end if;
  select * into e from public.content_entries where id=NEW.event_id for update;
  gated:=exists(select 1 from private.test_event_ticket_policies where event_id=e.id);
  if gated then
    if NEW.status='registered' and not exists(select 1 from private.test_event_tickets where event_id=e.id and user_id=NEW.user_id and status='paid') then
      raise exception 'Verified payment is required for admission' using errcode='42501';
    end if;
    if NEW.status='cancelled' and exists(select 1 from private.test_event_tickets where event_id=e.id and user_id=NEW.user_id and status='paid') then
      raise exception 'Use the paid ticket refund workflow' using errcode='42501';
    end if;
    return NEW;
  end if;
  if TG_OP='INSERT' or (OLD.status='cancelled' and NEW.status='registered') then
    if e.id is null or e.kind<>'event' or e.status<>'published' or e.starts_at is null or e.starts_at<=clock_timestamp()
      or e.publish_at>now() or e.unpublish_at<=now() then raise exception 'Registration is closed' using errcode='42501'; end if;
    select capacity into cap from private.event_admission_rules where event_id=e.id;
    if cap is not null and (select count(*) from public.event_registrations where event_id=e.id and status='registered')>=cap then
      raise exception 'This event is full' using errcode='23514';
    end if;
  end if;
  return NEW;
end $$;

create function private.guard_test_ticket_capacity() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from private.test_event_ticket_policies where event_id=NEW.event_id)
    and NEW.capacity<(select count(*) from private.test_event_tickets where event_id=NEW.event_id and status in ('pending','paid')) then
    raise exception 'Capacity is below reserved tickets' using errcode='22023';
  end if;
  return NEW;
end $$;
create trigger test_event_capacity_guard before update of capacity on private.event_admission_rules
  for each row execute function private.guard_test_ticket_capacity();
revoke all on function private.guard_test_ticket_capacity() from public,anon,authenticated,service_role;

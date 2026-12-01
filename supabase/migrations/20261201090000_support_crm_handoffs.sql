create table private.support_crm_handoffs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null unique references public.support_tickets(id) on delete cascade,
  market text not null references public.markets(code),
  status text not null default 'pending' check(status in ('pending','processing','retry','acknowledged','failed')),
  attempts integer not null default 0 check(attempts between 0 and 5),
  due_at timestamptz not null default now(),
  lease uuid,
  lease_until timestamptz,
  provider_reference text check(provider_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
  check ((status='processing' and lease is not null and lease_until is not null)
    or (status<>'processing' and lease is null and lease_until is null)),
  check ((status='acknowledged')=(provider_reference is not null)),
  unique(market,provider_reference)
);
create index support_crm_handoffs_queue on private.support_crm_handoffs(market,due_at,id)
  where status in ('pending','retry','processing');
alter table private.support_crm_handoffs enable row level security;
revoke all on private.support_crm_handoffs from public,anon,authenticated,service_role;

create function private.queue_support_crm_handoff(p_ticket uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare ticket public.support_tickets; handoff uuid;
begin
  if current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then
    raise exception 'Sample CRM unavailable' using errcode='42501';
  end if;
  select * into ticket from public.support_tickets where id=p_ticket
    and private.has_role(market,array['admin','operations']) for update;
  if not found then
    raise exception 'Support handoff denied' using errcode='42501';
  end if;
  select id into handoff from private.support_crm_handoffs where ticket_id=ticket.id;
  if found then return handoff; end if;
  if ticket.status<>'open' then raise exception 'Support request is closed' using errcode='22023'; end if;
  insert into private.support_crm_handoffs(ticket_id,market) values(ticket.id,ticket.market) returning id into handoff;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(private.app_user_id(),'SUPPORT_CRM_HANDOFF_QUEUED','support_tickets',ticket.id::text);
  return handoff;
end $$;

create function private.staff_support_crm_handoffs(p_tickets uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(t.id,jsonb_build_object(
    'status',coalesce(h.status,'available'),'attempts',coalesce(h.attempts,0),'reference',h.provider_reference
  )),'{}'::jsonb) from public.support_tickets t
  left join private.support_crm_handoffs h on h.ticket_id=t.id
  where current_setting('riway.sample_messaging_enabled',true)='on'
    and cardinality(p_tickets) between 1 and 30 and t.id=any(p_tickets)
    and (h.id is not null or t.status='open')
    and private.has_role(t.market,array['admin','operations']);
$$;

-- The connector gets only routing metadata and an opaque case identifier.
-- Every attempt carries the same event ID for receiver-side idempotency.
create function private.claim_support_crm_handoffs(p_market text,p_limit integer)
returns table(id uuid,ticket_id uuid,market text,lease uuid,attempts integer)
language plpgsql security definer set search_path='' as $$
begin
  if current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then return; end if;
  if p_market is null or p_limit is null or p_limit not between 1 and 30 then
    raise exception 'Invalid CRM claim' using errcode='22023';
  end if;
  update private.support_crm_handoffs h set status='failed',lease=null,lease_until=null
    where h.market=p_market and h.status='processing' and h.lease_until<=now() and h.attempts=5;
  return query with next_handoffs as (
    select h.id from private.support_crm_handoffs h where h.market=p_market and h.attempts<5
      and ((h.status in ('pending','retry') and h.due_at<=now())
        or (h.status='processing' and h.lease_until<=now()))
    order by h.due_at,h.id limit p_limit for update skip locked
  ) update private.support_crm_handoffs h set status='processing',attempts=h.attempts+1,
    lease=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    from next_handoffs n where h.id=n.id returning h.id,h.ticket_id,h.market,h.lease,h.attempts;
end $$;

create function private.finish_support_crm_handoff(p_id uuid,p_lease uuid,p_outcome text,p_reference text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if current_setting('riway.sample_messaging_enabled',true) is distinct from 'on' then return false; end if;
  if p_outcome is null or p_outcome not in ('acknowledged','retry','failed')
    or ((p_outcome='acknowledged') is distinct from (p_reference is not null)) then
    raise exception 'Invalid CRM result' using errcode='22023';
  end if;
  update private.support_crm_handoffs set
    status=case when p_outcome='retry' and attempts=5 then 'failed' else p_outcome end,
    due_at=now()+interval '1 minute' * (2 ^ (attempts-1)),
    lease=null,lease_until=null,provider_reference=p_reference
  where id=p_id and lease=p_lease and status='processing' and lease_until>now();
  return found;
end $$;

create function public.queue_support_crm_handoff(p_ticket uuid)
returns uuid language sql security invoker set search_path='' as $$ select private.queue_support_crm_handoff(p_ticket) $$;
create function public.staff_support_crm_handoffs(p_tickets uuid[])
returns jsonb language sql stable security invoker set search_path='' as $$ select private.staff_support_crm_handoffs(p_tickets) $$;
create function public.claim_support_crm_handoffs(p_market text,p_limit integer)
returns table(id uuid,ticket_id uuid,market text,lease uuid,attempts integer)
language sql security invoker set search_path='' as $$ select * from private.claim_support_crm_handoffs(p_market,p_limit) $$;
create function public.finish_support_crm_handoff(p_id uuid,p_lease uuid,p_outcome text,p_reference text)
returns boolean language sql security invoker set search_path='' as $$ select private.finish_support_crm_handoff(p_id,p_lease,p_outcome,p_reference) $$;

revoke all on function private.queue_support_crm_handoff(uuid),public.queue_support_crm_handoff(uuid),
  private.staff_support_crm_handoffs(uuid[]),public.staff_support_crm_handoffs(uuid[]),
  private.claim_support_crm_handoffs(text,integer),public.claim_support_crm_handoffs(text,integer),
  private.finish_support_crm_handoff(uuid,uuid,text,text),public.finish_support_crm_handoff(uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.queue_support_crm_handoff(uuid),public.queue_support_crm_handoff(uuid),
  private.staff_support_crm_handoffs(uuid[]),public.staff_support_crm_handoffs(uuid[]) to authenticated;
grant execute on function private.claim_support_crm_handoffs(text,integer),public.claim_support_crm_handoffs(text,integer),
  private.finish_support_crm_handoff(uuid,uuid,text,text),public.finish_support_crm_handoff(uuid,uuid,text,text) to service_role;

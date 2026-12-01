alter table private.notification_jobs add column email_delivery_mode text
  check(email_delivery_mode in ('test','live'));

-- Outcomes can arrive before the sending worker persists the provider ID.
-- Store only the provider reference and outcome, never the webhook payload.
create table private.resend_delivery_outcomes (
  mode text not null check(mode in ('test','live')),
  message_id text not null,
  callback_id text not null check(callback_id ~ '^[A-Za-z0-9_-]{1,160}$'),
  outcome text not null check(outcome in ('delayed','delivered','bounced','hard_bounce','complained','suppressed','failed')),
  priority integer generated always as (
    case outcome when 'complained' then 4 when 'hard_bounce' then 3
    when 'suppressed' then 3 when 'delayed' then 1 else 2 end
  ) stored,
  occurred_at timestamptz not null,
  primary key(mode,message_id)
);
alter table private.resend_delivery_outcomes enable row level security;
revoke all on private.resend_delivery_outcomes from public,anon,authenticated,service_role;
create index notification_delivery_recipient on private.notification_jobs(email_delivery_mode,lower(recipient))
  where status='sent' and provider_message_id is not null;
create index notification_delivery_market on private.notification_jobs((context->>'market'),created_at)
  where status='sent' and email_delivery_mode is not null;

create function private.record_resend_delivery(p_mode text,p_message uuid,p_callback text,p_outcome text,p_at timestamptz)
returns void language sql security definer set search_path='' as $$
  insert into private.resend_delivery_outcomes as d(mode,message_id,callback_id,outcome,occurred_at)
  values(p_mode,p_message::text,p_callback,p_outcome,p_at)
  on conflict(mode,message_id) do update set
    callback_id=excluded.callback_id,outcome=excluded.outcome,occurred_at=excluded.occurred_at
  where excluded.callback_id<>d.callback_id
    and (excluded.priority,excluded.occurred_at,excluded.callback_id)>(d.priority,d.occurred_at,d.callback_id);
$$;

create function private.prepare_notification_delivery(p_job uuid,p_lease uuid,p_mode text)
returns text language plpgsql security definer set search_path='' as $$
declare j private.notification_jobs;
begin
  if p_mode is null or p_mode not in ('test','live') then raise exception 'Invalid email mode'; end if;
  update private.notification_jobs set email_delivery_mode=p_mode
    where id=p_job and lease=p_lease and status='processing' and lease_until>now() and recipient is not null
      and (email_delivery_mode is null or email_delivery_mode=p_mode)
    returning * into j;
  if not found then return 'unavailable'; end if;
  if j.kind in ('reorder_reminder','replenishment_reminder') and exists(
    select 1 from private.notification_jobs previous
    join private.resend_delivery_outcomes d on d.mode=previous.email_delivery_mode
      and d.message_id=previous.provider_message_id and d.priority>=3
    where previous.status='sent' and previous.provider_message_id is not null
      and previous.email_delivery_mode=p_mode and lower(previous.recipient)=lower(j.recipient)
  ) then return 'suppressed'; end if;
  return 'ready';
end $$;

create function private.staff_resend_delivery(p_market text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or not private.has_role(p_market,array['admin','operations']) then
    raise exception 'Market operations access required' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(counts) order by counts.mode,counts.outcome) from (
      select j.email_delivery_mode as mode,coalesce(d.outcome,'accepted') as outcome,count(*) as total
      from private.notification_jobs j left join private.resend_delivery_outcomes d
        on d.mode=j.email_delivery_mode and d.message_id=j.provider_message_id
      where j.context->>'market'=p_market and j.status='sent'
        and j.email_delivery_mode is not null and j.created_at>=now()-interval '7 days'
      group by j.email_delivery_mode,coalesce(d.outcome,'accepted')
    ) counts
  ),'[]'::jsonb);
end $$;

create function public.record_resend_delivery(p_mode text,p_message uuid,p_callback text,p_outcome text,p_at timestamptz)
returns void language sql security invoker set search_path='' as $$
  select private.record_resend_delivery(p_mode,p_message,p_callback,p_outcome,p_at)
$$;
create function public.prepare_notification_delivery(p_job uuid,p_lease uuid,p_mode text)
returns text language sql security invoker set search_path='' as $$
  select private.prepare_notification_delivery(p_job,p_lease,p_mode)
$$;
create function public.staff_resend_delivery(p_market text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.staff_resend_delivery(p_market)
$$;
revoke all on function
  private.record_resend_delivery(text,uuid,text,text,timestamptz),public.record_resend_delivery(text,uuid,text,text,timestamptz),
  private.prepare_notification_delivery(uuid,uuid,text),public.prepare_notification_delivery(uuid,uuid,text),
  private.staff_resend_delivery(text),public.staff_resend_delivery(text)
  from public,anon,authenticated,service_role;
grant execute on function
  private.record_resend_delivery(text,uuid,text,text,timestamptz),public.record_resend_delivery(text,uuid,text,text,timestamptz),
  private.prepare_notification_delivery(uuid,uuid,text),public.prepare_notification_delivery(uuid,uuid,text) to service_role;
grant execute on function private.staff_resend_delivery(text),public.staff_resend_delivery(text) to authenticated;

create table private.magazine_redirect_totals (
  link_id uuid not null references private.magazine_links(id),
  day date not null,
  visits bigint not null default 1 check(visits>0),
  primary key(link_id,day)
);
alter table private.magazine_redirect_totals enable row level security;
revoke all on private.magazine_redirect_totals from public,anon,authenticated,service_role;

create function private.resolve_and_count_magazine_link(p_market text,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare link uuid; target jsonb;
begin
  select id into link from private.magazine_links
    where market=p_market and code=p_code and withdrawn_at is null for share;
  if not found then return null; end if;
  target:=private.resolve_magazine_link(p_market,p_code);
  if target is not null then
    insert into private.magazine_redirect_totals as t(link_id,day)
      values(link,(clock_timestamp() at time zone 'UTC')::date)
    on conflict(link_id,day) do update set visits=t.visits+1;
  end if;
  return target;
end $$;
create function public.resolve_and_count_magazine_link(p_market text,p_code text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.resolve_and_count_magazine_link(p_market,p_code)
$$;
revoke all on function private.resolve_and_count_magazine_link(text,text),public.resolve_and_count_magazine_link(text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.resolve_and_count_magazine_link(text,text),public.resolve_and_count_magazine_link(text,text)
  to service_role;

create or replace function private.staff_magazine_links(p_market text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or p_page is null or p_page not between 0 and 10000
    or not private.has_role(p_market,array['admin','compliance']) then return null; end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t."approvedAt" desc,t.id) from (
    select l.id,l.code,l.destination,p.slug as "productSlug",l.approval_reference as "approvalReference",
      l.approved_at as "approvedAt",l.withdrawn_at is not null as withdrawn,
      coalesce((select sum(a.visits) from private.magazine_redirect_totals a
        where a.link_id=l.id and a.day>=(now() at time zone 'UTC')::date-29),0) as "redirects30Days"
    from private.magazine_links l left join public.products p on p.id=l.product_id
    where l.market=p_market order by l.approved_at desc,l.id limit 25 offset p_page*25
  ) t),'[]'::jsonb);
end $$;

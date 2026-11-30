-- Staff can record references already verified in RIWAY's authoritative
-- system. Amounts below are settled refund facts, not calculated volume or
-- commissions. A partially adjusted order cannot send a blind full reversal.
create table private.compensation_refund_evidence (
  refund_id uuid primary key references private.order_refunds(id),
  order_id uuid not null references public.orders(id),
  market text not null references public.markets(code),
  disposition text not null check(disposition in ('adjusted','no_change','final_reconciled')),
  verified_minor bigint not null check(verified_minor>0),
  acknowledgement text not null check(length(acknowledgement) between 5 and 160),
  recorded_by uuid not null references public.app_users(id),
  recorded_at timestamptz not null default clock_timestamp()
);
create index compensation_refund_evidence_order on private.compensation_refund_evidence(order_id,disposition);
alter table private.compensation_refund_evidence enable row level security;
revoke all on private.compensation_refund_evidence from public,anon,authenticated,service_role;

alter function private.compensation_hold_reason(private.compensation_volume_events)
  rename to compensation_hold_reason_before_refund_evidence;
create function private.compensation_hold_reason(e private.compensation_volume_events)
returns text language plpgsql stable security definer set search_path='' as $$
declare prior text;
begin
  prior:=private.compensation_hold_reason_before_refund_evidence(e);
  if prior is null and e.event_type='order_reversed' and e.status<>'acknowledged' and exists(
    select 1 from private.compensation_refund_evidence facts
    where facts.order_id=e.order_id and facts.disposition='adjusted'
  ) then
    return 'prior_refund_adjustment';
  end if;
  return prior;
end $$;

create function private.staff_compensation_refunds(p_market text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if p_market is null or not private.has_role(p_market,array['admin','operations','compliance']) then
    raise exception 'Compensation refund review denied' using errcode='42501';
  end if;
  if p_page is null or p_page not between 0 and 100000 then
    raise exception 'Invalid refund evidence page' using errcode='22023';
  end if;
  with scoped as (
    select r.id,r.order_id,r.amount_minor,r.currency,r.livemode,r.updated_at,o.refunded_minor,
      case when saved.disposition is not null then saved.disposition
        when original.status is distinct from 'acknowledged' then 'awaiting_original'
        when o.refunded_minor<o.total_minor and reversal.id is null then 'pending'
        when reversal.status='acknowledged' then 'covered_by_reversal'
        when exists(select 1 from private.compensation_refund_evidence a
          where a.order_id=o.id and a.disposition='adjusted') then
          case when r.id=(select last.id from private.order_refunds last
            where last.order_id=o.id and last.phase='succeeded' order by last.updated_at desc,last.id desc limit 1)
            and reversal.status in ('pending','failed') then 'final_review'
            else 'covered_by_final_review' end
        else 'awaiting_reversal' end as status,
      saved.acknowledgement
    from private.order_refunds r join public.orders o on o.id=r.order_id
    left join private.compensation_refund_evidence saved on saved.refund_id=r.id
    left join private.compensation_volume_events original on original.order_id=o.id and original.event_type='order_paid'
    left join private.compensation_volume_events reversal on reversal.order_id=o.id and reversal.event_type='order_reversed'
    where o.market=p_market and o.sponsor_id is not null and r.phase='succeeded' and r.provider_refund_id is not null
  ), limited as (
    select * from scoped order by updated_at desc,id desc limit 25 offset p_page*25
  )
  select jsonb_build_object('market',p_market,'page',p_page,'total',(select count(*) from scoped),
    'canRecord',private.has_role(p_market,array['admin','compliance']),
    'refunds',coalesce((select jsonb_agg(jsonb_build_object('id',id,'orderId',order_id,
      'amountMinor',amount_minor,'currency',currency,'livemode',livemode,'settledAt',updated_at,
      'cumulativeMinor',refunded_minor,'status',status,'acknowledgement',acknowledgement
    ) order by updated_at desc,id desc) from limited),'[]'::jsonb)) into result;
  return result;
end $$;

create function private.record_compensation_refund_evidence(
  p_refund uuid,p_disposition text,p_amount_minor bigint,p_acknowledgement text
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  r private.order_refunds;
  o public.orders;
  original private.compensation_volume_events;
  reversal private.compensation_volume_events;
  recorded private.compensation_refund_evidence;
  reference text:=btrim(p_acknowledgement);
  actor uuid:=private.app_user_id();
begin
  select * into r from private.order_refunds where id=p_refund;
  select * into o from public.orders where id=r.order_id for update;
  if not found or actor is null or not private.has_role(o.market,array['admin','compliance']) then
    raise exception 'Compensation refund review denied' using errcode='42501';
  end if;
  select * into r from private.order_refunds where id=p_refund for share;
  if r.phase<>'succeeded' or r.provider_refund_id is null or o.sponsor_id is null
    or p_disposition is null or p_disposition not in ('adjusted','no_change','final_reconciled')
    or p_amount_minor is null or p_amount_minor<=0
    or reference is null or length(reference) not between 5 and 160 or reference ~ '[[:cntrl:]]' then
    raise exception 'Settled refund and verified RIWAY reference required' using errcode='22023';
  end if;
  select * into recorded from private.compensation_refund_evidence where refund_id=r.id;
  if found then
    if (recorded.disposition,recorded.verified_minor,recorded.acknowledgement)
      is distinct from (p_disposition,p_amount_minor,reference) then
      raise exception 'Prior evidence is immutable' using errcode='40001';
    end if;
    return true;
  end if;
  select * into original from private.compensation_volume_events
    where order_id=o.id and event_type='order_paid' for update;
  if original.status is distinct from 'acknowledged' then
    raise exception 'Original RIWAY volume acknowledgement required' using errcode='22023';
  end if;

  if p_disposition='final_reconciled' then
    select * into reversal from private.compensation_volume_events
      where order_id=o.id and event_type='order_reversed' for update;
    if o.refunded_minor<>o.total_minor or p_amount_minor<>o.refunded_minor
      or r.id is distinct from (select id from private.order_refunds where order_id=o.id and phase='succeeded'
        order by updated_at desc,id desc limit 1)
      or reversal.status is null or reversal.status not in ('pending','failed')
      or private.compensation_hold_reason(reversal) is distinct from 'prior_refund_adjustment' then
      raise exception 'Only a held final reversal with exact cumulative amount can use this evidence' using errcode='22023';
    end if;
    update private.compensation_volume_events set status='acknowledged',acknowledged_at=clock_timestamp(),
      ack_reference=reference,last_error_code=null,lease=null,lease_until=null where id=reversal.id;
  elsif o.refunded_minor>=o.total_minor or r.amount_minor<>p_amount_minor or exists(
    select 1 from private.compensation_volume_events where order_id=o.id and event_type='order_reversed'
  ) then
    raise exception 'Only exact verified partial amounts can use this evidence' using errcode='22023';
  end if;

  insert into private.compensation_refund_evidence(refund_id,order_id,market,disposition,
    verified_minor,acknowledgement,recorded_by)
  values(r.id,o.id,o.market,p_disposition,p_amount_minor,reference,actor);
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'RIWAY_REFUND_EVIDENCE:'||p_disposition,'order_refunds',r.id::text);
  return true;
end $$;

create function public.staff_compensation_refunds(p_market text,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.staff_compensation_refunds(p_market,p_page)
$$;
create function public.record_compensation_refund_evidence(p_refund uuid,p_disposition text,p_amount_minor bigint,p_acknowledgement text)
returns boolean language sql security invoker set search_path='' as $$
  select private.record_compensation_refund_evidence(p_refund,p_disposition,p_amount_minor,p_acknowledgement)
$$;
revoke all on function
  private.compensation_hold_reason_before_refund_evidence(private.compensation_volume_events),
  private.compensation_hold_reason(private.compensation_volume_events),
  private.staff_compensation_refunds(text,integer),public.staff_compensation_refunds(text,integer),
  private.record_compensation_refund_evidence(uuid,text,bigint,text),
  public.record_compensation_refund_evidence(uuid,text,bigint,text)
  from public,anon,authenticated,service_role;
grant execute on function
  private.staff_compensation_refunds(text,integer),public.staff_compensation_refunds(text,integer),
  private.record_compensation_refund_evidence(uuid,text,bigint,text),
  public.record_compensation_refund_evidence(uuid,text,bigint,text)
  to authenticated;

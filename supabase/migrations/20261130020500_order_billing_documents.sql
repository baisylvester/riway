-- Publish an externally issued billing PDF for an exactly reconciled order or
-- refund. This does not calculate tax, issue numbers, or perform a refund.
create table private.order_billing_documents (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  market text not null references public.markets(code),
  kind text not null check(kind in ('receipt','invoice','credit_note')),
  refund_id uuid references private.order_refunds(id),
  original_document_id uuid references private.order_billing_documents(id),
  issuer text not null check(length(issuer) between 2 and 120),
  document_number text not null check(length(document_number) between 1 and 80),
  issued_on date not null,
  currency text not null check(currency in ('PHP','SGD','MYR')),
  total_minor bigint not null check(total_minor>0),
  tax_minor bigint not null check(tax_minor between 0 and total_minor),
  livemode boolean not null,
  approval_reference text not null check(length(approval_reference) between 5 and 160),
  pdf bytea not null check(octet_length(pdf) between 15 and 524288),
  published_at timestamptz not null default clock_timestamp(),
  published_by uuid not null references public.app_users(id),
  withdrawn_at timestamptz,
  withdrawn_by uuid references public.app_users(id),
  withdrawal_reference text check(length(withdrawal_reference) between 5 and 160),
  check ((kind='credit_note')=(refund_id is not null) and (kind='credit_note')=(original_document_id is not null)),
  check ((withdrawn_at is null)=(withdrawn_by is null) and (withdrawn_at is null)=(withdrawal_reference is null))
);
create unique index billing_document_issuer_number
  on private.order_billing_documents(market,livemode,lower(issuer),kind,lower(document_number));
create unique index billing_published_sale_document
  on private.order_billing_documents(order_id,kind) where refund_id is null and withdrawn_at is null;
create unique index billing_published_credit_note
  on private.order_billing_documents(refund_id) where refund_id is not null and withdrawn_at is null;
create index billing_documents_order on private.order_billing_documents(order_id,published_at desc,id);
create index billing_documents_parent on private.order_billing_documents(original_document_id)
  where original_document_id is not null;
alter table private.order_billing_documents enable row level security;
revoke all on private.order_billing_documents from public,anon,authenticated,service_role;

create function private.protect_billing_document()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.withdrawn_at is not null or new.withdrawn_at is null
     or (to_jsonb(new)-array['withdrawn_at','withdrawn_by','withdrawal_reference'])
       is distinct from (to_jsonb(old)-array['withdrawn_at','withdrawn_by','withdrawal_reference']) then
    raise exception 'Published billing documents are immutable' using errcode='22023';
  end if;
  return new;
end $$;
create trigger billing_document_immutable before update on private.order_billing_documents
  for each row execute function private.protect_billing_document();

create function private.billing_order_payment(p_order uuid)
returns table(gateway text, livemode boolean, provider_payment_id text, sub_account_id text)
language sql stable security invoker set search_path='' as $$
  select 'stripe',s.livemode,s.payment_intent,null::text
  from private.stripe_checkouts s join public.orders o on o.id=s.order_id
  where o.id=p_order and o.payment_status in ('paid','refunded') and s.phase='paid'
    and s.payment_intent is not null and s.amount_minor=o.total_minor and upper(s.currency)=o.currency
  union all
  select 'xendit',x.livemode,x.provider_payment_id,x.sub_account_id
  from private.xendit_payments x join public.orders o on o.id=x.order_id
  where o.id=p_order and o.payment_status in ('paid','refunded') and x.phase='paid'
    and x.provider_payment_id is not null and x.amount_minor=o.total_minor and x.currency=o.currency
    and x.market=o.market
$$;

create function private.record_order_billing_document(
  p_order uuid, p_kind text, p_refund uuid, p_original uuid, p_issuer text, p_number text,
  p_issued_on date, p_total bigint, p_tax bigint, p_live boolean, p_approval text, p_pdf text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  d private.order_billing_documents;
  payment record;
  expected bigint;
  pdf_bytes bytea;
  actor uuid:=private.app_user_id();
  issuer_name text:=btrim(p_issuer);
  doc_number text:=btrim(p_number);
  approval text:=btrim(p_approval);
begin
  select * into o from public.orders where id=p_order for update;
  if not found or actor is null or not private.has_role(o.market,array['admin','compliance']) then
    raise exception 'Market billing access required' using errcode='42501';
  end if;
  if p_pdf is null or length(p_pdf) not between 20 and 710000 or p_pdf ~ '[^A-Za-z0-9+/=[:space:]]' then
    raise exception 'Invalid billing PDF encoding' using errcode='22023';
  end if;
  pdf_bytes:=decode(p_pdf,'base64');
  if p_kind is null or p_kind not in ('invoice','receipt','credit_note')
    or (p_kind='credit_note')<>(p_refund is not null) or (p_kind='credit_note')<>(p_original is not null)
    or issuer_name is null or length(issuer_name) not between 2 and 120 or issuer_name ~ '[[:cntrl:]]'
    or doc_number is null or length(doc_number) not between 1 and 80 or doc_number ~ '[[:cntrl:]]'
    or approval is null or length(approval) not between 5 and 160 or approval ~ '[[:cntrl:]]'
    or p_issued_on is null or not isfinite(p_issued_on)
    or p_issued_on<(o.created_at at time zone 'UTC')::date-1 or p_issued_on>(clock_timestamp() at time zone 'UTC')::date+1
    or p_live is null or p_total is null or p_total<=0 or p_tax is null or p_tax not between 0 and p_total
    or octet_length(pdf_bytes) not between 15 and 524288
    or substring(pdf_bytes from 1 for 5)<>convert_to('%PDF-','UTF8')
    or position(convert_to('%%EOF','UTF8') in substring(pdf_bytes from greatest(1,octet_length(pdf_bytes)-1023)))=0 then
    raise exception 'Invalid approved billing document' using errcode='22023';
  end if;
  select * into d from private.order_billing_documents
   where market=o.market and livemode=p_live and lower(issuer)=lower(issuer_name) and kind=p_kind and lower(document_number)=lower(doc_number);
  if found then
    if d.order_id=o.id and d.issuer=issuer_name and d.document_number=doc_number
      and d.issued_on=p_issued_on and d.total_minor=p_total and d.tax_minor=p_tax
      and d.approval_reference=approval and d.pdf=pdf_bytes
      and d.refund_id is not distinct from p_refund and d.original_document_id is not distinct from p_original
      and d.withdrawn_at is null then return d.id; end if;
    raise exception 'That issuer number is already recorded' using errcode='23505';
  end if;

  begin
    select * into strict payment from private.billing_order_payment(o.id);
  exception when no_data_found or too_many_rows then
    raise exception 'Reconcile the exact original payment before publishing' using errcode='22023';
  end;
  if payment.livemode is distinct from p_live then
    raise exception 'Document and original payment modes differ' using errcode='22023';
  end if;
  if p_kind='credit_note' then
    if not exists (select 1 from private.order_billing_documents
      where id=p_original and order_id=o.id and kind in ('invoice','receipt')
        and livemode=p_live and withdrawn_at is null and lower(issuer)=lower(issuer_name)
        and issued_on<=p_issued_on) then
      raise exception 'An active original invoice or receipt from this issuer is required' using errcode='22023';
    end if;
    select r.amount_minor into expected from private.order_refunds r
    where r.id=p_refund and r.order_id=o.id and r.phase='succeeded' and r.provider_refund_id is not null
      and r.currency=o.currency and r.gateway=payment.gateway and r.livemode=payment.livemode
      and r.provider_payment_id=payment.provider_payment_id and r.sub_account_id is not distinct from payment.sub_account_id;
  else
    expected:=o.total_minor;
  end if;
  if p_total is distinct from expected then
    raise exception 'Document amount does not match the verified order or settled refund' using errcode='22023';
  end if;

  insert into private.order_billing_documents(order_id,market,kind,refund_id,original_document_id,issuer,document_number,
    issued_on,currency,total_minor,tax_minor,livemode,approval_reference,pdf,published_by)
  values(o.id,o.market,p_kind,p_refund,p_original,issuer_name,doc_number,p_issued_on,o.currency,p_total,p_tax,p_live,approval,pdf_bytes,actor)
  returning * into d;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
  values(actor,'BILLING_DOCUMENT_PUBLISHED','order_billing_documents',d.id::text);
  return d.id;
end $$;

create function private.withdraw_order_billing_document(p_id uuid,p_reference text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  d private.order_billing_documents;
  actor uuid:=private.app_user_id();
  approval text:=btrim(p_reference);
begin
  select * into d from private.order_billing_documents where id=p_id;
  if not found or actor is null or not private.has_role(d.market,array['admin','compliance']) then
    raise exception 'Market billing access required' using errcode='42501';
  end if;
  if approval is null or length(approval) not between 5 and 160 or approval ~ '[[:cntrl:]]' then
    raise exception 'Withdrawal approval reference required' using errcode='22023';
  end if;
  perform 1 from public.orders where id=d.order_id for update;
  select * into d from private.order_billing_documents where id=p_id;
  if d.withdrawn_at is not null then
    if d.withdrawal_reference=approval then return true; end if;
    raise exception 'The publication was already withdrawn' using errcode='40001';
  end if;
  with affected as (
    update private.order_billing_documents
     set withdrawn_at=clock_timestamp(),withdrawn_by=actor,withdrawal_reference=approval
     where (id=p_id or original_document_id=p_id) and withdrawn_at is null
     returning id
  )
  insert into public.audit_logs(actor_id,action,entity,entity_id)
  select actor,'BILLING_DOCUMENT_PUBLICATION_WITHDRAWN','order_billing_documents',id::text from affected;
  return true;
end $$;

create function private.order_billing_documents(p_order uuid,p_staff boolean,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  o public.orders;
  actor uuid:=private.app_user_id();
  result jsonb;
  paid_count integer;
  live boolean;
begin
  select * into o from public.orders where id=p_order;
  if not found or actor is null or p_staff is null or not (
    case when p_staff then private.has_role(o.market,array['admin','compliance']) else o.user_id=actor end
  ) then raise exception 'Order billing access required' using errcode='42501'; end if;
  if p_page is null or p_page not between 0 and 100000 then
    raise exception 'Invalid billing document page' using errcode='22023';
  end if;
  with visible as (
    select d.id,d.kind,d.document_number,d.issuer,d.issued_on,d.currency,d.total_minor,d.tax_minor,
      d.livemode,d.published_at,d.withdrawn_at,d.original_document_id
    from private.order_billing_documents d where d.order_id=o.id and (p_staff or d.withdrawn_at is null)
  ), page as (
    select * from visible order by published_at desc,id desc limit 25 offset p_page*25
  )
  select jsonb_build_object('total',(select count(*) from visible),'page',p_page,
    'documents',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'kind',kind,'number',document_number,'issuer',issuer,'issuedOn',issued_on,
      'currency',currency,'totalMinor',total_minor,'taxMinor',tax_minor,
      'livemode',livemode,'withdrawn',withdrawn_at is not null,'originalDocumentId',original_document_id
    ) order by published_at desc,id desc) from page),'[]'::jsonb))
  into result;
  if not p_staff then return result; end if;
  select count(*)::integer,bool_or(livemode) into paid_count,live from private.billing_order_payment(o.id);
  return result||jsonb_build_object(
    'market',o.market,'currency',o.currency,'totalMinor',o.total_minor,
    'paymentLivemode',case when paid_count=1 then live else null end,
    'originals',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,
      'kind',d.kind,'number',d.document_number,'issuer',d.issuer) order by d.kind,d.id)
      from private.order_billing_documents d where d.order_id=o.id and d.kind in ('invoice','receipt')
        and d.withdrawn_at is null),'[]'::jsonb),
    'refunds',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'amountMinor',r.amount_minor) order by r.created_at,r.id)
      from private.order_refunds r where r.order_id=o.id and r.phase='succeeded'
        and not exists (select 1 from private.order_billing_documents d where d.refund_id=r.id and d.withdrawn_at is null)),'[]'::jsonb)
  );
end $$;

create function private.download_order_billing_document(p_id uuid,p_staff boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  d private.order_billing_documents;
  o public.orders;
  actor uuid:=private.app_user_id();
begin
  select * into d from private.order_billing_documents where id=p_id for share;
  select * into o from public.orders where id=d.order_id;
  if not found or actor is null or p_staff is null or not (
    case when p_staff then private.has_role(o.market,array['admin','compliance'])
    else o.user_id=actor and d.withdrawn_at is null end
  ) then raise exception 'Billing document unavailable' using errcode='42501'; end if;
  perform private.check_rate('billing_document_download',60,3600);
  insert into public.audit_logs(actor_id,action,entity,entity_id)
  values(actor,'BILLING_DOCUMENT_DOWNLOADED','order_billing_documents',d.id::text);
  return jsonb_build_object('id',d.id,'kind',d.kind,'pdf',encode(d.pdf,'base64'),
    'sha256',encode(sha256(d.pdf),'hex'));
end $$;

create function public.record_order_billing_document(
  p_order uuid,p_kind text,p_refund uuid,p_original uuid,p_issuer text,p_number text,
  p_issued_on date,p_total bigint,p_tax bigint,p_live boolean,p_approval text,p_pdf text
) returns uuid language sql security invoker set search_path='' as $$
  select private.record_order_billing_document(p_order,p_kind,p_refund,p_original,p_issuer,p_number,
    p_issued_on,p_total,p_tax,p_live,p_approval,p_pdf)
$$;
create function public.withdraw_order_billing_document(p_id uuid,p_reference text)
returns boolean language sql security invoker set search_path='' as $$
  select private.withdraw_order_billing_document(p_id,p_reference)
$$;
create function public.order_billing_documents(p_order uuid,p_staff boolean default false,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.order_billing_documents(p_order,p_staff,p_page)
$$;
create function public.download_order_billing_document(p_id uuid,p_staff boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select private.download_order_billing_document(p_id,p_staff)
$$;

alter function private.export_my_data() rename to export_my_data_before_billing_documents;
create function private.export_my_data()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  document jsonb:=private.export_my_data_before_billing_documents();
  actor uuid:=private.app_user_id();
  documents jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'orderId',d.order_id,'kind',d.kind,'number',d.document_number,
    'issuer',d.issuer,'issuedOn',d.issued_on,'currency',d.currency,'totalMinor',d.total_minor,
    'taxMinor',d.tax_minor,'livemode',d.livemode,'originalDocumentId',d.original_document_id
  ) order by d.published_at,d.id),'[]'::jsonb) into documents
  from private.order_billing_documents d join public.orders o on o.id=d.order_id
  where o.user_id=actor and d.withdrawn_at is null;
  return document||jsonb_build_object('billingDocuments',documents);
end $$;
create or replace function public.export_my_data()
returns jsonb language sql security invoker set search_path='' as $$
  select private.export_my_data()
$$;

revoke all on function
  private.protect_billing_document(), private.billing_order_payment(uuid),
  private.record_order_billing_document(uuid,text,uuid,uuid,text,text,date,bigint,bigint,boolean,text,text),
  public.record_order_billing_document(uuid,text,uuid,uuid,text,text,date,bigint,bigint,boolean,text,text),
  private.withdraw_order_billing_document(uuid,text),public.withdraw_order_billing_document(uuid,text),
  private.order_billing_documents(uuid,boolean,integer),public.order_billing_documents(uuid,boolean,integer),
  private.download_order_billing_document(uuid,boolean),public.download_order_billing_document(uuid,boolean)
  from public,anon,authenticated,service_role;
revoke all on function private.export_my_data_before_billing_documents(),
  private.export_my_data(),public.export_my_data() from public,anon,authenticated,service_role;
grant execute on function
  private.record_order_billing_document(uuid,text,uuid,uuid,text,text,date,bigint,bigint,boolean,text,text),
  public.record_order_billing_document(uuid,text,uuid,uuid,text,text,date,bigint,bigint,boolean,text,text),
  private.withdraw_order_billing_document(uuid,text),public.withdraw_order_billing_document(uuid,text),
  private.order_billing_documents(uuid,boolean,integer),public.order_billing_documents(uuid,boolean,integer),
  private.download_order_billing_document(uuid,boolean),public.download_order_billing_document(uuid,boolean)
  to authenticated;
grant execute on function private.export_my_data(),public.export_my_data() to authenticated;

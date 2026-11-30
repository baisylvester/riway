-- An approved credit note carries the tax figures from the issued document.
-- Check its tax and net amounts against the original and prior publications.
create function private.check_billing_credit_totals() returns trigger
language plpgsql set search_path='' as $$
declare
  original_tax bigint;
  original_net bigint;
  credited_tax numeric;
  credited_net numeric;
begin
  -- Publication and withdrawal both hold this order lock. Credits against
  -- the same sale can name its receipt or its invoice and share one limit.
  perform 1 from public.orders where id=new.order_id for update;
  select d.tax_minor,d.total_minor-d.tax_minor into original_tax,original_net
  from private.order_billing_documents d
  where d.id=new.original_document_id and d.order_id=new.order_id
    and d.kind in ('receipt','invoice') and d.withdrawn_at is null
    and d.livemode=new.livemode and lower(d.issuer)=lower(new.issuer);
  if not found then
    raise exception 'Credit note requires an active original document' using errcode='BIL01';
  end if;
  select coalesce(sum(d.tax_minor),0),coalesce(sum(d.total_minor-d.tax_minor),0)
    into credited_tax,credited_net
  from private.order_billing_documents d
  where d.order_id=new.order_id and d.kind='credit_note' and d.livemode=new.livemode
    and d.withdrawn_at is null and lower(d.issuer)=lower(new.issuer);
  if credited_tax+new.tax_minor>original_tax
     or credited_net+new.total_minor-new.tax_minor>original_net then
    raise exception 'Cumulative credit exceeds the tax or net amount on the original'
      using errcode='BIL01';
  end if;
  return new;
end
$$;

create trigger billing_credit_totals before insert on private.order_billing_documents
for each row when (new.kind='credit_note') execute function private.check_billing_credit_totals();
revoke all on function private.check_billing_credit_totals() from public,anon,authenticated,service_role;

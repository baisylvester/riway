begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
select set_config('request.jwt.claims','{}',true);
do $$
declare
  buyer uuid:=gen_random_uuid(); finance uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid(); sponsor uuid:=gen_random_uuid();
  product uuid:=gen_random_uuid(); uncovered uuid:=gen_random_uuid();
  placed_order uuid; initial jsonb; reviewed jsonb; payment jsonb; shipment jsonb;
  version_one uuid; version_two uuid;
  tracking text:='QA-TRACKING-123';
  items jsonb:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',1));
  delivery jsonb:='{"method":"delivery"}';
  address jsonb:='{"full_name":"QA Customer","phone":"0000000000","line1":"QA fixture address","city":"Manila","postal_code":"1000","country":"PH"}';
  pdf text:=encode(convert_to(E'%PDF-1.4\nSynthetic rollback fixture\n%%EOF\n','UTF8'),'base64');
  buyer_claims text:=jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text;
  finance_claims text:=jsonb_build_object('sub',finance,'role','authenticated','aal','aal2')::text;
  other_claims text:=jsonb_build_object('sub',other,'role','authenticated','aal','aal2')::text;
  request_key uuid:=gen_random_uuid();
  dispatched_at timestamptz;
  delivered_at timestamptz;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select u,'tax-courier-'||u||'@example.invalid',now() from unnest(array[buyer,finance,other,sponsor]) u;
  insert into public.staff_roles(user_id,market,role) values(finance,'PH','admin'),(other,'SG','admin');
  insert into public.distributor_profiles(user_id,external_member_id,code,display_name,market,active,verified_at)
    values(sponsor,'QA-'||sponsor,'Q'||replace(sponsor::text,'-',''),'QA sponsor','PH',true,now());
  insert into public.sponsor_attributions(user_id,distributor_id) values(buyer,sponsor);
  insert into public.products(id,slug,name,category,status)
    select p,'tax-courier-'||p,'QA tax product','Nutrition','published' from unnest(array[product,uncovered]) p;
  insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference,max_quantity)
    select p,'PH','PHP',1101,true,'ROLLBACK-QA',24 from unnest(array[product,uncovered]) p;
  insert into public.inventory(product_id,market,on_hand)
    select p,'PH',10 from unnest(array[product,uncovered]) p;
  update public.markets set online_sales_approved=true,payments_ready=true,
    policy_reference='ROLLBACK-QA',checkout_terms_version='qa-tax-v1' where code='PH';
  insert into private.test_checkout_tax_markets values('PH','ROLLBACK-TAX-APPROVAL');
  insert into private.courier_test_markets values('PH','ROLLBACK-COURIER-APPROVAL');

  set local role authenticated;
  perform set_config('request.jwt.claims',buyer_claims,true);
  initial:=public.quote_fulfilment_checkout('PH',items,null,delivery);
  if initial ? 'tax' then raise exception 'Checkout applied tax without an active policy'; end if;
  begin
    perform public.publish_test_checkout_tax('PH','qa-001',jsonb_build_object(product,1000),'ROLLBACK-QA',null);
    raise exception 'Customer published a policy';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',finance_claims,true);
  version_one:=public.publish_test_checkout_tax('PH','qa-001',jsonb_build_object(product,1000),'ROLLBACK-QA',null);
  if public.publish_test_checkout_tax('PH','qa-001',jsonb_build_object(product,1000),'ROLLBACK-QA',null)<>version_one
    then raise exception 'An exact policy publication retry was not idempotent'; end if;
  begin
    perform public.publish_test_checkout_tax('PH','qa-002',jsonb_build_object(product,1000),'ROLLBACK-QA',null);
    raise exception 'A stale policy publication succeeded';
  exception when serialization_failure then null; end;
  perform set_config('request.jwt.claims',buyer_claims,true);
  reviewed:=public.quote_fulfilment_checkout('PH',items,null,delivery);
  if reviewed->'tax'->>'policyId' is distinct from version_one::text
    or reviewed->'tax'->>'taxMinor' is distinct from '100'
    or reviewed->>'subtotalMinor' is distinct from initial->>'subtotalMinor'
    or reviewed->>'quoteHash' is not distinct from initial->>'quoteHash'
    then raise exception 'Included tax did not preserve checkout price and bind the policy'; end if;
  begin
    perform public.quote_fulfilment_checkout('PH',jsonb_build_array(jsonb_build_object('productId',uncovered,'quantity',1)),null,delivery);
    raise exception 'An uncovered SKU received a test tax quote';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.create_fulfilment_order('PH',items,address,request_key,'qa-tax-v1',null,initial->>'quoteHash',null,delivery);
    raise exception 'Order accepted a quote that predated test tax';
  exception when serialization_failure then null; end;
  placed_order:=public.create_fulfilment_order('PH',items,address,request_key,'qa-tax-v1',null,reviewed->>'quoteHash',null,delivery);
  if (select checkout_tax_snapshot from public.orders where id=placed_order) is distinct from reviewed->'tax'
    then raise exception 'Order did not preserve the exact reviewed tax'; end if;
  if public.staff_order_checkout_tax(placed_order) is not null then raise exception 'Buyer entered staff billing'; end if;
  perform set_config('request.jwt.claims',other_claims,true);
  if public.staff_test_checkout_tax('PH') is not null or public.staff_order_checkout_tax(placed_order) is not null
    then raise exception 'Policy or order tax leaked across markets'; end if;
  perform set_config('request.jwt.claims',finance_claims,true);
  if public.staff_order_checkout_tax(placed_order) is distinct from reviewed->'tax'
    then raise exception 'Finance cannot see the original test tax'; end if;
  version_two:=public.publish_test_checkout_tax('PH','qa-002',jsonb_build_object(product,0),'ROLLBACK-QA',version_one);
  perform set_config('request.jwt.claims',buyer_claims,true);
  if public.quote_fulfilment_checkout('PH',items,null,delivery)->'tax'->>'taxMinor' is distinct from '0'
    then raise exception 'Explicit zero rate was not applied'; end if;
  if public.create_fulfilment_order('PH',items,address,request_key,'qa-tax-v1',null,reviewed->>'quoteHash',null,delivery)<>placed_order
    then raise exception 'Repricing changed the original order retry'; end if;
  perform set_config('request.jwt.claims',finance_claims,true);
  if not public.withdraw_test_checkout_tax('PH',version_two) then raise exception 'Withdrawal failed'; end if;
  perform set_config('request.jwt.claims',buyer_claims,true);
  if public.quote_fulfilment_checkout('PH',items,null,delivery) ? 'tax'
    then raise exception 'Withdrawn tax was applied to a new quote'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  begin
    update public.orders set checkout_tax_snapshot=null where id=placed_order;
    raise exception 'An order tax snapshot could be changed';
  exception when invalid_parameter_value then
    if SQLERRM<>'Checkout tax snapshot is immutable' then raise; end if;
  end;
  begin
    perform public.prepare_stripe_checkout(placed_order,buyer,true,'https://example.invalid');
    raise exception 'A live attempt was accepted for a test-tax order';
  exception when invalid_parameter_value then
    if SQLERRM<>'Test-tax orders cannot use live payments' then raise; end if;
  end;
  payment:=public.prepare_stripe_checkout(placed_order,buyer,false,'https://example.invalid');
  perform public.apply_stripe_checkout_event('evt_tax_'||placed_order,(payment->>'id')::uuid,placed_order,
    'cs_test_tax_'||replace(placed_order::text,'-',''),false,1101,'php','complete','paid','pi_tax'||replace(placed_order::text,'-',''));

  set local role authenticated;
  perform set_config('request.jwt.claims',finance_claims,true);
  begin
    perform public.record_order_billing_document(placed_order,'invoice',null,null,'Synthetic finance','QA-TAX-INV',current_date,1101,99,false,'ROLLBACK-QA',pdf);
    raise exception 'Invoice with mismatched tax was accepted';
  exception when sqlstate 'BIL02' then null; end;
  perform public.record_order_billing_document(placed_order,'invoice',null,null,'Synthetic finance','QA-TAX-INV',current_date,1101,100,false,'ROLLBACK-QA',pdf);
  perform public.advance_order_fulfilment(placed_order,'fulfilling');
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  shipment:=public.prepare_courier_test_shipment(placed_order,finance,
    '{"from":{"address":{"country":"PH"}},"to":{"address":{"country":"PH"}},"service_type":"Parcel","service_level":"Standard","parcel_job":{"is_pickup_required":false}}');
  perform public.bind_courier_test_shipment(placed_order,shipment->'payload'->>'requested_tracking_number',tracking);
  dispatched_at:=clock_timestamp()+interval '1 second';
  delivered_at:=dispatched_at+interval '1 second';
  perform public.apply_courier_test_event(placed_order,tracking,'ready',dispatched_at-interval '1 second');
  set local role authenticated;
  perform set_config('request.jwt.claims',finance_claims,true);
  if public.apply_test_carrier_reconciliation(placed_order,'shipped',dispatched_at-interval '1 second')
    then raise exception 'Ready evidence could mark an order shipped'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  perform public.apply_courier_test_event(placed_order,tracking,'in_transit',dispatched_at);
  set local role authenticated;
  perform set_config('request.jwt.claims',buyer_claims,true);
  if public.courier_test_tracking(placed_order,false) ? 'reconciliation' then raise exception 'Owner sees staff control data'; end if;
  begin
    perform public.apply_test_carrier_reconciliation(placed_order,'shipped',dispatched_at);
    raise exception 'Buyer reconciled courier evidence';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',other_claims,true);
  begin
    perform public.apply_test_carrier_reconciliation(placed_order,'shipped',dispatched_at);
    raise exception 'Out-of-market staff reconciled evidence';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',finance_claims,true);
  if public.apply_test_carrier_reconciliation(placed_order,'shipped',delivered_at)
    then raise exception 'A fabricated event timestamp was accepted'; end if;
  if public.courier_test_tracking(placed_order,true)->'reconciliation'->>'step' is distinct from 'shipped'
    or not public.apply_test_carrier_reconciliation(placed_order,'shipped',dispatched_at)
    then raise exception 'Verified in-transit event was unavailable to operations'; end if;
  if not public.apply_test_carrier_reconciliation(placed_order,'shipped',dispatched_at)
    then raise exception 'Exact dispatch replay failed'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  perform public.apply_courier_test_event(placed_order,tracking,'delivered',delivered_at);
  set local role authenticated;
  perform set_config('request.jwt.claims',finance_claims,true);
  if not public.apply_test_carrier_reconciliation(placed_order,'delivered',delivered_at)
    then raise exception 'Verified delivery was unavailable to operations'; end if;
  reset role;
  if (select o.status from public.orders o where o.id=placed_order) is distinct from 'delivered'
    or (select count(*) from private.test_carrier_reconciliations r where r.order_id=placed_order)<>2
    or (select count(*) from private.notification_jobs n join private.test_carrier_reconciliations r
      on n.reference=r.order_event where r.order_id=placed_order and n.status='suppressed')<>2
    then raise exception 'Reconciliation did not save exactly two milestones with suppressed notifications'; end if;
end $$;
rollback;

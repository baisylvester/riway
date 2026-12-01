create temporary table launch_upgrade_fixture (
  buyer uuid not null,
  other_buyer uuid not null,
  sponsor uuid not null,
  product uuid not null,
  paid_order uuid not null,
  pending_order uuid not null,
  pending_attempt uuid not null
) on commit drop;

do $$
declare
  buyer uuid:=gen_random_uuid();
  other_buyer uuid:=gen_random_uuid();
  sponsor uuid:=gen_random_uuid();
  product uuid:=gen_random_uuid();
  paid_order uuid;
  pending_order uuid;
  attempt jsonb;
  terms text;
  items jsonb:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',1));
  delivery jsonb:='{"full_name":"Synthetic buyer","phone":"0000000000","line1":"Rollback fixture address","city":"Manila","postal_code":"1000","country":"PH"}';
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,'upgrade-'||id||'@example.invalid',now()
    from unnest(array[buyer,other_buyer,sponsor]) as id;
  insert into public.distributor_profiles(user_id,external_member_id,code,display_name,market,active,verified_at)
    values(sponsor,'UPGRADE-'||sponsor,'UPGRADEQA','Synthetic sponsor','PH',true,now());
  insert into public.sponsor_attributions(user_id,distributor_id) values(buyer,sponsor);
  insert into public.products(id,slug,name,category,status)
    values(product,'launch-upgrade-fixture','Synthetic product','Nutrition','published');
  insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference)
    values(product,'PH','PHP',100,true,'UPGRADE-QA');
  insert into public.inventory(product_id,market,on_hand) values(product,'PH',4);
  update public.markets set online_sales_approved=true,payments_ready=true,policy_reference='UPGRADE-QA'
    where code='PH' returning checkout_terms_version into terms;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
  set local role authenticated;
  paid_order:=public.create_commerce_order('PH',items,delivery,gen_random_uuid(),terms);
  pending_order:=public.create_commerce_order('PH',items,delivery,gen_random_uuid(),terms);
  reset role;
  perform set_config('request.jwt.claims','{}',true);

  attempt:=public.prepare_stripe_checkout(paid_order,buyer,false,'https://example.invalid');
  if public.apply_stripe_checkout_event('evt_pre_upgrade',(attempt->>'id')::uuid,paid_order,
    'cs_test_pre_upgrade',false,100,'php','complete','paid','pi_preupgrade') is distinct from 'paid'
    then raise exception 'Could not seed paid order in prior schema'; end if;
  attempt:=public.prepare_stripe_checkout(pending_order,buyer,false,'https://example.invalid');
  insert into launch_upgrade_fixture values(buyer,other_buyer,sponsor,product,paid_order,pending_order,(attempt->>'id')::uuid);
end $$;

do $$
declare
  fixture launch_upgrade_fixture;
begin
  select * into strict fixture from launch_upgrade_fixture;
  if not exists(select 1 from public.orders where id=fixture.paid_order and user_id=fixture.buyer
      and sponsor_id=fixture.sponsor and total_minor=100 and status='paid' and payment_status='paid'
      and checkout_tax_snapshot is null and checkout_fulfilment is null)
    or not exists(select 1 from public.orders where id=fixture.pending_order and user_id=fixture.buyer
      and sponsor_id=fixture.sponsor and status='awaiting_payment' and payment_status='pending')
    or not exists(select 1 from public.inventory_reservations where order_id=fixture.pending_order
      and product_id=fixture.product and quantity=1)
    or not exists(select 1 from public.inventory where product_id=fixture.product and market='PH'
      and on_hand=3 and reserved=1)
    or not exists(select 1 from private.notification_jobs where user_id=fixture.buyer
      and reference=fixture.paid_order and kind='order_confirmed' and status='pending'
      and email_delivery_mode is null)
    then raise exception 'Hosted upgrade rehearsal changed existing orders, stock, or queued confirmations'; end if;
  if exists(select 1 from private.test_checkout_tax_markets)
    or exists(select 1 from private.courier_test_markets)
    then raise exception 'A migration enabled an unapproved sandbox market'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',fixture.other_buyer,'role','authenticated','aal','aal1')::text,true);
  if exists(select 1 from public.orders where id in (fixture.paid_order,fixture.pending_order))
    then raise exception 'Existing orders became visible to another customer after upgrade'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',fixture.buyer,'role','authenticated','aal','aal1')::text,true);
  if (select count(*) from public.orders where id in (fixture.paid_order,fixture.pending_order))<>2
    then raise exception 'An existing order became unavailable to its owner after upgrade'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);

  set local role service_role;
  if public.apply_stripe_checkout_event('evt_post_upgrade',fixture.pending_attempt,fixture.pending_order,
    'cs_test_post_upgrade',false,100,'php','complete','paid','pi_postupgrade') is distinct from 'paid'
    or public.apply_stripe_checkout_event('evt_post_upgrade',fixture.pending_attempt,fixture.pending_order,
    'cs_test_post_upgrade',false,100,'php','complete','paid','pi_postupgrade') is distinct from 'duplicate'
    then raise exception 'A pending legacy payment could not settle exactly once after upgrade'; end if;
  reset role;
  if not exists(select 1 from public.inventory where product_id=fixture.product and market='PH'
      and on_hand=2 and reserved=0)
    or exists(select 1 from public.inventory_reservations where order_id=fixture.pending_order)
    then raise exception 'Legacy payment settlement did not consume its reservation exactly once'; end if;
end $$;

begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
do $$
declare
 buyer uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); sg uuid:=gen_random_uuid();
 sponsor uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); original uuid:=gen_random_uuid();
 rule uuid; schedule uuid; renewal uuid; replacement uuid; q jsonb; latest jsonb; attempt jsonb; exported jsonb;
 notice private.notification_jobs; lease_token uuid:=gen_random_uuid();
 delivery jsonb:='{"full_name":"Synthetic shopper","phone":"0000000000","line1":"Synthetic fixture address","city":"Manila","postal_code":"1000","country":"PH"}';
 revision integer; restriction uuid; previous_reminder uuid; mandate_policy uuid; mandate uuid; mandate_result jsonb;
 charge jsonb; charge_attempt uuid; charge_order uuid; charge_lease uuid; stock_before integer;
begin
 insert into auth.users(id,email,email_confirmed_at)
 select id,'replenishment-'||id||'@example.invalid',now() from unnest(array[buyer,reviewer,sg,sponsor]) as id;
 insert into public.staff_roles(user_id,market,role)values(reviewer,'PH','compliance'),(sg,'SG','admin');
 insert into public.distributor_profiles(user_id,external_member_id,code,display_name,market,active,verified_at)
 values(sponsor,'QA-'||sponsor,'Q'||replace(sponsor::text,'-',''),'Fixture sponsor','PH',true,now());
 insert into public.sponsor_attributions(user_id,distributor_id)values(buyer,sponsor);
 insert into public.products(id,slug,name,category,status)values(product,'replenishment-'||product,'Fixture replenishment product','Nutrition','published');
 insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference)
 values(product,'PH','PHP',100,true,'ROLLBACK-QA');
 insert into public.inventory(product_id,market,on_hand)values(product,'PH',8);
 update public.markets set online_sales_approved=true,payments_ready=true,policy_reference='ROLLBACK-QA' where code='PH';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 insert into public.orders(id,user_id,sponsor_id,market,currency,total_minor,status,payment_status,address,idempotency_key,request_hash,terms_version)
 values(original,buyer,sponsor,'PH','PHP',100,'paid','paid',delivery,gen_random_uuid(),'fixture','ROLLBACK-TERMS');
 insert into public.order_items(order_id,product_id,product_name,quantity,unit_minor)values(original,product,'Fixture replenishment product',1,100);

 if has_table_privilege('authenticated','private.replenishment_schedules','select')
  or has_function_privilege('anon','public.start_replenishment(uuid,uuid,text)','execute') then
  raise exception 'FAIL: schedule grants';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal1')::text,true);
 begin
  perform public.save_replenishment_rule('PH',product,30,'PH-v1','Synthetic manually paid schedule terms.','ROLLBACK-POLICY');
  raise exception 'FAIL: staff MFA';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',sg,'role','authenticated','aal','aal2')::text,true);
 begin
  perform public.save_replenishment_rule('PH',product,30,'PH-v1','Synthetic manually paid schedule terms.','ROLLBACK-POLICY');
  raise exception 'FAIL: cross-market staff';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 rule:=public.save_replenishment_rule('PH',product,30,'PH-v1','Synthetic manually paid schedule terms.','ROLLBACK-POLICY');
 if public.replenishment_options(original)is not null then raise exception 'FAIL: original purchase ownership'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 begin
  perform public.start_replenishment(original,rule,'stale');
  raise exception 'FAIL: stale consent';
 exception when serialization_failure then null; end;
 schedule:=public.start_replenishment(original,rule,'PH-v1');
 if public.start_replenishment(original,rule,'PH-v1')<>schedule then raise exception 'FAIL: consent replay'; end if;
 if has_function_privilege('authenticated','public.apply_test_replenishment_setup(uuid,boolean,text,text,text,text,text)','execute')
    or has_table_privilege('authenticated','private.test_replenishment_mandates','select') then
  raise exception 'FAIL: browser can read provider tokens or apply Stripe outcomes';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 mandate_policy:=public.approve_test_replenishment_policy(rule,150,'PH-MANDATE-v1',
  'Synthetic authorization for a test payment method under the displayed limit.','ROLLBACK-MANDATE');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 mandate:=public.begin_test_replenishment_mandate(schedule,1,mandate_policy,'PH-MANDATE-v1');
 if public.begin_test_replenishment_mandate(schedule,1,mandate_policy,'PH-MANDATE-v1')<>mandate then
  raise exception 'FAIL: duplicate mandate consent';
 end if;
 if public.test_replenishment_setup(mandate)->>'currency'<>'php'
   or not public.bind_test_replenishment_setup(mandate,'cus_rollback01','cs_test_rollback01') then
  raise exception 'FAIL: sandbox setup binding';
 end if;
 begin
  perform public.apply_test_replenishment_setup(mandate,true,'cus_rollback01','cs_test_rollback01','authorized','seti_rollback01','pm_rollback01');
  raise exception 'FAIL: live mandate event accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.apply_test_replenishment_setup(mandate,false,'cus_rollback02','cs_test_rollback01','authorized','seti_rollback01','pm_rollback01');
  raise exception 'FAIL: wrong customer accepted on mandate';
 exception when invalid_parameter_value then null; end;
 if public.apply_test_replenishment_setup(mandate,false,'cus_rollback01','cs_test_rollback01','authorized','seti_rollback01','pm_rollback01')<>'authorized'
    or public.apply_test_replenishment_setup(mandate,false,'cus_rollback01','cs_test_rollback01','authorized','seti_rollback01','pm_rollback01')<>'authorized' then
  raise exception 'FAIL: verified setup or replay';
 end if;
 mandate_result:=public.my_test_replenishment_mandates();
 if mandate_result->0->'mandate'->>'state'<>'authorized' or mandate_result::text like '%rollback01%' then
  raise exception 'FAIL: mandate status missing or private provider identifiers exposed';
 end if;
 perform public.revoke_test_replenishment_mandate(schedule);
 if public.apply_test_replenishment_setup(mandate,false,'cus_rollback01','cs_test_rollback01','authorized','seti_rollback01','pm_rollback01')<>'revoked' then
  raise exception 'FAIL: Stripe retry resurrected revoked consent';
 end if;
 perform public.change_replenishment(schedule,1,'pause');
 begin
  perform public.change_replenishment(schedule,1,'resume');
  raise exception 'FAIL: stale lifecycle change';
 exception when serialization_failure then null; end;
 perform public.change_replenishment(schedule,2,'resume');
 perform public.change_replenishment(schedule,3,'skip');
 if not exists(select 1 from private.replenishment_schedules where id=schedule and cycle=2 and next_due_at>now()+interval '59 days') then
  raise exception 'FAIL: skip did not advance';
 end if;
 begin
  perform public.quote_replenishment(schedule,4);
  raise exception 'FAIL: early renewal quote';
 exception when invalid_parameter_value then null; end;
 update private.replenishment_schedules set next_due_at=now()-interval '1 second' where id=schedule;
 if public.queue_replenishment_reminders()<>0 then raise exception 'FAIL: reminder without email consent and timing'; end if;
 perform public.set_reorder_preference(true,0,'reorder-email-v1');
 if public.queue_replenishment_reminders()<>0 then raise exception 'FAIL: reminder without approved timing'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 perform public.set_reorder_timing(product,0,'ROLLBACK-LEAD');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 update public.inventory set on_hand=0 where product_id=product;
 if public.queue_replenishment_reminders()<>0 then raise exception 'FAIL: unavailable product reminder'; end if;
 update public.inventory set on_hand=8 where product_id=product;
 if public.queue_replenishment_reminders()<>1 then raise exception 'FAIL: eligible reminder missing'; end if;
 if public.queue_replenishment_reminders()<>0 then raise exception 'FAIL: duplicate cycle reminder'; end if;
 if has_function_privilege('authenticated','public.queue_replenishment_reminders()','execute')
  or has_table_privilege('authenticated','private.replenishment_reminders','select') then
  raise exception 'FAIL: reminder grants';
 end if;
 update private.notification_jobs set status='processing',lease=lease_token,lease_until=now()+interval '5 minutes'
 where user_id=buyer and kind='replenishment_reminder' returning * into notice;
 if not public.notification_authorized(notice.id,notice.lease)
  or public.notification_authorized(notice.id,gen_random_uuid()) or notice.context->>'scheduleId'<>schedule::text then
  raise exception 'FAIL: reminder lease or schedule';
 end if;
 update private.replenishment_schedules set state='paused' where id=schedule;
 if public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: paused reminder'; end if;
 update private.replenishment_schedules set state='active' where id=schedule;
 if not public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: valid reminder after resume'; end if;
 q:=public.quote_replenishment(schedule,4);
 if (q->'quote'->>'totalMinor')::integer<>100 then raise exception 'FAIL: initial quote'; end if;
 update public.product_offers set retail_minor=150 where product_id=product and market='PH';
 begin
  perform public.create_replenishment_order(schedule,4,q->'quote'->>'quoteHash',q->>'terms');
  raise exception 'FAIL: stale price accepted';
 exception when serialization_failure then null; end;
 q:=public.quote_replenishment(schedule,4);
 renewal:=public.create_replenishment_order(schedule,4,q->'quote'->>'quoteHash',q->>'terms');
 if public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: open renewal reminder'; end if;
 if not exists(select 1 from public.orders where id=renewal and sponsor_id=sponsor and total_minor=150 and payment_status='pending')or
  not exists(select 1 from public.inventory_reservations where order_id=renewal and product_id=product) then
  raise exception 'FAIL: pending sponsored renewal and reservation';
 end if;
 begin
  perform public.create_replenishment_order(schedule,4,q->'quote'->>'quoteHash',q->>'terms');
  raise exception 'FAIL: duplicate renewal';
 exception when serialization_failure then null; end;
 begin
  perform public.change_replenishment(schedule,5,'skip');
  raise exception 'FAIL: skipped with open order';
 exception when invalid_parameter_value then null; end;
 perform public.cancel_order(renewal,'Synthetic unpaid cancellation');
 if not public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: closed renewal reminder'; end if;

 restriction:=public.create_privacy_request('PH','restriction','Please restrict optional product reminders in my market.');
 begin
  perform public.update_privacy_reminder_restriction(restriction,0,true,'FORGED-APPROVAL','This requester must not be able to approve.');
  raise exception 'FAIL: requester can restrict their own case';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',sg,'role','authenticated','aal','aal2')::text,true);
 begin
  perform public.update_privacy_reminder_restriction(restriction,0,true,'FORGED-APPROVAL','A foreign market must not be able to approve.');
  raise exception 'FAIL: cross-market reminder restriction';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 begin
  perform public.update_privacy_reminder_restriction(restriction,0,true,'ROLLBACK-APPROVAL','The account holder has not been verified.');
  raise exception 'FAIL: unverified reminder restriction';
 exception when invalid_parameter_value then null; end;
 perform public.update_privacy_request(restriction,0,'review','in_review','We verified the request for your optional reminder restriction.','ROLLBACK-VERIFY');
 if public.update_privacy_reminder_restriction(restriction,1,true,'ROLLBACK-APPROVAL','We applied the approved restriction for optional reminders.')<>2 then
  raise exception 'FAIL: applying a restriction did not advance the case revision';
 end if;
 if public.notification_authorized(notice.id,notice.lease) or
    not private.optional_reminder_restricted(buyer,'PH') or private.optional_reminder_restricted(buyer,'SG') then
  raise exception 'FAIL: leased reminder or market restriction';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 if public.my_reminder_restrictions()<>'["PH"]'::jsonb or
    not (public.get_privacy_request(restriction)->'reminderRestriction'->>'active')::boolean or
    not (public.my_reorder_preference()->>'emailEnabled')::boolean then
  raise exception 'FAIL: requester restriction or retained consent';
 end if;
 if exists(select 1 from private.replenishment_reminder_candidates() where schedule_id=schedule) then
  raise exception 'FAIL: restricted candidate still visible';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 begin
  perform public.update_privacy_reminder_restriction(restriction,1,false,'ROLLBACK-RELEASE','A stale release may not take effect.');
  raise exception 'FAIL: stale reminder restriction release';
 exception when serialization_failure then null; end;
 perform public.update_privacy_reminder_restriction(restriction,2,false,'ROLLBACK-RELEASE','We released the approved reminder restriction in this market.');
 if public.notification_authorized(notice.id,notice.lease) then
  raise exception 'FAIL: a previously queued reminder was replayed on release';
 end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 exported:=public.export_my_data();
 if jsonb_array_length(exported->'optionalReminderRestrictions')<>1
    or exported->'optionalReminderRestrictions'->0->>'releasedAt' is null
    or exported::text like '%ROLLBACK-APPROVAL%' or exported::text like '%ROLLBACK-RELEASE%' then
  raise exception 'FAIL: subject export omitted restriction history or exposed internal references';
 end if;
 -- Model the next eligible reminder independently of the retired occurrence.
 previous_reminder:=notice.reference;
 delete from private.replenishment_reminders where id=previous_reminder;
 if public.queue_replenishment_reminders()<>1 then raise exception 'FAIL: future reminder blocked after release'; end if;
 update private.notification_jobs set status='processing',lease=lease_token,lease_until=now()+interval '5 minutes'
 where user_id=buyer and kind='replenishment_reminder' and reference<>previous_reminder returning * into notice;
 if not public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: new reminder after release'; end if;

 perform public.unsubscribe_reorder((notice.context->>'unsubscribeToken')::uuid);
 if public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: unsubscribed reminder'; end if;
 perform public.set_reorder_preference(true,2,'reorder-email-v1');
 if public.notification_authorized(notice.id,notice.lease) then raise exception 'FAIL: stale consent revision'; end if;
 q:=public.quote_replenishment(schedule,5);
 replacement:=public.create_replenishment_order(schedule,5,q->'quote'->>'quoteHash',q->>'terms');
 if replacement=renewal then raise exception 'FAIL: retry reused closed order'; end if;
 attempt:=public.prepare_stripe_checkout(replacement,buyer,false,'https://example.invalid');
 if public.apply_stripe_checkout_event('evt_replenishment_'||replacement,(attempt->>'id')::uuid,replacement,
   'cs_test_replenishment',false,150,'php','complete','paid','pi_replenishment')<>'paid' then
  raise exception 'FAIL: verified settlement';
 end if;
 latest:=public.my_replenishment_schedules()->0;
 revision:=(latest->>'revision')::int;
 if revision<>7 or (latest->>'due')::boolean or latest->>'orderId' is not null then
  raise exception 'FAIL: cycle advanced once after verified payment';
 end if;
 perform public.change_replenishment(schedule,revision,'cancel');
 if (public.my_replenishment_schedules()->0->>'state')<>'cancelled' then raise exception 'FAIL: cancellation'; end if;
 exported:=public.export_my_data()->'replenishmentSchedules'->0;
 if (exported->>'id')::uuid is distinct from schedule or exported->>'termsVersion' is distinct from 'PH-v1'
  or jsonb_array_length(exported->'renewals') is distinct from 2
  or exported ? 'sponsorId' or exported ? 'approvalReference'
  or has_function_privilege('authenticated','private.export_my_data_without_replenishment()','execute') then
  raise exception 'FAIL: privacy export offer or renewal facts';
 end if;

 schedule:=public.start_replenishment(original,rule,'PH-v1');
 mandate:=public.begin_test_replenishment_mandate(schedule,1,mandate_policy,'PH-MANDATE-v1');
 perform public.bind_test_replenishment_setup(mandate,'cus_rollback02','cs_test_rollback02');
 perform public.apply_test_replenishment_setup(mandate,false,'cus_rollback02','cs_test_rollback02','authorized','seti_rollback02','pm_rollback02');
 update private.replenishment_schedules set next_due_at=clock_timestamp()-interval '1 second' where id=schedule;
 if public.prepare_test_replenishment_charges('https://example.invalid',1)<>1
    or public.prepare_test_replenishment_charges('https://example.invalid',1)<>0 then
  raise exception 'FAIL: one reserved test payment per due cycle';
 end if;
 if private.app_user_id() is distinct from buyer then raise exception 'FAIL: worker checkout actor was not restored'; end if;
 charge:=public.claim_test_replenishment_charges(1)->0;
 charge_attempt:=(charge->>'attemptId')::uuid;
 charge_order:=(charge->>'orderId')::uuid;
 charge_lease:=(charge->>'lease')::uuid;
 if charge_attempt is null or (public.claim_test_replenishment_charges(1)->0) is not null
    or exists(select 1 from public.pending_stripe_checkouts(false) where order_id=charge_order) then
  raise exception 'FAIL: test renewal lease or hosted worker separation';
 end if;
 if not exists(select 1 from public.inventory_reservations where order_id=charge_order and quantity=1)
    or (select sponsor_id from public.orders where id=charge_order) is distinct from sponsor then
  raise exception 'FAIL: test renewal did not reserve stock or preserve sponsor';
 end if;
 if public.dispatch_test_replenishment_charge(charge_attempt,gen_random_uuid(),true) is not null then
  raise exception 'FAIL: invalid dispatch lease';
 end if;
 charge:=public.dispatch_test_replenishment_charge(charge_attempt,charge_lease,true);
 if charge->>'action' is distinct from 'create' or charge->>'amount' is distinct from '150' then
  raise exception 'FAIL: final test renewal authorization';
 end if;
 begin
  perform public.apply_test_replenishment_payment(charge_attempt,charge_order,false,'evt-wrong-amount',
    'pi_rollback02','cus_rollback02','pm_rollback02',149,'php','succeeded',149);
  raise exception 'FAIL: mismatched total accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.apply_test_replenishment_payment(charge_attempt,charge_order,true,'evt-live-mode',
    'pi_rollback02','cus_rollback02','pm_rollback02',150,'php','succeeded',150);
  raise exception 'FAIL: live renewal accepted';
 exception when invalid_parameter_value then null; end;
 select on_hand into stock_before from public.inventory where product_id=product and market='PH';
 if public.apply_test_replenishment_payment(charge_attempt,charge_order,false,'evt-test-renewal',
    'pi_rollback02','cus_rollback02','pm_rollback02',150,'php','succeeded',150)<>'paid' or
    public.apply_test_replenishment_payment(charge_attempt,charge_order,false,'evt-test-renewal',
    'pi_rollback02','cus_rollback02','pm_rollback02',150,'php','succeeded',150)<>'paid' then
  raise exception 'FAIL: canonical renewal settlement or replay';
 end if;
 if (select on_hand from public.inventory where product_id=product and market='PH')<>stock_before-1
    or (select cycle from private.replenishment_schedules where id=schedule)<>2
    or exists(select 1 from public.inventory_reservations where order_id=charge_order) then
  raise exception 'FAIL: renewal stock or cycle advanced incorrectly';
 end if;
 update private.replenishment_schedules set next_due_at=clock_timestamp()-interval '1 second' where id=schedule;
 update public.product_offers set retail_minor=151 where product_id=product and market='PH';
 if public.prepare_test_replenishment_charges('https://example.invalid',1)<>0
    or (select last_block_reason from private.test_replenishment_mandates where id=mandate)<>'review_required' then
  raise exception 'FAIL: charge above the consented cap was accepted';
 end if;
 perform public.revoke_test_replenishment_mandate(schedule);
 update public.product_offers set retail_minor=150 where product_id=product and market='PH';
 select s.revision into revision from private.replenishment_schedules s where id=schedule;
 mandate:=public.begin_test_replenishment_mandate(schedule,revision,mandate_policy,'PH-MANDATE-v1');
 perform public.bind_test_replenishment_setup(mandate,'cus_rollback03','cs_test_rollback03');
 perform public.apply_test_replenishment_setup(mandate,false,'cus_rollback03','cs_test_rollback03','authorized','seti_rollback03','pm_rollback03');
 if public.prepare_test_replenishment_charges('https://example.invalid',1)<>1 then
  raise exception 'FAIL: approved replacement mandate did not reserve';
 end if;
 charge:=public.claim_test_replenishment_charges(1)->0;
 charge_attempt:=(charge->>'attemptId')::uuid;
 charge_order:=(charge->>'orderId')::uuid;
 charge_lease:=(charge->>'lease')::uuid;
 perform public.revoke_test_replenishment_mandate(schedule);
 charge:=public.dispatch_test_replenishment_charge(charge_attempt,charge_lease,true);
 if charge is not null or charge_order is null or (select status from public.orders where id=charge_order) is distinct from 'cancelled'
    or exists(select 1 from public.inventory_reservations where order_id=charge_order) then
  raise exception 'FAIL: revoked mandate dispatched or held stock indefinitely before provider submission';
 end if;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','aal','aal2')::text,true);
 perform public.withdraw_replenishment_rule(rule);
 if jsonb_array_length(public.my_replenishment_schedules())<>0 then raise exception 'FAIL: another customer schedule visible'; end if;
 if jsonb_array_length(public.export_my_data()->'replenishmentSchedules')<>0 then raise exception 'FAIL: another customer export'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
 if public.replenishment_options(original)is not null then raise exception 'FAIL: withdrawn rule advertised'; end if;
end $$;
rollback;

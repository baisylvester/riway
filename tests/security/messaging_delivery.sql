begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
declare
  buyer uuid:=gen_random_uuid();
  staff uuid:=gen_random_uuid();
  msg uuid:=gen_random_uuid();
  source uuid;
  ticket uuid;
  optional_job uuid:=gen_random_uuid();
  live_job uuid:=gen_random_uuid();
  essential uuid:=gen_random_uuid();
  token uuid:=gen_random_uuid();
begin
  if has_function_privilege('authenticated','public.record_resend_delivery(text,uuid,text,text,timestamptz)','execute')
    or has_function_privilege('anon','public.record_resend_delivery(text,uuid,text,text,timestamptz)','execute')
    or has_function_privilege('authenticated','public.prepare_notification_delivery(uuid,uuid,text)','execute')
    or has_table_privilege('service_role','private.resend_delivery_outcomes','select') then
    raise exception 'FAIL: callback data or mutations exposed';
  end if;
  insert into auth.users(id,email) values
    (buyer,'messaging-buyer@example.invalid'),(staff,'messaging-staff@example.invalid');
  insert into public.staff_roles(user_id,market,role) values(staff,'PH','operations');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
  insert into public.support_tickets(user_id,market,subject,message)
    values(buyer,'PH','Sample delivery test','Check the ordinary support notification in the dashboard.') returning id into ticket;
  select id into strict source from private.notification_jobs where reference=ticket and kind='support_received';
  update private.notification_jobs set status='processing',recipient='Synthetic@Example.invalid',
    lease=token,lease_until=now()+interval '5 minutes' where id=source;
  insert into private.notification_jobs(id,user_id,kind,reference,status,recipient,lease,lease_until,context)
    select id,buyer,kind,gen_random_uuid(),'processing','Synthetic@Example.invalid',
      token,now()+interval '5 minutes','{"market":"PH"}'
    from (values(optional_job,'reorder_reminder'),
      (live_job,'replenishment_reminder'),(essential,'support_received')) jobs(id,kind);
  set local role service_role;
  if public.prepare_notification_delivery(source,token,'test') is distinct from 'ready' then
    raise exception 'FAIL: first notification could not be prepared';
  end if;
  perform public.record_resend_delivery('test',msg,'sent_first','delivered',now());
  perform public.record_resend_delivery('test',msg,'earlier_delayed','delayed',now()+interval '1 minute');
  perform public.record_resend_delivery('live',msg,'live_delivered','delivered',now());
  if not public.finish_notification(source,token,'sent',msg::text) then
    raise exception 'FAIL: early callback prevented worker binding';
  end if;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2')::text,true);
  set local role authenticated;
  if public.staff_resend_delivery('PH') is distinct from '[{"mode":"test","outcome":"delivered","total":1}]'::jsonb then
    raise exception 'FAIL: delivered outcome missing, regressed, or mixed with live';
  end if;
  begin
    perform public.staff_resend_delivery('SG');
    raise exception 'FAIL: cross-market delivery counts exposed';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  perform public.record_resend_delivery('test',msg,'bounce_first','hard_bounce',now());
  perform public.record_resend_delivery('test',msg,'bounce_first','hard_bounce',now());
  perform public.record_resend_delivery('test',msg,'later_delivery','delivered',now()+interval '2 minutes');
  if public.prepare_notification_delivery(optional_job,token,'test') is distinct from 'suppressed'
    or public.prepare_notification_delivery(optional_job,token,'live') is distinct from 'unavailable'
    or public.prepare_notification_delivery(live_job,token,'live') is distinct from 'ready'
    or public.prepare_notification_delivery(essential,token,'test') is distinct from 'ready' then
    raise exception 'FAIL: optional suppression or frozen test/live scope';
  end if;
  reset role;
  if (select count(*) from private.resend_delivery_outcomes where message_id=msg::text)<>2 then
    raise exception 'FAIL: duplicate callbacks expanded the outcome table';
  end if;
end $$;

do $$
declare buyer uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email) values
    (buyer,buyer||'@example.invalid'),(stranger,stranger||'@example.invalid');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
  set local role authenticated;
  if public.my_sample_sms_preference() is not null or public.queue_sample_sms_reminder(1)
    or has_function_privilege('authenticated','public.deliver_sample_sms_reminder()','execute') then
    raise exception 'FAIL: sample SMS enabled outside the fixture or simulated delivery exposed';
  end if;
  begin perform public.set_sample_sms_preference(true,0,'reorder-sms-sandbox-v1');
    raise exception 'FAIL: sample SMS opt-in outside fixture'; exception when insufficient_privilege then null; end;
  perform set_config('riway.sample_messaging_enabled','on',true);
  if public.my_sample_sms_preference()->>'enabled'<>'false' or public.queue_sample_sms_reminder(0) then
    raise exception 'FAIL: queued SMS without opt-in'; end if;
  perform public.set_sample_sms_preference(true,0,'reorder-sms-sandbox-v1');
  if not public.queue_sample_sms_reminder(1) or not public.queue_sample_sms_reminder(1) then
    raise exception 'FAIL: opted-in SMS could not be queued'; end if;
  perform public.set_sample_sms_preference(false,1,'reorder-sms-sandbox-v1');
  if public.my_sample_sms_preference()->>'status' is distinct from 'suppressed' or public.queue_sample_sms_reminder(1) then
    raise exception 'FAIL: opt-out did not suppress queued SMS'; end if;
  perform public.set_sample_sms_preference(true,2,'reorder-sms-sandbox-v1');
  if not public.queue_sample_sms_reminder(3) then raise exception 'FAIL: renewed opt-in did not queue'; end if;
  set local role service_role;
  if public.deliver_sample_sms_reminder() is distinct from 'delivered'
    or public.deliver_sample_sms_reminder() is distinct from 'empty' then
    raise exception 'FAIL: SMS lost or delivered twice'; end if;
  set local role authenticated;
  if public.my_sample_sms_preference()->>'status' is distinct from 'delivered'
    or public.my_reorder_preference()->>'emailEnabled' is distinct from 'false' then
    raise exception 'FAIL: SMS delivery projection or channel independence'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',stranger,'role','authenticated','aal','aal1')::text,true);
  if public.my_sample_sms_preference()->>'status' is not null then
    raise exception 'FAIL: another user can read the SMS inbox'; end if;
  reset role;
end $$;
rollback;

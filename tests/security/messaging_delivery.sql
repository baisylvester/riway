begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
declare
  buyer uuid:=gen_random_uuid();
  staff uuid:=gen_random_uuid();
  msg uuid:=gen_random_uuid();
  source uuid:=gen_random_uuid();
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
  insert into private.notification_jobs(id,user_id,kind,reference,status,recipient,lease,lease_until,context)
    select id,buyer,kind,gen_random_uuid(),'processing','Synthetic@Example.invalid',
      token,now()+interval '5 minutes','{"market":"PH"}'
    from (values(source,'support_received'),(optional_job,'reorder_reminder'),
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
rollback;

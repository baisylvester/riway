begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
select set_config('request.jwt.claims','{}',true);
do $$
declare u uuid; k text; e uuid;
begin
  foreach k in array array['buyer','other','admin','operator','sg_admin'] loop
    u:=gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at) values(u,'ticket-qa-'||u||'@example.invalid',now());
    perform set_config('ticket_qa.'||k,u::text,true);
  end loop;
  insert into public.staff_roles(user_id,market,role) values
    (current_setting('ticket_qa.admin')::uuid,'PH','admin'),
    (current_setting('ticket_qa.operator')::uuid,'PH','operations'),
    (current_setting('ticket_qa.sg_admin')::uuid,'SG','admin');
  insert into public.content_entries(slug,kind,title,status,market,starts_at)
    values('qa-ticket-'||gen_random_uuid(),'event','Synthetic paid test event','published','PH',now()+interval '3 days')
    returning id into e;
  perform set_config('ticket_qa.event',e::text,true);
end $$;

set local role authenticated;
do $$
declare e uuid:=current_setting('ticket_qa.event')::uuid;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.admin'),'role','authenticated','aal','aal2')::text,true);
  perform public.save_event_admission(e,2,0,'QA-TICKET-CAPACITY');
  begin perform public.approve_test_event_tickets(e,100,'Only for synthetic ticket testing.','QA-TICKET-PILOT');
    raise exception 'FAIL: sandbox runtime gate bypassed'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
insert into private.test_event_ticket_runtime default values;
set local role authenticated;
do $$
declare e uuid:=current_setting('ticket_qa.event')::uuid; buyer uuid:=current_setting('ticket_qa.buyer')::uuid;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.sg_admin'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.approve_test_event_tickets(e,100,'Only for synthetic ticket testing.','QA-TICKET-PILOT');
    raise exception 'FAIL: other market approved'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.admin'),'role','authenticated','aal','aal2')::text,true);
  perform public.approve_test_event_tickets(e,100,'Only for synthetic ticket testing.','QA-TICKET-PILOT');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1')::text,true);
  begin insert into public.event_registrations(event_id,user_id) values(e,buyer);
    raise exception 'FAIL: direct free registration'; exception when insufficient_privilege then null; end;
  begin perform public.prepare_test_event_ticket(e,buyer,'PH','https://sandbox.example.invalid',100);
    raise exception 'FAIL: untrusted checkout RPC'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
do $$
declare e uuid:=current_setting('ticket_qa.event')::uuid; buyer uuid:=current_setting('ticket_qa.buyer')::uuid;
  other uuid:=current_setting('ticket_qa.other')::uuid; a uuid; b uuid; result jsonb;
begin
  begin perform public.prepare_test_event_ticket(e,buyer,'SG','https://sandbox.example.invalid',100);
    raise exception 'FAIL: wrong market'; exception when invalid_parameter_value then null; end;
  begin perform public.prepare_test_event_ticket(e,buyer,'PH','https://sandbox.example.invalid',101);
    raise exception 'FAIL: wrong approved amount'; exception when invalid_parameter_value then null; end;
  result:=public.prepare_test_event_ticket(e,buyer,'PH','https://sandbox.example.invalid',100);
  a:=(result->>'id')::uuid;
  perform set_config('ticket_qa.ticket',a::text,true);
  if result->>'status'<>'pending' or a is null or result->>'currency'<>'PHP' then raise exception 'FAIL: bad ticket quote'; end if;
  if (public.prepare_test_event_ticket(e,buyer,'PH','https://sandbox.example.invalid',100)->>'id')::uuid is distinct from a then
    raise exception 'FAIL: same customer acquired another seat'; end if;
  b:=(public.prepare_test_event_ticket(e,other,'PH','https://sandbox.example.invalid',100)->>'id')::uuid;
  if not public.dispatch_test_event_checkout(a) or not public.dispatch_test_event_checkout(b) then
    raise exception 'FAIL: test Checkout did not dispatch'; end if;
  begin perform public.prepare_test_event_ticket(e,current_setting('ticket_qa.operator')::uuid,'PH','https://sandbox.example.invalid',100);
    raise exception 'FAIL: oversold held seats'; exception when check_violation then null; end;
  begin perform public.apply_test_event_checkout(a,'cs_live_QATicketBuy1','paid','pi_QATicketBuy1',100,'PHP');
    raise exception 'FAIL: live checkout accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.apply_test_event_checkout(a,'cs_test_QATicketBuy1','paid','pi_QATicketBuy1',101,'PHP');
    raise exception 'FAIL: incorrect Checkout amount accepted'; exception when invalid_parameter_value then null; end;
  perform public.apply_test_event_checkout(b,'cs_test_QATicketAlt1','expired',null,100,'PHP');
  perform public.prepare_test_event_ticket(e,current_setting('ticket_qa.operator')::uuid,'PH','https://sandbox.example.invalid',100);
  begin perform public.apply_test_event_checkout(b,'cs_test_QATicketAlt1','paid','pi_QATicketAlt1',100,'PHP');
    raise exception 'FAIL: expired seat paid after reallocation'; exception when invalid_parameter_value then null; end;
  perform public.apply_test_event_checkout(a,'cs_test_QATicketBuy1','paid','pi_QATicketBuy1',100,'PHP');
  if public.apply_test_event_checkout(a,'cs_test_QATicketBuy1','expired',null,100,'PHP')<>'paid' then
    raise exception 'FAIL: terminal paid state regressed'; end if;
  if public.apply_test_event_checkout(a,'cs_test_QATicketBuy1','paid','pi_QATicketBuy1',100,'PHP')<>'paid' then
    raise exception 'FAIL: duplicate verification failed'; end if;
end $$;
reset role;
set local role authenticated;
do $$
declare e uuid:=current_setting('ticket_qa.event')::uuid; a uuid:=current_setting('ticket_qa.ticket')::uuid; r uuid; result jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.admin'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.save_event_admission(e,1,0,'QA-TICKET-CAPACITY');
    raise exception 'FAIL: capacity fell below held seats'; exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.buyer'),'role','authenticated','aal','aal1')::text,true);
  result:=public.test_event_ticket_view(e,false);
  if result->>'total'<>'1' or result::text like '%cs_test_QATicketBuy1%' or result::text like '%QA-TICKET-PILOT%' then
    raise exception 'FAIL: buyer ticket view leaked administrative information'; end if;
  r:=(public.event_attendance(e,false)->'attendees'->0->>'id')::uuid;
  if r is null then raise exception 'FAIL: paid registration missing'; end if;
  begin perform public.change_event_attendance(r,0,false);
    raise exception 'FAIL: buyer bypassed refund workflow'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.sg_admin'),'role','authenticated','aal','aal2')::text,true);
  if public.test_event_ticket_view(e,true) is not null then raise exception 'FAIL: other market sees ticket ledger'; end if;
  begin perform public.test_event_reconciliation_access(a,false);
    raise exception 'FAIL: other market obtained a reconciliation target'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ticket_qa.operator'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.test_event_reconciliation_access(a,true);
    raise exception 'FAIL: operations bypassed refund authority'; exception when insufficient_privilege then null; end;
  perform public.change_event_attendance(r,0,true);
end $$;
reset role;
set local role service_role;
do $$
declare a uuid:=current_setting('ticket_qa.ticket')::uuid; reviewer uuid:=current_setting('ticket_qa.admin')::uuid;
begin
  begin perform public.apply_test_event_refund(a,'re_QATicketBuy1','pi_QATicketBuy1',99,'PHP',reviewer);
    raise exception 'FAIL: partial provider refund cancelled ticket'; exception when invalid_parameter_value then null; end;
  perform public.apply_test_event_refund(a,'re_QATicketBuy1','pi_QATicketBuy1',100,'PHP',reviewer);
  perform public.apply_test_event_refund(a,'re_QATicketBuy1','pi_QATicketBuy1',100,'PHP',reviewer);
end $$;
reset role;
do $$
declare paid_notice private.notification_jobs; refund_notice private.notification_jobs;
begin
  if (select status||':'||(checked_in_at is not null)::text from public.event_registrations
     where event_id=current_setting('ticket_qa.event')::uuid and user_id=current_setting('ticket_qa.buyer')::uuid) is distinct from 'cancelled:true' then
    raise exception 'FAIL: refunded admission or check-in history incorrect'; end if;
  if (select count(*) from public.audit_logs where entity_id=current_setting('ticket_qa.ticket') and action='TEST_EVENT_REFUND_RECONCILED')<>1 then
    raise exception 'FAIL: duplicate refund reconciliation recorded'; end if;
  update private.notification_jobs set status='processing',lease=gen_random_uuid(),lease_until=now()+interval '1 minute'
    where kind='test_event_ticket_paid' and reference=current_setting('ticket_qa.ticket')::uuid returning * into paid_notice;
  update private.notification_jobs set status='processing',lease=gen_random_uuid(),lease_until=now()+interval '1 minute'
    where kind='test_event_ticket_refunded' and reference=current_setting('ticket_qa.ticket')::uuid returning * into refund_notice;
  if paid_notice.id is null or refund_notice.id is null or public.notification_authorized(paid_notice.id,paid_notice.lease)
    or not public.notification_authorized(refund_notice.id,refund_notice.lease) then
    raise exception 'FAIL: duplicate, missing, or stale paid ticket email'; end if;
end $$;
rollback;

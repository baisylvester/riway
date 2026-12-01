begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local riway.sample_messaging_enabled='on';

do $$
declare customer uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); ticket uuid;
begin
  insert into auth.users(id,email) values(customer,customer||'@example.invalid'),(reviewer,reviewer||'@example.invalid');
  insert into public.staff_roles(user_id,market,role) values(reviewer,'PH','operations');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',customer,'role','authenticated','aal','aal1')::text,true);
  insert into public.support_tickets(user_id,market,subject,message)
    values(customer,'PH','Synthetic support subject','Synthetic support body stays within RIWAY.') returning id into ticket;
  perform set_config('support_crm.customer',customer::text,true);
  perform set_config('support_crm.reviewer',reviewer::text,true);
  perform set_config('support_crm.ticket',ticket::text,true);
  insert into public.support_tickets(user_id,market,subject,message)
    values(customer,'SG','Synthetic Singapore support','Synthetic support body stays within RIWAY.') returning id into ticket;
  perform set_config('support_crm.wrong_market',ticket::text,true);
end $$;

set local role authenticated;
do $$
declare ticket uuid:=current_setting('support_crm.ticket')::uuid;
  other uuid:=current_setting('support_crm.wrong_market')::uuid;
  job uuid; visible jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('support_crm.customer'),'role','authenticated','aal','aal1')::text,true);
  begin perform public.queue_support_crm_handoff(ticket);
    raise exception 'FAIL: customer queued handoff'; exception when insufficient_privilege then null; end;
  if public.staff_support_crm_handoffs(array[ticket])<>'{}'::jsonb then
    raise exception 'FAIL: customer saw staff handoff'; end if;
  if has_function_privilege('authenticated','public.claim_support_crm_handoffs(text,integer)','execute')
    or has_function_privilege('anon','public.finish_support_crm_handoff(uuid,uuid,text,text)','execute') then
    raise exception 'FAIL: browser can deliver handoff'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('support_crm.reviewer'),'role','authenticated','aal','aal1')::text,true);
  begin perform public.queue_support_crm_handoff(ticket);
    raise exception 'FAIL: reviewer queued without MFA'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('support_crm.reviewer'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.queue_support_crm_handoff(other);
    raise exception 'FAIL: wrong market queued handoff'; exception when insufficient_privilege then null; end;
  visible:=public.staff_support_crm_handoffs(array[ticket,other]);
  if visible->ticket::text->>'status' is distinct from 'available' or visible ? other::text then
    raise exception 'FAIL: staff case projection leaked or omitted eligible row'; end if;
  job:=public.queue_support_crm_handoff(ticket);
  if public.queue_support_crm_handoff(ticket) is distinct from job then
    raise exception 'FAIL: queue retry created a second handoff'; end if;
  perform set_config('support_crm.job',job::text,true);
end $$;
reset role;

set local role service_role;
do $$
declare job record; event jsonb;
begin
  if exists(select 1 from public.claim_support_crm_handoffs('SG',1)) then
    raise exception 'FAIL: wrong market claimed event'; end if;
  select * into strict job from public.claim_support_crm_handoffs('PH',1);
  event:=to_jsonb(job);
  if job.id::text<>current_setting('support_crm.job') or job.ticket_id::text<>current_setting('support_crm.ticket')
    or job.attempts<>1 or event - array['id','ticket_id','market','lease','attempts'] <> '{}'::jsonb then
    raise exception 'FAIL: unexpected claim metadata'; end if;
  if public.finish_support_crm_handoff(job.id,gen_random_uuid(),'acknowledged','forged')
    or exists(select 1 from public.claim_support_crm_handoffs('PH',1)) then
    raise exception 'FAIL: active delivery lease not enforced'; end if;
  if not public.finish_support_crm_handoff(job.id,job.lease,'retry',null)
    or exists(select 1 from public.claim_support_crm_handoffs('PH',1)) then
    raise exception 'FAIL: retry backoff not enforced'; end if;
  perform set_config('support_crm.lease',job.lease::text,true);
end $$;
reset role;
update private.support_crm_handoffs set due_at=now() where id=current_setting('support_crm.job')::uuid;
set local role service_role;
do $$
declare job record;
begin
  select * into strict job from public.claim_support_crm_handoffs('PH',1);
  if job.id::text<>current_setting('support_crm.job') or job.attempts<>2
    or public.finish_support_crm_handoff(job.id,current_setting('support_crm.lease')::uuid,'acknowledged','stale') then
    raise exception 'FAIL: original event ID or stale lease handling'; end if;
  if not public.finish_support_crm_handoff(job.id,job.lease,'acknowledged','sample-crm:confirmed')
    or public.finish_support_crm_handoff(job.id,job.lease,'acknowledged','sample-crm:replayed')
    or exists(select 1 from public.claim_support_crm_handoffs('PH',1)) then
    raise exception 'FAIL: CRM acknowledgement can replay'; end if;
end $$;
reset role;

set local role authenticated;
do $$
declare ticket text:=current_setting('support_crm.ticket'); result jsonb;
begin
  result:=public.staff_support_crm_handoffs(array[ticket::uuid])->ticket;
  if result is distinct from '{"status":"acknowledged","attempts":2,"reference":"sample-crm:confirmed"}'::jsonb then
    raise exception 'FAIL: staff CRM acknowledgement projection'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.audit_logs where entity_id=current_setting('support_crm.ticket') and action='SUPPORT_CRM_HANDOFF_QUEUED')<>1 then
    raise exception 'FAIL: duplicated or missing support handoff audit'; end if;
end $$;
rollback;

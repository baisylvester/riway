begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
do $$
declare ph uuid:=gen_random_uuid(); sg uuid:=gen_random_uuid(); customer uuid:=gen_random_uuid();
begin
 insert into auth.users(id,email) select id,'monitor-'||id||'@example.invalid' from unnest(array[ph,sg,customer]) id;
 insert into public.staff_roles(user_id,market,role) values(ph,'PH','operations'),(sg,'SG','admin');
 perform set_config('monitor.ph',ph::text,true);
 perform set_config('monitor.sg',sg::text,true);
 perform set_config('monitor.customer',customer::text,true);
 insert into private.native_auth_issuers(issuer) values('https://abcdefghijklmnopqrst.supabase.co/auth/v1') on conflict do nothing;
 insert into private.notification_jobs(user_id,kind,reference,status,next_attempt_at,lease_until,context)
 values
  (customer,'reorder_reminder',gen_random_uuid(),'pending',now()-interval '2 minutes',null,'{"market":"PH"}'),
  (customer,'reorder_reminder',gen_random_uuid(),'processing',now()-interval '2 minutes',now()+interval '2 minutes','{"market":"PH"}'),
  (customer,'reorder_reminder',gen_random_uuid(),'failed',now(),null,'{"market":"SG"}'),
  (customer,'support_received',gen_random_uuid(),'pending',now(),null,'{}');
 if has_function_privilege('authenticated','public.record_integration_worker_observation(text,text,text,timestamptz)','execute')
  or has_table_privilege('authenticated','private.integration_worker_observations','select')
  or has_table_privilege('service_role','private.native_auth_issuers','insert')
  or has_function_privilege('anon','public.staff_integration_health(text,text)','execute') then
  raise exception 'FAIL: monitoring grants';
 end if;
end $$;
set local role service_role;
do $$
begin
 perform public.record_integration_worker_observation('review.example.invalid','email','succeeded',now()-interval '4 minutes');
 perform public.record_integration_worker_observation('review.example.invalid','email','failed',now()-interval '2 minutes');
 perform public.record_integration_worker_observation('review.example.invalid','email','disabled',now()-interval '3 minutes');
 perform public.record_integration_worker_observation('other.example.invalid','email','succeeded',now()-interval '1 minute');
 begin
  perform public.record_integration_worker_observation('review.example.invalid','payments','succeeded',now()+interval '1 day');
  raise exception 'FAIL: future heartbeat was accepted';
 exception when invalid_parameter_value then null; end;
end $$;
reset role;
set local role authenticated;
do $$
declare q jsonb; mail jsonb;
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('monitor.ph'),'role','authenticated','aal','aal1')::text,true);
 begin
  perform public.staff_integration_health('PH','review.example.invalid');
  raise exception 'FAIL: access without MFA';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('monitor.ph'),'role','authenticated','aal','aal2',
   'iss','https://zyxwvutsrqponmlkjihg.supabase.co/auth/v1')::text,true);
 begin
  perform public.staff_integration_health('PH','review.example.invalid');
  raise exception 'FAIL: unapproved native issuer';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('monitor.ph'),'role','authenticated','aal','aal2',
   'iss','https://abcdefghijklmnopqrst.supabase.co/auth/v1')::text,true);
 q:=public.staff_integration_health('PH','review.example.invalid');
 select value into mail from jsonb_array_elements(q->'queues') where value->>'key'='market_email';
 if mail->>'waiting'<>'2' or mail->>'due'<>'1' or mail->>'recentFailures'<>'0' or
    jsonb_array_length(q->'workers')<>1 or q->'workers'->0->>'outcome'<>'failed' or
    (q->'workers'->0->>'lastSuccessAt')::timestamptz<>now()-interval '4 minutes' or
    q::text like '%'||current_setting('monitor.customer')||'%' then
  raise exception 'FAIL: monitoring rollup included another market, stale observation, or personal data';
 end if;
 begin
  perform public.staff_integration_health('SG','review.example.invalid');
  raise exception 'FAIL: cross-market monitoring';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('monitor.sg'),'role','authenticated','aal','aal2')::text,true);
 q:=public.staff_integration_health('SG','other.example.invalid');
 select value into mail from jsonb_array_elements(q->'queues') where value->>'key'='market_email';
 if mail->>'waiting'<>'0' or mail->>'recentFailures'<>'1' or q->'workers'->0->>'outcome'<>'succeeded' then
  raise exception 'FAIL: status was shared across markets or deployments';
 end if;
end $$;
reset role;
rollback;

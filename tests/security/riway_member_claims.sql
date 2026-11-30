begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
do $$
declare owner uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
  wrong uuid:=gen_random_uuid(); sponsor uuid:=gen_random_uuid(); k text;
begin
  foreach k in array array[owner::text,other::text,reviewer::text,wrong::text,sponsor::text] loop
    insert into auth.users(id,email) values(k::uuid,'riway-claim-'||k||'@example.invalid');
  end loop;
  insert into public.staff_roles(user_id,market,role) values(reviewer,'PH','compliance'),(wrong,'SG','admin'),(owner,'PH','admin');
  insert into public.distributor_profiles(user_id,external_member_id,code,display_name,market,active,verified_at)
    values(sponsor,'QA-CLAIM-SPONSOR','QA-CLAIM','Fixture sponsor','PH',true,now());
  insert into public.sponsor_attributions(user_id,distributor_id) values(owner,sponsor);
  perform set_config('riway_claim.owner',owner::text,true);
  perform set_config('riway_claim.other',other::text,true);
  perform set_config('riway_claim.reviewer',reviewer::text,true);
  perform set_config('riway_claim.wrong',wrong::text,true);
end $$;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.owner'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.submit_riway_member_claim('PH','QA-MEMBER-LINK'); raise exception 'FAIL: review enabled by default';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into private.riway_member_review_markets values('PH','SYNTHETIC-RIWAY-REVIEW');
set local role authenticated;
do $$
declare request_id uuid; challenge text; v jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.owner'),'role','authenticated','aal','aal2')::text,true);
  request_id:=public.submit_riway_member_claim('PH','QA-MEMBER-LINK');
  challenge:=public.my_riway_member_claim('PH')->'claim'->>'challenge';
  if length(challenge)<>32 or not (public.my_riway_member_claim('PH')->>'available')::boolean or
      public.submit_riway_member_claim('PH','QA-MEMBER-LINK')<>request_id then raise exception 'FAIL: owner challenge or idempotency'; end if;
  begin perform public.verify_riway_member_claim(request_id,challenge,'QA-MEMBER-LINK','QA-CLAIM-SPONSOR','QA-VERIFY-CLAIM');
    raise exception 'FAIL: self-approved claim'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.other'),'role','authenticated','aal','aal1')::text,true);
  if public.withdraw_riway_member_claim(request_id) or public.my_riway_member_claim('PH')->>'claim' is not null then
    raise exception 'FAIL: other account accessed claim'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.wrong'),'role','authenticated','aal','aal2')::text,true);
  if public.staff_riway_member_claims('PH',1) is not null then raise exception 'FAIL: wrong-market claim queue'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.reviewer'),'role','authenticated','aal','aal1')::text,true);
  if public.staff_riway_member_claims('PH',1) is not null then raise exception 'FAIL: unverified staff can list claims'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.reviewer'),'role','authenticated','aal','aal2')::text,true);
  v:=public.staff_riway_member_claims('PH',1);
  if v->0->>'id'<>request_id::text or v::text like '%'||challenge||'%' then raise exception 'FAIL: staff projection or challenge leakage'; end if;
  begin perform public.verify_riway_member_claim(request_id,repeat('0',32),'QA-MEMBER-LINK','QA-CLAIM-SPONSOR','QA-VERIFY-CLAIM');
    raise exception 'FAIL: unmatched challenge'; exception when invalid_parameter_value then null; end;
  begin perform public.verify_riway_member_claim(request_id,challenge,'QA-MEMBER-LINK','QA-WRONG-SPONSOR','QA-VERIFY-CLAIM');
    raise exception 'FAIL: unmatched sponsor'; exception when check_violation then null; end;
  if not public.verify_riway_member_claim(request_id,challenge,'QA-MEMBER-LINK','QA-CLAIM-SPONSOR','QA-VERIFY-CLAIM')
    or not public.verify_riway_member_claim(request_id,challenge,'QA-MEMBER-LINK','QA-CLAIM-SPONSOR','QA-VERIFY-CLAIM') then
    raise exception 'FAIL: valid review or replay'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('riway_claim.owner'),'role','authenticated','aal','aal1')::text,true);
  v:=public.my_riway_member_claim('PH')->'claim';
  if v->>'status'<>'verified' or v->>'challenge' is not null or v->>'verifiedSponsorId'<>'QA-CLAIM-SPONSOR' then
    raise exception 'FAIL: owner result incorrect'; end if;
  v:=public.export_my_data()->'riwayMemberClaims';
  if v->0->>'memberId'<>'QA-MEMBER-LINK' or v::text like '%'||challenge||'%' or v::text like '%QA-VERIFY-CLAIM%' then
    raise exception 'FAIL: subject export omitted identity or exposed private challenge and evidence'; end if;
end $$;
reset role;
do $$
declare owner uuid:=current_setting('riway_claim.owner')::uuid; other uuid:=current_setting('riway_claim.other')::uuid;
begin
  if exists(select 1 from public.memberships where user_id=owner)
    or (select count(*) from public.audit_logs where actor_id=current_setting('riway_claim.reviewer')::uuid and action='RIWAY_EXISTING_MEMBER_VERIFIED')<>1 then
    raise exception 'FAIL: account entitlement changed or duplicate audit'; end if;
  begin insert into public.memberships(user_id,external_member_id,tier,status) values(other,'QA-MEMBER-LINK','Fixture','active');
    raise exception 'FAIL: verified ID attached to another account'; exception when unique_violation then null; end;
  begin insert into public.memberships(user_id,external_member_id,tier,status) values(owner,'QA-CONFLICTING-MEMBER','Fixture','active');
    raise exception 'FAIL: verified account given conflicting ID'; exception when unique_violation then null; end;
end $$;
rollback;

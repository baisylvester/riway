begin;
set local lock_timeout='5s';
set local statement_timeout='45s';
do $$
declare staff uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email) values(staff,'magazine-'||staff||'@example.invalid'),(wrong,'magazine-'||wrong||'@example.invalid');
  insert into public.staff_roles(user_id,market,role) values(staff,'PH','compliance'),(wrong,'SG','admin');
  insert into public.products(id,slug,name,category,status) values(product,'magazine-synthetic-product','Synthetic Magazine product','Nutrition','published');
  insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference)
    values(product,'PH','PHP',1000,true,'QA-MAGAZINE');
  perform set_config('magazine.staff',staff::text,true);
  perform set_config('magazine.wrong',wrong::text,true);
  perform set_config('magazine.product',product::text,true);
end $$;
set local role authenticated;
do $$
declare a uuid; f jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('magazine.wrong'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.save_magazine_link('PH','riway-magazine','shop',null,'QA-MAGAZINE');
    raise exception 'FAIL: wrong market published link'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('magazine.staff'),'role','authenticated','aal','aal1')::text,true);
  begin perform public.save_magazine_link('PH','riway-magazine','shop',null,'QA-MAGAZINE');
    raise exception 'FAIL: link published without MFA'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('magazine.staff'),'role','authenticated','aal','aal2')::text,true);
  begin perform public.save_magazine_link('PH','riway-magazine','url','https://example.invalid','QA-MAGAZINE');
    raise exception 'FAIL: arbitrary redirect accepted'; exception when invalid_parameter_value then null; end;
  a:=public.save_magazine_link('PH','riway-magazine','product','magazine-synthetic-product','QA-MAGAZINE');
  perform set_config('magazine.id',a::text,true);
  f:=public.staff_magazine_links('PH');
  if f->0->>'approvalReference'<>'QA-MAGAZINE' or public.staff_magazine_links('SG') is not null then
    raise exception 'FAIL: staff link projection'; end if;
  begin perform public.save_magazine_link('PH','riway-magazine','shop',null,'QA-MAGAZINE');
    raise exception 'FAIL: approved link overwritten'; exception when unique_violation then null; end;
end $$;
reset role;
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
declare f jsonb;
begin
  f:=public.resolve_magazine_link('PH','riway-magazine');
  if f is distinct from '{"destination":"product","productSlug":"magazine-synthetic-product"}'::jsonb
    or public.resolve_magazine_link('SG','riway-magazine') is not null then
    raise exception 'FAIL: public product link projection or market filtering'; end if;
  if has_function_privilege('anon','public.staff_magazine_links(text,integer)','execute') then
    raise exception 'FAIL: anonymous access to approvals'; end if;
end $$;
reset role;
set local role service_role;
do $$
begin
  if has_function_privilege('anon','public.resolve_and_count_magazine_link(text,text)','execute')
    or has_function_privilege('authenticated','public.resolve_and_count_magazine_link(text,text)','execute') then
    raise exception 'FAIL: browser can write attribution directly';
  end if;
  perform public.resolve_and_count_magazine_link('PH','riway-magazine');
  perform public.resolve_and_count_magazine_link('PH','riway-magazine');
  if public.resolve_and_count_magazine_link('SG','riway-magazine') is not null then
    raise exception 'FAIL: attribution resolves a link in the wrong market';
  end if;
end $$;
reset role;
update public.product_offers set regulatory_approved=false
  where product_id=current_setting('magazine.product')::uuid and market='PH';
set local role authenticated;
do $$
begin
  if public.resolve_magazine_link('PH','riway-magazine') is not null then raise exception 'FAIL: link resolves after regulatory withdrawal'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('magazine.staff'),'role','authenticated','aal','aal2')::text,true);
  if public.staff_magazine_links('PH')->0->>'redirects30Days' is distinct from '2' then
    raise exception 'FAIL: aggregation includes fallback navigations or lost updates';
  end if;
  perform public.withdraw_magazine_link(current_setting('magazine.id')::uuid,'PH');
end $$;
reset role;
update public.product_offers set regulatory_approved=true
  where product_id=current_setting('magazine.product')::uuid and market='PH';
set local role anon;
do $$
begin
  if public.resolve_magazine_link('PH','riway-magazine') is not null then raise exception 'FAIL: withdrawn route resumed'; end if;
end $$;
reset role;
set local role service_role;
do $$ begin
  if public.resolve_and_count_magazine_link('PH','riway-magazine') is not null then
    raise exception 'FAIL: attribution resolves a withdrawn link';
  end if;
end $$;
reset role;
rollback;

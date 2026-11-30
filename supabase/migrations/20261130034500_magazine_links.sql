create table private.magazine_links (
  id uuid primary key default gen_random_uuid(),
  market text not null references public.markets(code),
  code text not null check(code ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  destination text not null check(destination in ('shop','product')),
  product_id uuid references public.products(id),
  approval_reference text not null check(length(btrim(approval_reference)) between 5 and 120),
  approved_by uuid not null references public.app_users(id),
  approved_at timestamptz not null default clock_timestamp(),
  withdrawn_by uuid references public.app_users(id),
  withdrawn_at timestamptz,
  check ((destination='product')=(product_id is not null)),
  check ((withdrawn_at is null)=(withdrawn_by is null)),
  unique(market,code)
);
create index magazine_links_market_history on private.magazine_links(market,approved_at desc,id);
alter table private.magazine_links enable row level security;
revoke all on private.magazine_links from public,anon,authenticated,service_role;

create function private.save_magazine_link(p_market text,p_code text,p_destination text,p_slug text,p_reference text)
returns uuid language plpgsql security definer set search_path='' as $$
declare p uuid; row_id uuid; actor uuid:=private.app_user_id();
begin
  if p_market is null or actor is null or not private.has_role(p_market,array['admin','compliance']) then
    raise exception 'Magazine link approval denied' using errcode='42501';
  end if;
  if p_destination='product' then
    select product.id into p from public.products product
      join public.product_offers offer on offer.product_id=product.id and offer.market=p_market
      where product.slug=p_slug and product.status='published' and offer.regulatory_approved and offer.approval_reference is not null;
    if p is null then raise exception 'Product is unavailable in this market' using errcode='22023'; end if;
  elsif p_destination is distinct from 'shop' or p_slug is not null then
    raise exception 'Invalid Magazine link destination' using errcode='22023';
  end if;
  insert into private.magazine_links(market,code,destination,product_id,approval_reference,approved_by)
    values(p_market,p_code,p_destination,p,btrim(p_reference),actor) returning id into row_id;
  insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'MAGAZINE_LINK_APPROVED','magazine_links',row_id::text);
  return row_id;
end $$;

create function private.withdraw_magazine_link(p_id uuid,p_market text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.app_user_id();
begin
  if p_market is null or actor is null or not private.has_role(p_market,array['admin','compliance']) then
    raise exception 'Magazine link withdrawal denied' using errcode='42501';
  end if;
  update private.magazine_links set withdrawn_at=clock_timestamp(),withdrawn_by=actor
    where id=p_id and market=p_market and withdrawn_at is null;
  if found then insert into public.audit_logs(actor_id,action,entity,entity_id)
    values(actor,'MAGAZINE_LINK_WITHDRAWN','magazine_links',p_id::text);
  elsif not exists(select 1 from private.magazine_links where id=p_id and market=p_market) then
    raise exception 'Magazine link unavailable in this market' using errcode='22023';
  end if;
end $$;

create function private.staff_magazine_links(p_market text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_market is null or p_page is null or p_page not between 0 and 10000
    or not private.has_role(p_market,array['admin','compliance']) then return null; end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t."approvedAt" desc,t.id) from (
    select l.id,l.code,l.destination,p.slug as "productSlug",l.approval_reference as "approvalReference",
      l.approved_at as "approvedAt",l.withdrawn_at is not null as withdrawn
    from private.magazine_links l left join public.products p on p.id=l.product_id
    where l.market=p_market order by l.approved_at desc,l.id limit 25 offset p_page*25
  ) t),'[]'::jsonb);
end $$;

create function private.resolve_magazine_link(p_market text,p_code text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('destination',l.destination,'productSlug',p.slug)
  from private.magazine_links l left join public.products p on p.id=l.product_id
  where l.market=p_market and l.code=p_code and l.withdrawn_at is null
    and (l.destination='shop' or (p.status='published' and exists(
      select 1 from public.product_offers o where o.product_id=l.product_id and o.market=l.market
        and o.regulatory_approved and o.approval_reference is not null)))
$$;

create function public.save_magazine_link(p_market text,p_code text,p_destination text,p_slug text,p_reference text)
returns uuid language sql security invoker set search_path='' as $$ select private.save_magazine_link(p_market,p_code,p_destination,p_slug,p_reference) $$;
create function public.withdraw_magazine_link(p_id uuid,p_market text)
returns void language sql security invoker set search_path='' as $$ select private.withdraw_magazine_link(p_id,p_market) $$;
create function public.staff_magazine_links(p_market text,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.staff_magazine_links(p_market,p_page) $$;
create function public.resolve_magazine_link(p_market text,p_code text)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.resolve_magazine_link(p_market,p_code) $$;
revoke all on function private.save_magazine_link(text,text,text,text,text),public.save_magazine_link(text,text,text,text,text),
  private.withdraw_magazine_link(uuid,text),public.withdraw_magazine_link(uuid,text),
  private.staff_magazine_links(text,integer),public.staff_magazine_links(text,integer),
  private.resolve_magazine_link(text,text),public.resolve_magazine_link(text,text) from public,anon,authenticated,service_role;
grant execute on function private.save_magazine_link(text,text,text,text,text),public.save_magazine_link(text,text,text,text,text),
  private.withdraw_magazine_link(uuid,text),public.withdraw_magazine_link(uuid,text),
  private.staff_magazine_links(text,integer),public.staff_magazine_links(text,integer) to authenticated;
grant execute on function private.resolve_magazine_link(text,text),public.resolve_magazine_link(text,text) to anon,authenticated;

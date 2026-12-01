-- Use the website's supported languages and reserve independent space for the
-- selected locale and English fallback. Keep the existing account limit.
create or replace function private.assistant_sources(p_market text,p_locale text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if private.app_user_id() is null then
    raise exception 'Sign in required' using errcode='42501';
  end if;
  if p_market is null or p_market not in ('PH','SG','MY')
    or p_locale is null or p_locale not in ('en','fil','ms','zh-CN') then
    raise exception 'Invalid market or language' using errcode='22023';
  end if;
  perform private.check_rate('assistant',12,60);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',s.id,'title',s.title,'text',s.body,'url','/reference/'||s.id::text,
      'approvedAt',s.approved_at,'locale',s.locale
    ) order by (s.locale=p_locale) desc,(s.market is not null) desc,s.slug)
    from (
      select * from (
        select id,title,body,approved_at,locale,market,slug,
          row_number() over (partition by locale order by (market is not null) desc,slug) as position
        from public.content_entries
        where kind='page' and slug like 'assistant-%' and status='published'
          and (market=p_market or market is null) and locale in (p_locale,'en')
          and approved_at is not null and approved_at<=now()
          and (publish_at is null or publish_at<=now())
          and (unpublish_at is null or unpublish_at>now())
      ) ranked where position<=case when p_locale='en' then 100 else 50 end
    ) s
  ),'[]'::jsonb);
end $$;

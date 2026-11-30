-- The Supabase project owner registers the exact Auth issuer for an
-- isolated environment. Browser and service API roles cannot change it.
create table private.native_auth_issuers (
  issuer text primary key check(issuer ~ '^https://[a-z0-9]{20}[.]supabase[.]co/auth/v1$'),
  approved_at timestamptz not null default clock_timestamp()
);
alter table private.native_auth_issuers enable row level security;
revoke all on private.native_auth_issuers from public,anon,authenticated,service_role;
insert into private.native_auth_issuers(issuer)
  values('https://skiimthwadramxdzhgoy.supabase.co/auth/v1');

create or replace function private.app_user_id()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare
  claims jsonb:=auth.jwt();
  v_subject text:=claims->>'sub';
  issuer text:=claims->>'iss';
  result uuid;
begin
  if v_subject ~ '^user_[A-Za-z0-9]+$' then
    select user_id into result from private.clerk_identities
      where clerk_identities.issuer=claims->>'iss' and subject=v_subject and disabled_at is null;
    return result;
  end if;
  if v_subject ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (issuer is null or issuer in ('http://127.0.0.1:54321/auth/v1','http://localhost:54321/auth/v1')
      or exists(select 1 from private.native_auth_issuers a where a.issuer=claims->>'iss')) then
    select id into result from public.app_users where auth_user_id=v_subject::uuid;
  end if;
  return result;
end $$;

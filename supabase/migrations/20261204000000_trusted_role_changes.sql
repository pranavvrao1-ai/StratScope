-- Allow role changes from trusted, direct database connections.
--
-- The original guard rejected every role change unless auth.uid() was an admin.
-- A direct connection (SQL editor, `psql`, the build-time migration runner) has
-- no auth.uid(), so the documented "make me admin" statement could never run.
--
-- PostgREST always sets request.jwt.claims (role anon / authenticated /
-- service_role) on API requests. A direct connection leaves it unset. So:
--   * API request as anon/authenticated → must be an admin (unchanged).
--   * API request as service_role       → trusted (server-only key).
--   * Direct database connection         → trusted (requires the DB password).

create or replace function public.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := nullif(current_setting('request.jwt.claims', true), '');
  api_role text := case when claims is null then null else claims::jsonb ->> 'role' end;
begin
  if new.role is distinct from old.role
     and api_role is not null
     and api_role <> 'service_role'
     and not public.is_admin() then
    raise exception 'Only administrators can change roles';
  end if;
  return new;
end;
$$;

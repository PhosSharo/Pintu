-- 1. Ensure tenant_id is populated BEFORE events_enforce_creation runs
-- (PostgreSQL executes BEFORE triggers alphabetically by trigger name).
drop trigger if exists events_fill_tenant on public.events;
drop trigger if exists events_01_fill_tenant on public.events;

create trigger events_01_fill_tenant
  before insert on public.events
  for each row execute function public.fill_event_tenant();

-- 2. Allow INSERT ... RETURNING on public.events for customer_admin without
-- failing on STABLE can_access_event(id) snapshot visibility.
drop policy if exists events_select on public.events;

create policy events_select on public.events
  for select to authenticated
  using (
    (public.is_tenant_admin() and tenant_id = public.jwt_tenant_id())
    or public.can_access_event(id)
  );

-- 3. Ensure DELETE events on rooms carry full old row so Realtime event_id filter matches.
alter table public.rooms replica identity full;

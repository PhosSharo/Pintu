-- =============================================================================
-- NERO Studio · Riwayat Versi Undangan (`public.invitation_revisions`)
-- =============================================================================
-- Idempotent migration implementing:
--   1. `public.invitation_revisions` table storing JSONB config snapshots per event
--      with cascading delete on `public.events(id)`.
--   2. Composite index `(event_id, created_at desc, id desc)` for fast history
--      lookups, foreign-key cascade deletes, and retention trimming.
--   3. Row Level Security matching existing Superadmin, WO Admin (`customer_admin`),
--      and active Couple Portal event edit permissions.
--   4. Lightweight AFTER INSERT trigger keeping only the latest 15 revisions per
--      `event_id` so the table stays lean automatically.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. TABLE & CONSTRAINTS
-- ---------------------------------------------------------------------------
create table if not exists public.invitation_revisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  config_snapshot jsonb not null,
  label text not null default 'Simpanan manual',
  created_by text,
  created_at timestamptz not null default now()
);

do $$
begin
  alter table public.invitation_revisions
    add constraint invitation_revisions_config_object_check
    check (jsonb_typeof(config_snapshot) = 'object');
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.invitation_revisions
    add constraint invitation_revisions_label_length_check
    check (char_length(btrim(label)) between 1 and 120);
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- 2. INDEX (FK + RECENT-FIRST LOOKUP)
-- ---------------------------------------------------------------------------
create index if not exists invitation_revisions_event_created_idx
  on public.invitation_revisions (event_id, created_at desc, id desc);

-- ---------------------------------------------------------------------------
-- 3. KEEP LATEST 15 REVISIONS PER EVENT (TRIGGER)
-- ---------------------------------------------------------------------------
create or replace function public.trim_invitation_revisions()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.invitation_revisions
  where id in (
    select id
    from public.invitation_revisions
    where event_id = new.event_id
    order by created_at desc, id desc
    offset 15
  );
  return new;
end;
$$;

revoke execute on function public.trim_invitation_revisions() from public, anon, authenticated;

drop trigger if exists trg_trim_invitation_revisions on public.invitation_revisions;
create trigger trg_trim_invitation_revisions
  after insert on public.invitation_revisions
  for each row
  execute function public.trim_invitation_revisions();

-- ---------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY & PRIVILEGES
-- ---------------------------------------------------------------------------
alter table public.invitation_revisions enable row level security;

revoke all on public.invitation_revisions from public, anon;
grant select, insert, delete on public.invitation_revisions to authenticated;

drop policy if exists invitation_revisions_select on public.invitation_revisions;
create policy invitation_revisions_select on public.invitation_revisions
  for select to authenticated
  using (
    (select public.is_superadmin())
    or ((select public.is_tenant_admin()) and public.can_access_event(event_id))
    or public.is_event_couple(event_id)
  );

drop policy if exists invitation_revisions_insert on public.invitation_revisions;
create policy invitation_revisions_insert on public.invitation_revisions
  for insert to authenticated
  with check (
    (select public.is_superadmin())
    or ((select public.is_tenant_admin()) and public.can_access_event(event_id))
    or public.is_event_couple(event_id)
  );

drop policy if exists invitation_revisions_delete on public.invitation_revisions;
create policy invitation_revisions_delete on public.invitation_revisions
  for delete to authenticated
  using ((select public.is_superadmin()));

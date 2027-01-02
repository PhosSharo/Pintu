-- =============================================================================
-- NERO · Production Performance Indexes (1,500-Guest Ballroom Scale)
-- =============================================================================
-- Idempotent migration ensuring hot-path B-tree & unique indexes exist for:
--   1. public.events(slug) — unique lookup for vanity subdomain & invitation routes
--   2. public.guests(invite_token) — unique lookup for QR pass & public invitation
--      (schema column name is `invite_token`)
--   3. public.guests(event_id, checked_in_at desc) — check-in status & Layar Sapa
--   4. public.arrivals(event_id, arrived_at desc) — recent arrival sync on Layar Sapa
--   5. public.event_wishes(event_id, created_at desc) — paginated wishes & moderation
--      (schema table name is `event_wishes`)
--   6. public.album_photos(event_id, created_at desc) — paginated Live Wedding Album
-- =============================================================================

-- 1. events(slug) — case-insensitive uniqueness + direct equality index scan
create unique index if not exists events_slug_unique
  on public.events (lower(btrim(slug)))
  where slug is not null and btrim(slug) <> '';

create unique index if not exists events_slug_exact_unique
  on public.events (slug)
  where slug is not null and slug <> '';

-- 2. guests(invite_token) — unique O(log n) lookup for QR scans & public invitations
create unique index if not exists guests_invite_token_unique
  on public.guests (invite_token)
  where invite_token is not null;

-- 3. guests(event_id, checked_in_at desc) — equality on event_id, range/order on checked_in_at
create index if not exists guests_event_checked_in_at_idx
  on public.guests (event_id, checked_in_at desc);

-- 4. arrivals(event_id, arrived_at desc) — Layar Sapa recent arrivals & check-in feed
create index if not exists arrivals_event_arrived_at_idx
  on public.arrivals (event_id, arrived_at desc);

-- 5. event_wishes(event_id, created_at desc) — chronological wishes feed & admin moderation
create index if not exists event_wishes_event_created_idx
  on public.event_wishes (event_id, created_at desc);

-- 6. album_photos(event_id, created_at desc) — chronological Live Wedding Album pagination
create index if not exists album_photos_event_created_idx
  on public.album_photos (event_id, created_at desc);

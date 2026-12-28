-- =============================================================================
-- Phase 4.3: Register Flagship Premium Template "Palembang Royal Papercut 2.5D"
-- (`palembang-papercut`)
-- =============================================================================
-- 1. Pertahankan default `public.tenants.allowed_invitation_templates` sebagai
--    Paket Basic (`ARRAY['ivory-editorial', 'keraton-noir-25d']`) agar seluruh
--    klien Basic lama maupun baru tetap berada di paket Basic.
-- 2. Daftarkan `'palembang-papercut'` pada validator terpusat
--    `public.is_valid_invitation_template(text)` sehingga otomatis diterima oleh
--    seluruh constraint tabel & RPC server:
--    - `tenants_allowed_invitation_templates_valid`
--    - `events_invitation_template_valid`
--    - `events_allowed_invitation_templates_valid`
--    - `guard_event_update()`
--    - `couple_update_invitation_studio()`
--    - `fetch_public_invitation()`
--    - `resolve_event_invitation_entitlements()`
--    - `console_set_tenant_invitation_plan()`
--    - `console_set_event_invitation_plan()`
-- =============================================================================

-- Pastikan default instansi tetap Paket Basic (2 template Basic aktif)
alter table public.tenants
  alter column allowed_invitation_templates
  set default array['ivory-editorial', 'keraton-noir-25d']::text[];

-- Perluas validator template aktif untuk mencakup Premium `palembang-papercut`
create or replace function public.is_valid_invitation_template(p_id text)
returns boolean
language sql
immutable
as $$
  select p_id in ('ivory-editorial', 'keraton-noir-25d', 'palembang-papercut')
$$;

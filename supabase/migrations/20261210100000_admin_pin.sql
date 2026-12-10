-- =============================================================================
-- PIN Admin: ganti masuk-panel lewat email/kata sandi dengan PIN 6 angka
-- =============================================================================
-- Latar belakang: kolom email + kata sandi di peramban tablet memicu autofill
-- peramban yang menyimpan/menawarkan kredensial admin ke petugas berikutnya.
-- PIN disimpan sebagai hash bcrypt (pola yang sama dengan PIN staf) dan hanya
-- diverifikasi di server; teks maupun hash tidak pernah dikirim ke klien.
--
-- Kepemilikan baris: SATU PIN Admin per instansi (tenant), berbagi di semua
-- tablet instansi itu.
--
-- `session_user_id` menunjuk AKUN BAYANGAN milik sesi PIN (pola yang sama
-- dengan akun bayangan staf di `staff-login`). Kata sandi akun asli admin tidak
-- pernah disentuh — jika tidak, masuk-lewat-email untuk memulihkan PIN justru
-- akan ikut mati. `created_by` hanya jejak siapa admin yang menetapkan PIN.

create table if not exists public.admin_pins (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  pin_hash text not null,
  session_user_id uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'admin_pins_touch') then
    create trigger admin_pins_touch before update on public.admin_pins
      for each row execute function public.touch_updated_at();
  end if;
end $$;

-- Tabel ini tidak pernah dibaca klien. Hanya fungsi definer / service_role.
alter table public.admin_pins enable row level security;
revoke all on public.admin_pins from anon, authenticated;

-- ------------------------------------------------------------------ STATUS
-- Boolean saja: layar staf perlu tahu apakah PIN Admin sudah diatur, tanpa
-- pernah melihat hash, sidik waktu, atau akun pemiliknya.
create or replace function public.admin_pin_is_set()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.admin_pins where tenant_id = public.jwt_tenant_id()
  )
$$;

grant execute on function public.admin_pin_is_set() to authenticated;

-- ------------------------------------------------------------------- ATUR
-- Admin-only, tepat 6 angka. Menimpa PIN lama di instansi yang sama.
--
-- `p_pin` sudah dibersihkan klien dari angka non-numerik; di sini hanya regex
-- yang menentukan — klien tidak pernah mengirim hash.
create or replace function public.set_admin_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_uid uuid := auth.uid();
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengatur PIN Admin.' using errcode = 'P0001';
  end if;
  if v_tenant is null or v_uid is null then
    raise exception 'Sesi admin tidak valid. Masuk kembali.' using errcode = 'P0001';
  end if;
  if p_pin !~ '^\d{6}$' then
    raise exception 'PIN Admin harus tepat 6 angka.' using errcode = 'P0001';
  end if;

  insert into public.admin_pins (tenant_id, pin_hash, created_by)
  values (v_tenant, public.hash_pin(p_pin), v_uid)
  on conflict (tenant_id) do update
    set pin_hash = excluded.pin_hash,
        created_by = excluded.created_by,
        failed_attempts = 0,
        locked_until = null;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_name, actor_role, action, target_type, summary)
  select v_tenant, e.id, v_uid, 'Admin', public.jwt_role(), 'set_admin_pin', 'system',
         'Mengatur PIN Admin'
  from (
    select id from public.events
    where tenant_id = v_tenant
    order by (status = 'aktif') desc, created_at desc
    limit 1
  ) e;

  return jsonb_build_object('is_set', true);
end;
$$;

grant execute on function public.set_admin_pin(text) to authenticated;

-- -------------------------------------------------------------- VERIFIKASI
-- Dipanggil HANYA oleh Edge Function `admin-pin-login` dengan service_role:
-- petugas yang sedang memegang tablet tidak boleh menebak lewat API langsung.
-- Setelah 5 percobaan salah, verifikasi terkunci 30 detik (disimpan di server).
create or replace function public.verify_admin_pin(p_tenant_id uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_row public.admin_pins%rowtype;
  v_max_attempts constant integer := 5;
  v_cooldown constant interval := interval '30 seconds';
  v_attempts integer;
begin
  if p_tenant_id is null then
    return jsonb_build_object('status', 'invalid_tenant', 'message', 'Instansi tidak valid.');
  end if;
  if p_pin !~ '^\d{6}$' then
    return jsonb_build_object('status', 'invalid_format', 'message', 'PIN Admin harus tepat 6 angka.');
  end if;

  select * into v_row from public.admin_pins where tenant_id = p_tenant_id;
  if not found then
    return jsonb_build_object('status', 'not_set', 'message', 'PIN Admin belum diatur untuk instansi ini.');
  end if;

  if v_row.locked_until is not null and v_row.locked_until > now() then
    return jsonb_build_object(
      'status', 'locked',
      'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
      'locked_for_seconds', ceil(extract(epoch from (v_row.locked_until - now())))::integer
    );
  end if;

  if not public.verify_pin_hash(p_pin, v_row.pin_hash) then
    -- Kunci yang sudah kedaluwarsa memulai hitungan baru, bukan menumpuk.
    v_attempts := case
      when v_row.locked_until is not null and v_row.locked_until <= now() then 1
      else v_row.failed_attempts + 1
    end;

    update public.admin_pins
    set failed_attempts = v_attempts,
        locked_until = case when v_attempts >= v_max_attempts then now() + v_cooldown else null end
    where tenant_id = p_tenant_id;

    if v_attempts >= v_max_attempts then
      return jsonb_build_object(
        'status', 'locked',
        'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
        'locked_for_seconds', ceil(extract(epoch from v_cooldown))::integer
      );
    end if;

    return jsonb_build_object(
      'status', 'invalid',
      'message', 'PIN Admin tidak dikenali.',
      'attempts_left', v_max_attempts - v_attempts
    );
  end if;

  update public.admin_pins set failed_attempts = 0, locked_until = null
  where tenant_id = p_tenant_id;

  return jsonb_build_object(
    'status', 'ok',
    'tenant_id', v_row.tenant_id,
    'session_user_id', v_row.session_user_id
  );
end;
$$;

-- Hanya service_role. Grant bawaan Supabase untuk fungsi `public` dicabut dulu.
revoke all on function public.verify_admin_pin(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_admin_pin(uuid, text) to service_role;

-- =============================================================================
-- Phase 4.2: Realign Basic Invitation Templates & Retire Sage Botanika
-- =============================================================================
-- 1. Reclassify `ivory-editorial` (Ivory Editorial) & `keraton-noir-25d`
--    (Keraton Royal) as the 2 active Basic templates.
-- 2. Retire `sage-botanika` cleanly:
--    - Migrate existing `events.invitation_template = 'sage-botanika'` to
--      `'ivory-editorial'`.
--    - Replace `'sage-botanika'` with `'keraton-noir-25d'` inside existing
--      `tenants.allowed_invitation_templates` and
--      `events.allowed_invitation_templates` arrays (deduplicated).
-- 3. Update `public.tenants.allowed_invitation_templates` default to
--    `ARRAY['ivory-editorial', 'keraton-noir-25d']`.
-- 4. Update template validator & server-side fallback functions so legacy
--    `'sage-botanika'` references resolve safely to `'ivory-editorial'`.
-- =============================================================================

-- 1. Migrasi baris lama sebelum memperketat daftar template aktif
update public.events
set invitation_template = 'ivory-editorial'
where invitation_template = 'sage-botanika';

update public.tenants
set allowed_invitation_templates = coalesce(
  (
    select array_agg(
      distinct mapped
      order by
        case mapped
          when 'ivory-editorial' then 1
          when 'keraton-noir-25d' then 2
          else 3
        end
    )
    from (
      select
        case
          when item = 'sage-botanika' then 'keraton-noir-25d'
          else item
        end as mapped
      from unnest(allowed_invitation_templates) as item
    ) s
    where mapped in ('ivory-editorial', 'keraton-noir-25d')
  ),
  array['ivory-editorial', 'keraton-noir-25d']::text[]
)
where 'sage-botanika' = any(allowed_invitation_templates);

update public.events
set allowed_invitation_templates = coalesce(
  (
    select array_agg(
      distinct mapped
      order by
        case mapped
          when 'ivory-editorial' then 1
          when 'keraton-noir-25d' then 2
          else 3
        end
    )
    from (
      select
        case
          when item = 'sage-botanika' then 'keraton-noir-25d'
          else item
        end as mapped
      from unnest(allowed_invitation_templates) as item
    ) s
    where mapped in ('ivory-editorial', 'keraton-noir-25d')
  ),
  array['ivory-editorial', 'keraton-noir-25d']::text[]
)
where allowed_invitation_templates is not null
  and 'sage-botanika' = any(allowed_invitation_templates);

-- 2. Perbarui default kolom instansi
alter table public.tenants
  alter column allowed_invitation_templates
  set default array['ivory-editorial', 'keraton-noir-25d']::text[];

-- 3. Perbarui validator template aktif (2 Basic aktif; siap diperluas saat Premium rilis)
create or replace function public.is_valid_invitation_template(p_id text)
returns boolean
language sql
immutable
as $$
  select p_id in ('ivory-editorial', 'keraton-noir-25d')
$$;

-- 4. Perbarui fallback default pada resolver, guard, studio RPC, & RPC publik
create or replace function public.resolve_event_invitation_entitlements(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_allowed text[];
  v_max_inv integer;
  v_max_alb integer;
  v_video text;
  v_effective_template text;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found then
    return null;
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_max_inv := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);
  v_max_alb := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);
  v_video := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');
  v_effective_template := case
    when public.is_valid_invitation_template(v_event.invitation_template) then v_event.invitation_template
    else 'ivory-editorial'
  end;

  return jsonb_build_object(
    'event_id', v_event.id,
    'invitation_template', v_effective_template,
    'allowed_invitation_templates', to_jsonb(v_allowed),
    'max_invitation_photos', v_max_inv,
    'max_album_photos', v_max_alb,
    'invitation_video_mode', v_video,
    'overrides', jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
      'max_invitation_photos', v_event.max_invitation_photos,
      'max_album_photos', v_event.max_album_photos,
      'invitation_video_mode', v_event.invitation_video_mode
    ),
    'tenant_defaults', jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(coalesce(v_tenant.allowed_invitation_templates, array['ivory-editorial', 'keraton-noir-25d']::text[])),
      'max_invitation_photos', coalesce(v_tenant.max_invitation_photos, 8),
      'max_album_photos', coalesce(v_tenant.max_album_photos, 150),
      'invitation_video_mode', coalesce(v_tenant.invitation_video_mode, 'embed')
    )
  );
end;
$$;

create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
declare
  v_tenant public.tenants%rowtype;
  v_allowed text[];
  v_max_photos integer;
  v_video_mode text;
  v_photo_count integer;
  v_new_video_uploaded text;
  v_old_video_uploaded text;
  v_new_video_embed text;
  v_old_video_embed text;
begin
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_tenant_admin() then
    if (new.wa_blast_quota, new.wa_blast_used)
       is distinct from (old.wa_blast_quota, old.wa_blast_used) then
      raise exception 'Kuota Blast WA hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
    end if;

    if (
      new.allowed_invitation_templates,
      new.max_invitation_photos,
      new.max_album_photos,
      new.invitation_video_mode
    ) is distinct from (
      old.allowed_invitation_templates,
      old.max_invitation_photos,
      old.max_album_photos,
      old.invitation_video_mode
    ) then
      raise exception 'Paket template undangan dan kuota media hanya dapat diubah oleh Superadmin.' using errcode = 'P0001';
    end if;

    -- Validasi template & kuota media ketika admin mengubah studio undangan
    if (new.invitation_template, new.invitation_config)
       is distinct from (old.invitation_template, old.invitation_config) then
      select * into v_tenant from public.tenants where id = new.tenant_id;

      v_allowed := coalesce(
        new.allowed_invitation_templates,
        v_tenant.allowed_invitation_templates,
        array['ivory-editorial', 'keraton-noir-25d']::text[]
      );
      v_max_photos := coalesce(new.max_invitation_photos, v_tenant.max_invitation_photos, 8);
      v_video_mode := coalesce(new.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

      if new.invitation_template is distinct from old.invitation_template
         and not (new.invitation_template = any(v_allowed)) then
        raise exception 'Template undangan yang dipilih belum termasuk dalam paket aktif acara ini.' using errcode = 'P0001';
      end if;

      v_photo_count := public.count_invitation_config_photos(new.invitation_config);
      if v_photo_count > v_max_photos then
        raise exception 'Jumlah foto galeri undangan (% foto) melebihi batas paket (% foto).', v_photo_count, v_max_photos
          using errcode = 'P0001';
      end if;

      v_new_video_uploaded := nullif(btrim(coalesce(new.invitation_config->'video'->>'uploadedUrl', '')), '');
      v_old_video_uploaded := nullif(btrim(coalesce(old.invitation_config->'video'->>'uploadedUrl', '')), '');
      if v_new_video_uploaded is not null
         and v_new_video_uploaded is distinct from v_old_video_uploaded
         and v_video_mode <> 'embed_and_upload' then
        raise exception 'Unggah video langsung belum diaktifkan pada paket acara ini.' using errcode = 'P0001';
      end if;

      v_new_video_embed := nullif(btrim(coalesce(new.invitation_config->'video'->>'embedUrl', '')), '');
      v_old_video_embed := nullif(btrim(coalesce(old.invitation_config->'video'->>'embedUrl', '')), '');
      if v_new_video_embed is not null
         and v_new_video_embed is distinct from v_old_video_embed
         and v_video_mode = 'none' then
        raise exception 'Fitur video undangan sedang dinonaktifkan pada paket acara ini.' using errcode = 'P0001';
      end if;
    end if;

    return new;
  end if;

  if (
    new.name,
    new.date,
    new.type,
    new.status,
    new.module_flags,
    new.event_code,
    new.slug,
    new.portal_slug,
    new.invitation_template,
    new.allowed_invitation_templates,
    new.max_invitation_photos,
    new.max_album_photos,
    new.invitation_video_mode,
    new.invitation_config,
    new.wa_invite_template,
    new.wa_blast_quota,
    new.wa_blast_used,
    new.welcome_backdrop_urls,
    new.welcome_slideshow_seconds
  ) is distinct from (
    old.name,
    old.date,
    old.type,
    old.status,
    old.module_flags,
    old.event_code,
    old.slug,
    old.portal_slug,
    old.invitation_template,
    old.allowed_invitation_templates,
    old.max_invitation_photos,
    old.max_album_photos,
    old.invitation_video_mode,
    old.invitation_config,
    old.wa_invite_template,
    old.wa_blast_quota,
    old.wa_blast_used,
    old.welcome_backdrop_urls,
    old.welcome_slideshow_seconds
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function public.couple_update_invitation_studio(
  p_event_id uuid,
  p_invitation_template text,
  p_invitation_config jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_template text := btrim(coalesce(p_invitation_template, ''));
  v_config jsonb := coalesce(p_invitation_config, '{}'::jsonb);
  v_allowed text[];
  v_max_photos integer;
  v_video_mode text;
  v_photo_count integer;
  v_new_video_uploaded text;
  v_old_video_uploaded text;
  v_new_video_embed text;
  v_old_video_embed text;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  if not (
    public.is_superadmin()
    or public.is_event_couple(p_event_id)
    or (public.is_tenant_admin() and public.can_access_event(p_event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Anda tidak memiliki izin mengubah undangan acara ini.');
  end if;

  if jsonb_typeof(v_config) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_config', 'message', 'Format konfigurasi undangan tidak valid.');
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

  if v_template = '' then
    v_template := v_event.invitation_template;
  end if;
  if v_template = 'sage-botanika' then
    v_template := 'ivory-editorial';
  end if;

  if not public.is_valid_invitation_template(v_template) then
    return jsonb_build_object('ok', false, 'error', 'template_tidak_valid', 'message', 'Template undangan tidak dikenali.');
  end if;

  if not (v_template = any(v_allowed)) then
    return jsonb_build_object(
      'ok', false,
      'error', 'template_terkunci',
      'message', 'Template undangan ini belum termasuk dalam paket aktif acara Anda. Hubungi WO atau tingkatkan paket.'
    );
  end if;

  v_photo_count := public.count_invitation_config_photos(v_config);
  if v_photo_count > v_max_photos then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_foto_penuh',
      'message', format('Jumlah foto galeri (%s foto) melebihi batas paket (%s foto).', v_photo_count, v_max_photos),
      'max_invitation_photos', v_max_photos
    );
  end if;

  v_new_video_uploaded := nullif(btrim(coalesce(v_config->'video'->>'uploadedUrl', '')), '');
  v_old_video_uploaded := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'uploadedUrl', '')), '');
  if v_new_video_uploaded is not null
     and v_new_video_uploaded is distinct from v_old_video_uploaded
     and v_video_mode <> 'embed_and_upload' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_upload_terkunci',
      'message', 'Unggah video langsung belum diaktifkan pada paket acara ini.'
    );
  end if;

  v_new_video_embed := nullif(btrim(coalesce(v_config->'video'->>'embedUrl', '')), '');
  v_old_video_embed := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'embedUrl', '')), '');
  if v_new_video_embed is not null
     and v_new_video_embed is distinct from v_old_video_embed
     and v_video_mode = 'none' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_nonaktif',
      'message', 'Fitur video undangan sedang dinonaktifkan pada paket acara ini.'
    );
  end if;

  update public.events
  set
    invitation_template = v_template,
    invitation_config = v_config,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  return jsonb_build_object(
    'ok', true,
    'invitation_template', v_event.invitation_template,
    'invitation_config', v_event.invitation_config,
    'updated_at', v_event.updated_at
  );
end;
$$;

create or replace function public.fetch_public_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_table_name text;
  v_album_slug text := null;
  v_allowed text[];
  v_requested_template text;
  v_effective_template text;
  v_video_mode text;
  v_max_photos integer;
begin
  select * into v_guest
  from public.guests g
  where g.invite_token = btrim(p_token)
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return null;
  end if;

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);

  v_requested_template := case
    when v_event.invitation_template = 'sage-botanika' then 'ivory-editorial'
    else v_event.invitation_template
  end;

  if public.is_valid_invitation_template(v_requested_template)
     and (v_requested_template = any(v_allowed)) then
    v_effective_template := v_requested_template;
  elsif coalesce(array_length(v_allowed, 1), 0) > 0 then
    v_effective_template := v_allowed[1];
  else
    v_effective_template := 'ivory-editorial';
  end if;

  if v_guest.table_id is not null then
    select t.name into v_table_name from public.seat_tables t where t.id = v_guest.table_id;
  end if;

  if coalesce((v_event.module_flags->>'album')::boolean, false) then
    select nullif(btrim(c.slug), '') into v_album_slug
    from public.album_configs c
    where c.event_id = v_event.id
    limit 1;
  end if;

  return jsonb_build_object(
    'guest', jsonb_build_object(
      'id', v_guest.id,
      'title', v_guest.title,
      'name', v_guest.name,
      'people_invited', v_guest.people_invited,
      'invite_token', v_guest.invite_token,
      'rsvp_status', v_guest.rsvp_status,
      'rsvp_pax', v_guest.rsvp_pax,
      'rsvp_note', v_guest.rsvp_note,
      'rsvp_at', v_guest.rsvp_at,
      'table_name', v_table_name
    ),
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.name,
      'date', v_event.date,
      'invitation_template', v_effective_template,
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'invitation_video_mode', v_video_mode,
      'max_invitation_photos', v_max_photos,
      'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

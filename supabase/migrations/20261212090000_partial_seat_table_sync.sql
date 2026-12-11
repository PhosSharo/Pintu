-- Penempatan PARSIAL antar meja (mis. 2 dari 3 orang dipindah dari Meja 2 ke Meja 3)
-- membutuhkan `guests.table_id` yang tidak saling menimpa.
--
-- Sebelumnya `sync_guest_table` memilih kursi dengan label terkecil. Karena label
-- mengikuti nama meja ("Meja 2-1" < "Meja 3-1"), tamu yang kursinya kini tersebar
-- di dua meja selalu ditautkan kembali ke meja asal — Meja 3 tampak kosong.
--
-- Sekarang meja dengan dudukan TERBANYAK yang dipakai (seri diputus oleh label),
-- sehingga meja yang menampung rombongan lebih besar menjadi meja utama tamu.
create or replace function public.sync_guest_table(p_guest_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_table uuid;
begin
  select c.table_id
  into v_table
  from public.chair_occupancy o
  join public.chairs c on c.id = o.chair_id
  where o.guest_id = p_guest_id
  group by c.table_id
  order by count(*) desc, min(c.label)
  limit 1;

  update public.guests
  set table_id = v_table
  where id = p_guest_id
    and table_id is distinct from v_table;
end;
$$;

-- Saat menempatkan dudukan, meja utama tamu dihitung ulang dari SELURUH kursinya
-- (bukan sekadar `p_table_id`), agar pemindahan sebagian tidak memindahkan
-- tautan meja tamu yang masih duduk di meja asal.
create or replace function public.apply_seat_assignments(
  p_guest_id uuid,
  p_entries jsonb,
  p_table_id uuid default null,
  p_release_guest boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_entry jsonb;
  v_chair uuid;
  v_slot integer;
  v_state public.seated_state;
  v_inserted integer;
  v_kept uuid[] := '{}';
begin
  if not public.has_role_at_least('usher') then
    raise exception 'Hanya Usher yang dapat menempatkan tamu ke kursi.' using errcode = 'P0001';
  end if;

  select * into v_guest from public.guests where id = p_guest_id for update;
  if not found or not public.can_access_event(v_guest.event_id) then
    raise exception 'Tamu tidak ditemukan.' using errcode = 'P0001';
  end if;

  if p_release_guest then
    delete from public.chair_occupancy where guest_id = p_guest_id;
  end if;

  for v_entry in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb))
  loop
    v_chair := (v_entry ->> 'chair_id')::uuid;
    v_slot := coalesce((v_entry ->> 'slot_index')::integer, 0);
    v_state := coalesce(nullif(v_entry ->> 'seated_state', ''), 'untracked')::public.seated_state;

    if not exists (
      select 1 from public.chairs c
      where c.id = v_chair and c.event_id = v_guest.event_id
    ) then
      raise exception 'Kursi tidak ditemukan pada acara ini.' using errcode = 'P0001';
    end if;

    insert into public.chair_occupancy (
      tenant_id, event_id, chair_id, slot_index, guest_id, seated_state, seated_updated_at
    ) values (
      v_guest.tenant_id, v_guest.event_id, v_chair, v_slot, p_guest_id, v_state,
      case when v_state = 'untracked' then null else now() end
    )
    on conflict (chair_id, slot_index) do nothing;

    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      raise exception 'KURSI_TERISI' using errcode = 'P0001';
    end if;
    v_kept := array_append(v_kept, v_chair);
  end loop;

  -- `p_table_id` hanya dipakai untuk tamu yang belum punya kursi sama sekali
  -- (mis. penempatan lewat formulir). Bila sudah ada kursi, meja utama dihitung
  -- dari dudukan fisik agar pembagian rombongan antar meja tetap konsisten.
  if coalesce(array_length(v_kept, 1), 0) = 0 then
    update public.guests
    set table_id = p_table_id,
        updated_at = now()
    where id = p_guest_id;
  else
    update public.guests
    set table_id = (
          select c.table_id
          from public.chair_occupancy o
          join public.chairs c on c.id = o.chair_id
          where o.guest_id = p_guest_id
          group by c.table_id
          order by count(*) desc, min(c.label)
          limit 1
        ),
        updated_at = now()
    where id = p_guest_id;
  end if;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_guest.tenant_id, v_guest.event_id, auth.uid(), public.jwt_role(),
          'assign_seats', 'guest', p_guest_id,
          format('Menempatkan %s ke %s kursi', v_guest.name, coalesce(array_length(v_kept, 1), 0)));

  return jsonb_build_object('status', 'ok', 'chair_ids', to_jsonb(v_kept));
end;
$$;

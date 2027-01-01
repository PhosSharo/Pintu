import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  Pencil,
  Play,
  Plus,
  Printer,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react'
import {
  deleteRundownItem,
  reorderRundownItems,
  resetRundownStatuses,
  saveRundownItem,
  setRundownStatus,
  useEvent,
  useEventId,
  useFloorBlocks,
  useRooms,
  useRundownItems,
  type RundownInput,
  type RundownItem,
  type RundownRoleTarget,
  type RundownStatus,
} from '../data/repository'
import { roleLabel, useSession } from '../lib/session'
import { useCan } from '../lib/permissions'
import { formatDate } from '../lib/guests'
import {
  EmptyState,
  Modal,
  SearchBar,
  SelectDropdown,
  useToast,
} from '../components/ui'

type TeamFilter = 'semua' | 'registration' | 'usher' | 'penting'
type StatusFilter = 'all' | RundownStatus

interface SessionPreset {
  label: string
  title: string
  durationMins: number
  pic: string
  location: string
  roleTarget: RundownRoleTarget
  isImportant: boolean
  notes: string
}

const SESSION_PRESETS: SessionPreset[] = [
  {
    label: 'Briefing Tim',
    title: 'Briefing Akhir & Pengecekan Kesiapan Tim',
    durationMins: 30,
    pic: 'Koordinator EO',
    location: 'Area Utama',
    roleTarget: 'semua',
    isImportant: false,
    notes: 'Pastikan seluruh petugas Registrasi dan Usher siap di posisi masing-masing.',
  },
  {
    label: 'Buka Registrasi',
    title: 'Pembukaan Meja Registrasi & Penyambutan Tamu',
    durationMins: 45,
    pic: 'Tim Registrasi & Usher Pintu',
    location: 'Pintu Masuk',
    roleTarget: 'registration',
    isImportant: true,
    notes: 'Mulai pencatatan kehadiran tamu di pintu masuk dan arahkan tamu VIP ke kursi depan.',
  },
  {
    label: 'Kirab Pengantin',
    title: 'Kirab Pengantin Menuju Pelaminan',
    durationMins: 20,
    pic: 'MC, Pengantin & Usher Jalur',
    location: 'Pelaminan',
    roleTarget: 'usher',
    isImportant: true,
    notes: 'Sterilkan jalur kirab tengah 5 menit sebelum musik pengiring dimulai.',
  },
  {
    label: 'Sambutan & Doa',
    title: 'Sambutan Wakil Keluarga & Doa Bersama',
    durationMins: 20,
    pic: 'MC & Wakil Keluarga',
    location: 'Pelaminan',
    roleTarget: 'semua',
    isImportant: false,
    notes: 'Pastikan keluarga inti dan tamu VIP sudah duduk tenang sebelum acara dimulai.',
  },
  {
    label: 'Buka Prasmanan',
    title: 'Pembukaan Prasmanan & Ramah Tamah',
    durationMins: 35,
    pic: 'Katering & Usher Meja',
    location: 'Prasmanan',
    roleTarget: 'usher',
    isImportant: false,
    notes: 'Persilakan meja VIP dan keluarga terlebih dahulu menuju prasmanan secara bergiliran.',
  },
  {
    label: 'Foto VIP',
    title: 'Sesi Foto Keluarga Inti & Tamu VIP',
    durationMins: 35,
    pic: 'Fotografer & Usher VIP',
    location: 'Pelaminan',
    roleTarget: 'usher',
    isImportant: true,
    notes: 'Panggil daftar rombongan VIP secara berurutan agar antrean pelaminan tetap rapi.',
  },
  {
    label: 'Penutupan',
    title: 'Penutupan Acara & Rekapitulasi Kehadiran',
    durationMins: 30,
    pic: 'Koordinator EO & Registrasi',
    location: 'Meja Registrasi',
    roleTarget: 'registration',
    isImportant: false,
    notes: 'Unduh laporan kehadiran CSV serta simpan berkas cadangan sebelum meninggalkan lokasi.',
  },
]

const QUICK_PICS = [
  'Koordinator EO',
  'Tim Registrasi',
  'Usher Utama',
  'MC & Usher',
  'Fotografer & Usher',
  'Katering',
]

function parseTimeToMinutes(hhmm: string): number | null {
  if (!hhmm) return null
  const clean = hhmm.trim().replace('.', ':')
  const m = /^(\d{1,2}):(\d{2})$/.exec(clean)
  if (!m) return null
  const hh = parseInt(m[1], 10)
  const mm = parseInt(m[2], 10)
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  return hh * 60 + mm
}

function minutesToHHMM(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440
  const hh = Math.floor(wrapped / 60)
  const mm = wrapped % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function formatIndonesianClock(hhmm: string): string {
  if (!hhmm) return ''
  return hhmm.replace(':', '.')
}

function computeDurationLabel(startTime: string, endTime: string): string | null {
  const s = parseTimeToMinutes(startTime)
  const e = parseTimeToMinutes(endTime)
  if (s === null || e === null) return null
  let diff = e - s
  if (diff < 0) diff += 1440
  if (diff === 0) return null
  if (diff < 60) return `${diff} mnt`
  const h = Math.floor(diff / 60)
  const m = diff % 60
  return m === 0 ? `${h} jam` : `${h} j ${m} mnt`
}

function roleTargetLabel(target: RundownRoleTarget): string {
  if (target === 'registration') return 'Meja Registrasi'
  if (target === 'usher') return 'Usher'
  return 'Semua Tim'
}

function statusLabel(status: RundownStatus): string {
  if (status === 'berlangsung') return 'Sedang Berlangsung'
  if (status === 'selesai') return 'Selesai'
  return 'Belum Mulai'
}

function nowClockLabel(): string {
  return new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function matchesRundownText(item: RundownItem, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const haystack = `${item.startTime} ${formatIndonesianClock(item.startTime)} ${item.endTime} ${formatIndonesianClock(item.endTime)} ${item.title} ${item.pic} ${item.location} ${item.notes} ${roleTargetLabel(item.roleTarget)}`.toLowerCase()
  return q.split(/\s+/).every((token) => haystack.includes(token))
}

/** Urutan baru setelah sesi digeser satu langkah. */
function reorderList(
  items: RundownItem[],
  id: string,
  direction: 'up' | 'down',
): { id: string; sortOrder: number }[] {
  const sorted = items.slice()
  const index = sorted.findIndex((x) => x.id === id)
  const target = direction === 'up' ? index - 1 : index + 1
  if (index < 0 || target < 0 || target >= sorted.length) return []
  const [moved] = sorted.splice(index, 1)
  sorted.splice(target, 0, moved)
  return sorted.map((item, order) => ({ id: item.id, sortOrder: order }))
}

export default function RundownScreen() {
  const event = useEvent()
  const eventId = useEventId()
  const items = useRundownItems()
  const blocks = useFloorBlocks()
  const rooms = useRooms()
  const session = useSession()
  const toast = useToast()

  const canManage = useCan('manage_rundown')
  // Rundown hanya mengenal dua tim lapangan; admin dianggap mencakup keduanya.
  const activeRole: 'registration' | 'usher' | null =
    session?.role === 'registration' || session?.role === 'usher' ? session.role : null

  const [query, setQuery] = useState('')
  const [teamFilter, setTeamFilter] = useState<TeamFilter>('semua')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [clockText, setClockText] = useState(nowClockLabel)

  // Mode panel editor kanan (null = tertutup, 'new' = tambah baru, RundownItem = ubah sesi)
  const [editorState, setEditorState] = useState<{ mode: 'new' } | { mode: 'edit'; item: RundownItem } | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmResetStatus, setConfirmResetStatus] = useState(false)

  useEffect(() => {
    const id = window.setInterval(() => setClockText(nowClockLabel()), 20_000)
    return () => window.clearInterval(id)
  }, [])

  const stats = useMemo(() => {
    let selesai = 0
    let berlangsung: RundownItem | null = null
    let berikutnya: RundownItem | null = null
    let penting = 0
    let regisCount = 0
    let usherCount = 0

    for (const it of items) {
      if (it.status === 'selesai') selesai++
      else if (it.status === 'berlangsung' && !berlangsung) berlangsung = it
      else if (it.status === 'belum' && !berikutnya) berikutnya = it

      if (it.isImportant) penting++
      if (it.roleTarget === 'registration' || it.roleTarget === 'semua') regisCount++
      if (it.roleTarget === 'usher' || it.roleTarget === 'semua') usherCount++
    }

    // Bila sedang ada yang berlangsung, cari sesi 'belum' setelah sesi yang sedang berlangsung tersebut
    if (berlangsung) {
      const activeIdx = items.findIndex((x) => x.id === berlangsung!.id)
      const afterActive = items.slice(activeIdx + 1).find((x) => x.status === 'belum')
      if (afterActive) berikutnya = afterActive
    }

    const firstStart = items[0]?.startTime ?? ''
    const lastItem = items[items.length - 1]
    const lastEnd = lastItem ? lastItem.endTime || lastItem.startTime : ''

    return {
      total: items.length,
      selesai,
      berlangsung,
      berikutnya,
      penting,
      regisCount,
      usherCount,
      spanLabel:
        firstStart && lastEnd
          ? `${formatIndonesianClock(firstStart)} – ${formatIndonesianClock(lastEnd)}`
          : '',
    }
  }, [items])

  const locationSuggestions = useMemo(() => {
    const names = new Set<string>(['Pintu Masuk', 'Meja Registrasi', 'Pelaminan', 'Prasmanan'])
    for (const b of blocks) {
      if (b.label.trim()) names.add(b.label.trim())
    }
    for (const r of rooms) {
      if (r.name.trim()) names.add(r.name.trim())
    }
    return Array.from(names).slice(0, 8)
  }, [blocks, rooms])

  const teamFilterOptions = useMemo(
    () =>
      [
        { value: 'semua' as const, label: 'Tim' },
        { value: 'registration' as const, label: 'Meja Registrasi' },
        { value: 'usher' as const, label: 'Usher' },
        { value: 'penting' as const, label: 'Momen Kunci' },
      ] satisfies { value: TeamFilter; label: string }[],
    [],
  )

  const statusFilterOptions = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Status' },
        { value: 'belum' as const, label: 'Belum Mulai' },
        { value: 'berlangsung' as const, label: 'Sedang Berlangsung' },
        { value: 'selesai' as const, label: 'Selesai' },
      ] satisfies { value: StatusFilter; label: string }[],
    [],
  )

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (teamFilter === 'registration' && it.roleTarget !== 'registration' && it.roleTarget !== 'semua') return false
      if (teamFilter === 'usher' && it.roleTarget !== 'usher' && it.roleTarget !== 'semua') return false
      if (teamFilter === 'penting' && !it.isImportant) return false
      if (statusFilter !== 'all' && it.status !== statusFilter) return false
      if (query && !matchesRundownText(it, query)) {
        return false
      }
      return true
    })
  }, [items, teamFilter, statusFilter, query])

  const suggestedNextStartTime = useMemo(() => {
    if (items.length === 0) return '18:00'
    const last = items[items.length - 1]
    if (last.endTime) return last.endTime
    const mins = parseTimeToMinutes(last.startTime)
    return mins !== null ? minutesToHHMM(mins + 30) : '18:30'
  }, [items])

  const handleAdvanceSession = async () => {
    if (stats.berlangsung && stats.berikutnya) {
      const next = stats.berikutnya
      await setRundownStatus(eventId!, next.id, 'berlangsung')
      toast(`Lanjut ke sesi "${formatIndonesianClock(next.startTime)} ${next.title}"`)
      return
    }
    if (stats.berlangsung && !stats.berikutnya) {
      const cur = stats.berlangsung
      await setRundownStatus(eventId!, cur.id, 'selesai')
      toast(`Sesi "${cur.title}" selesai`)
      return
    }
    if (!stats.berlangsung && stats.berikutnya) {
      const next = stats.berikutnya
      await setRundownStatus(eventId!, next.id, 'berlangsung')
      toast(`Memulai sesi "${formatIndonesianClock(next.startTime)} ${next.title}"`)
    }
  }

  const progressPct = stats.total > 0 ? Math.round((stats.selesai / stats.total) * 100) : 0

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-3">
      {/* ==================== HEADER CETAK KHUSUS PRINT ==================== */}
      <div className="print-only mb-4 border-b-2 border-ink pb-3">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold text-mute">Susunan Acara Resepsi (Rundown)</p>
            <h1 className="font-display text-2xl font-bold text-ink">{event?.name ?? 'Acara'}</h1>
            <p className="text-sm text-mute">
              {event?.date ? formatDate(event.date) : 'Tanggal acara belum ditetapkan'}
              {stats.spanLabel ? ` · Pukul ${stats.spanLabel}` : ''}
            </p>
          </div>
          <div className="text-right text-xs text-mute">
            <p className="font-bold text-ink">
              Filter: {teamFilter === 'semua' ? 'Semua Tim' : teamFilter === 'penting' ? 'Momen Kunci' : teamFilter === 'registration' ? 'Meja Registrasi' : 'Usher'}
            </p>
            <p>{filteredItems.length} sesi terjadwal</p>
          </div>
        </div>

        <table className="mt-4 w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b-2 border-ink bg-subtle/60 font-bold text-ink">
              <th className="px-2.5 py-2">Waktu</th>
              <th className="px-2.5 py-2">Kegiatan & Catatan Lapangan</th>
              <th className="px-2.5 py-2">Lokasi</th>
              <th className="px-2.5 py-2">PIC & Tim</th>
              <th className="px-2.5 py-2 text-center">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map((it) => {
              const dur = computeDurationLabel(it.startTime, it.endTime)
              return (
                <tr key={it.id} className="print-row border-b border-line align-top">
                  <td className="whitespace-nowrap px-2.5 py-2 font-bold tabular-nums">
                    {formatIndonesianClock(it.startTime)}
                    {it.endTime ? ` – ${formatIndonesianClock(it.endTime)}` : ''}
                    {dur && <div className="text-[10px] font-normal text-mute">{dur}</div>}
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="font-bold text-ink">
                      {it.title}
                      {it.isImportant ? ' [Momen Kunci]' : ''}
                    </div>
                    {it.notes && <div className="mt-0.5 text-[11px] text-mute">{it.notes}</div>}
                  </td>
                  <td className="px-2.5 py-2">{it.location || '—'}</td>
                  <td className="px-2.5 py-2">
                    <div className="font-semibold">{it.pic || '—'}</div>
                    <div className="text-[10px] text-mute">{roleTargetLabel(it.roleTarget)}</div>
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2 text-center font-semibold">
                    {statusLabel(it.status)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* ==================== BANNER STATUS LANGSUNG & KEMAJUAN ==================== */}
      <section className="no-print card shrink-0 px-4 py-3 xl:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Sisi kiri: sesi yang sedang berlangsung atau berikutnya */}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                stats.berlangsung
                  ? 'bg-primary-solid text-white shadow-soft'
                  : 'bg-primary-bg text-primary-text'
              }`}
            >
              <CalendarClock size={22} aria-hidden />
            </span>

            {stats.total === 0 ? (
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-ink xl:text-xl">
                  Susunan Acara Resepsi (Rundown)
                </h2>
                <p className="truncate text-xs text-mute xl:text-sm">
                  Sinkron untuk Meja Registrasi & Usher · Susun jadwal acara resepsi dengan cepat.
                </p>
              </div>
            ) : stats.berlangsung ? (
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-solid px-2.5 py-0.5 text-xs font-extrabold text-white">
                    <span className="h-2 w-2 rounded-full bg-white" aria-hidden />
                    Sedang Berlangsung
                  </span>
                  <span className="text-xs font-extrabold tabular-nums text-primary-text xl:text-sm">
                    {formatIndonesianClock(stats.berlangsung.startTime)}
                    {stats.berlangsung.endTime ? ` – ${formatIndonesianClock(stats.berlangsung.endTime)}` : ''}
                  </span>
                  {stats.berlangsung.location && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-mute">
                      <MapPin size={13} aria-hidden /> {stats.berlangsung.location}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-display text-lg font-bold text-ink xl:text-xl">
                  {stats.berlangsung.title}
                </p>
                {stats.berikutnya && (
                  <p className="truncate text-xs text-mute">
                    Berikutnya pukul{' '}
                    <strong className="tabular-nums text-ink">
                      {formatIndonesianClock(stats.berikutnya.startTime)}
                    </strong>
                    : {stats.berikutnya.title}
                  </p>
                )}
              </div>
            ) : stats.berikutnya ? (
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold text-ink">
                    Sesi Berikutnya
                  </span>
                  <span className="text-xs font-extrabold tabular-nums text-primary-text xl:text-sm">
                    {formatIndonesianClock(stats.berikutnya.startTime)}
                    {stats.berikutnya.endTime ? ` – ${formatIndonesianClock(stats.berikutnya.endTime)}` : ''}
                  </span>
                  {stats.berikutnya.location && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-mute">
                      <MapPin size={13} aria-hidden /> {stats.berikutnya.location}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-display text-lg font-semibold text-ink xl:text-xl">
                  {stats.berikutnya.title}
                </p>
              </div>
            ) : (
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                  <CheckCircle2 size={13} aria-hidden /> Seluruh Rangkaian Selesai
                </span>
                <p className="mt-0.5 font-display text-lg font-semibold text-ink">
                  Semua {stats.total} sesi acara telah terlaksana
                </p>
              </div>
            )}
          </div>

          {/* Sisi kanan: jam lokal, progres sesi, dan tombol kendali cepat 1 ketuk */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2">
              <div className="text-right">
                <p className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-ink">
                  <Clock size={13} className="text-primary-text" aria-hidden /> Pukul {clockText}
                </p>
                {stats.total > 0 && (
                  <p className="text-[11px] font-semibold tabular-nums text-mute">
                    {stats.selesai}/{stats.total} selesai ({progressPct}%)
                  </p>
                )}
              </div>
              {stats.total > 0 && (
                <div className="h-2.5 w-20 overflow-hidden rounded-full bg-subtle" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary-solid transition-[width] duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>

            {canManage && stats.total > 0 && (stats.berlangsung || stats.berikutnya) && (
              <button
                type="button"
                onClick={() => void handleAdvanceSession()}
                className="btn-primary !min-h-[44px] !px-4 text-sm"
              >
                {stats.berlangsung && stats.berikutnya ? (
                  <>
                    <SkipForward size={17} aria-hidden /> Selesai & Lanjut
                  </>
                ) : stats.berlangsung ? (
                  <>
                    <CheckCircle2 size={17} aria-hidden /> Tandai Selesai
                  </>
                ) : (
                  <>
                    <Play size={17} aria-hidden /> Mulai Sesi
                  </>
                )}
              </button>
            )}

            {canManage && stats.total > 0 && stats.selesai > 0 && !stats.berlangsung && !stats.berikutnya && (
              <button
                type="button"
                onClick={() => setConfirmResetStatus(true)}
                className="btn-soft !min-h-[44px] !px-3.5 text-sm"
              >
                <RotateCcw size={16} aria-hidden /> Reset Status
              </button>
            )}
          </div>
        </div>

        {/* Konfirmasi inline tenang (tanpa popup) untuk Reset Status */}
        {confirmResetStatus && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn-text/35 bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
            <span>Kembalikan seluruh status sesi menjadi Belum Mulai (misalnya seusai gladi bersih)?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetStatus(false)}
                className="btn-soft !min-h-[36px] !px-3 text-xs"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await resetRundownStatuses(eventId!)
                  setConfirmResetStatus(false)
                  toast('Seluruh status sesi dikembalikan ke Belum Mulai')
                }}
                className="btn-primary !min-h-[36px] !px-3 text-xs"
              >
                Ya, Reset Status
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ==================== BAR FILTER, PENCARIAN & TOMBOL AKSI (satu baris) ==================== */}
      <section className="no-print card shrink-0 p-3">
        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <SearchBar
            compact
            className="min-w-[9rem] flex-1 shrink"
            value={query}
            onChange={setQuery}
            placeholder="Cari kegiatan, waktu, PIC…"
          />

          <SelectDropdown<StatusFilter>
            compact
            className="w-[8.5rem] shrink-0 min-w-0"
            ariaLabel="Filter status sesi"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusFilterOptions}
          />

          <SelectDropdown<TeamFilter>
            compact
            className="w-[8.5rem] shrink-0 min-w-0"
            ariaLabel="Filter tim tugas"
            value={teamFilter}
            onChange={setTeamFilter}
            options={teamFilterOptions}
          />

          {stats.total > 0 && (
            <button
              type="button"
              onClick={() => window.print()}
              title="Cetak susunan acara"
              className="btn-soft shrink-0 whitespace-nowrap !min-h-[42px] !px-3 text-xs sm:text-sm"
            >
              <Printer size={16} aria-hidden /> Cetak
            </button>
          )}

          {canManage && (
            <button
              type="button"
              onClick={() => setEditorState({ mode: 'new' })}
              className="btn-primary shrink-0 whitespace-nowrap !min-h-[42px] !px-3 text-xs sm:text-sm"
            >
              <Plus size={17} aria-hidden /> Tambah Sesi
            </button>
          )}
        </div>
      </section>

      {/* ==================== KONTEN UTAMA: GARIS WAKTU LEBAR PENUH ==================== */}
      <div className="no-print grid min-h-0 flex-1 grid-cols-1 gap-4">
        {/* GARIS WAKTU SUSUNAN ACARA (SCROLL MANDIRI) */}
        <div className="min-h-0 overflow-y-auto pr-1 [overscroll-behavior:contain]">
          {items.length === 0 ? (
            <EmptyState
              title="Belum ada susunan acara (rundown)"
              hint="Tambahkan sesi pertama, lalu pilih preset kegiatan agar pengisian lebih cepat. Rundown tersinkron untuk Meja Registrasi dan Usher."
            >
              {canManage && (
                <button type="button" onClick={() => setEditorState({ mode: 'new' })} className="btn-primary">
                  <Plus size={19} aria-hidden /> Buat Sesi Pertama
                </button>
              )}
            </EmptyState>
          ) : filteredItems.length === 0 ? (
            <EmptyState
              title="Tidak ada sesi yang cocok dengan filter"
              hint="Ubah kata kunci pencarian atau pilih kategori Semua Tim untuk melihat seluruh rangkaian acara."
            >
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setTeamFilter('semua')
                  setStatusFilter('all')
                }}
                className="btn-soft"
              >
                Reset Filter
              </button>
            </EmptyState>
          ) : (
            <ol className="space-y-2.5 pb-4" aria-label="Garis waktu susunan acara">
              {filteredItems.map((item, idx) => {
                const isLast = idx === filteredItems.length - 1
                const isRunning = item.status === 'berlangsung'
                const isDone = item.status === 'selesai'
                const isEditing = editorState?.mode === 'edit' && editorState.item.id === item.id
                const isConfirmingDelete = confirmDeleteId === item.id
                const duration = computeDurationLabel(item.startTime, item.endTime)
                const isMyRoleFocus =
                  activeRole !== null && (item.roleTarget === activeRole || item.roleTarget === 'semua')
                const globalIndex = items.findIndex((x) => x.id === item.id)

                return (
                  <li key={item.id} className="relative flex items-stretch gap-3 sm:gap-4">
                    {/* Kolom Waktu Kiri (ketuk untuk ubah waktu) */}
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null)
                          setEditorState({ mode: 'edit', item })
                        }}
                        title="Ketuk untuk ubah jam sesi"
                        className="flex w-24 shrink-0 flex-col items-end rounded-xl px-1.5 pt-3 text-right transition-colors hover:bg-subtle/70 sm:w-28"
                      >
                        <span
                          className={`font-display text-lg font-bold leading-none tabular-nums sm:text-xl ${
                            isRunning ? 'text-primary-text' : isDone ? 'text-mute line-through' : 'text-ink'
                          }`}
                        >
                          {formatIndonesianClock(item.startTime)}
                        </span>
                        {item.endTime && (
                          <span className="mt-1 text-xs font-semibold tabular-nums text-mute">
                            s.d. {formatIndonesianClock(item.endTime)}
                          </span>
                        )}
                        {duration && (
                          <span
                            className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                              isRunning ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                            }`}
                          >
                            {duration}
                          </span>
                        )}
                      </button>
                    ) : (
                      <div className="flex w-24 shrink-0 flex-col items-end pt-3 text-right sm:w-28">
                        <span
                          className={`font-display text-lg font-bold leading-none tabular-nums sm:text-xl ${
                            isRunning ? 'text-primary-text' : isDone ? 'text-mute line-through' : 'text-ink'
                          }`}
                        >
                          {formatIndonesianClock(item.startTime)}
                        </span>
                        {item.endTime && (
                          <span className="mt-1 text-xs font-semibold tabular-nums text-mute">
                            s.d. {formatIndonesianClock(item.endTime)}
                          </span>
                        )}
                        {duration && (
                          <span
                            className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                              isRunning ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                            }`}
                          >
                            {duration}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Rel Garis Waktu & Titik Status */}
                    <div className="relative flex w-6 shrink-0 flex-col items-center">
                      {!isLast && (
                        <span
                          aria-hidden
                          className={`absolute bottom-[-0.75rem] top-7 w-0.5 ${
                            isDone ? 'bg-primary-solid/45' : 'bg-line'
                          }`}
                        />
                      )}
                      <span
                        aria-hidden
                        className={`relative z-10 mt-3 flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                          isRunning
                            ? 'bg-primary-solid text-white ring-4 ring-primary-bg'
                            : isDone
                              ? 'bg-primary-bg text-primary-text'
                              : 'border-2 border-[var(--border-hover)] bg-surface text-mute'
                        }`}
                      >
                        {isDone ? (
                          <Check size={13} strokeWidth={3} />
                        ) : isRunning ? (
                          <span className="h-2 w-2 rounded-full bg-white" />
                        ) : (
                          <span className="text-[10px] font-extrabold tabular-nums">{globalIndex + 1}</span>
                        )}
                      </span>
                    </div>

                    {/* Kartu Rincian Sesi */}
                    <article
                      className={`min-w-0 flex-1 rounded-2xl border p-4 transition-[border-color,background-color,box-shadow] ${
                        isEditing
                          ? 'border-2 border-primary-solid bg-surface shadow-soft'
                          : isRunning
                            ? 'border-2 border-primary-solid bg-primary-bg/35 shadow-soft'
                            : isDone
                              ? 'border-line bg-subtle/45'
                              : 'border-line bg-surface shadow-soft hover:border-[var(--border-hover)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          {/* Lencana Konteks Sesi */}
                          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                            {isRunning && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary-solid px-2.5 py-0.5 text-xs font-extrabold text-white">
                                <Play size={11} fill="currentColor" aria-hidden /> Sedang Berlangsung
                              </span>
                            )}
                            {isDone && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold text-mute">
                                <CheckCircle2 size={12} aria-hidden /> Selesai
                              </span>
                            )}
                            {item.isImportant && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-vip-bg px-2.5 py-0.5 text-xs font-bold text-vip-text">
                                <Sparkles size={12} aria-hidden /> Momen Kunci
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                item.roleTarget === 'semua'
                                  ? 'bg-subtle text-ink'
                                  : isMyRoleFocus
                                    ? 'bg-primary-bg text-primary-text'
                                    : 'border border-line bg-canvas text-mute'
                              }`}
                            >
                              <Users size={12} aria-hidden />
                              {roleTargetLabel(item.roleTarget)}
                              {activeRole && item.roleTarget === activeRole ? ' · Tugas Anda' : ''}
                            </span>
                          </div>

                          <h3
                            className={`font-display text-lg font-semibold leading-snug xl:text-xl ${
                              isDone ? 'text-mute' : 'text-ink'
                            }`}
                          >
                            {item.title}
                          </h3>

                          {/* Lokasi & Penanggung Jawab */}
                          {(item.location || item.pic) && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-mute xl:text-sm">
                              {item.location && (
                                <span className="inline-flex items-center gap-1.5 text-ink">
                                  <MapPin size={14} className="shrink-0 text-primary-text" aria-hidden />
                                  {item.location}
                                </span>
                              )}
                              {item.pic && (
                                <span className="inline-flex items-center gap-1.5">
                                  <UserCheck size={14} className="shrink-0 text-primary-text" aria-hidden />
                                  PIC: <strong className="text-ink">{item.pic}</strong>
                                </span>
                              )}
                            </div>
                          )}

                          {/* Catatan Teknis / Cue Lapangan */}
                          {item.notes && (
                            <p
                              className={`mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed xl:text-sm ${
                                isRunning
                                  ? 'border-primary-solid/30 bg-surface text-ink'
                                  : 'border-line/80 bg-canvas/80 text-mute'
                              }`}
                            >
                              {item.notes}
                            </p>
                          )}
                        </div>

                        {/* Tombol kontrol: baris atas = status + ubah, baris bawah = urutan / duplikat / hapus */}
                        {canManage && (
                          <div className="flex shrink-0 flex-col items-end gap-1.5">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {item.status === 'belum' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await setRundownStatus(eventId!, item.id, 'berlangsung')
                                      toast(`Sesi "${item.title}" dimulai`)
                                    }}
                                    className="btn-tint !min-h-[38px] !px-3 text-xs font-bold"
                                  >
                                    <Play size={14} aria-hidden /> Mulai
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await setRundownStatus(eventId!, item.id, 'selesai')
                                      toast(`Sesi "${item.title}" ditandai selesai`)
                                    }}
                                    title="Tandai selesai"
                                    className="btn-soft !min-h-[38px] !px-2.5 text-xs"
                                  >
                                    <Check size={15} aria-hidden /> Selesai
                                  </button>
                                </>
                              )}

                              {item.status === 'berlangsung' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await setRundownStatus(eventId!, item.id, 'selesai')
                                    toast(`Sesi "${item.title}" selesai`)
                                  }}
                                  className="btn-primary !min-h-[38px] !px-3.5 text-xs"
                                >
                                  <CheckCircle2 size={15} aria-hidden /> Selesai
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null)
                                  setEditorState({ mode: 'edit', item })
                                }}
                                aria-label={`Ubah sesi ${item.title}`}
                                title="Ubah rincian sesi"
                                className={`btn-soft !min-h-[38px] !px-2.5 text-xs ${
                                  isEditing ? 'border-primary-solid bg-primary-bg text-primary-text' : ''
                                }`}
                              >
                                <Pencil size={14} aria-hidden /> Ubah
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {item.status === 'berlangsung' && (
                                <button
                                  type="button"
                                  onClick={() => void setRundownStatus(eventId!, item.id, 'belum')}
                                  title="Kembalikan ke Belum Mulai"
                                  className="btn-soft !min-h-[36px] !px-2.5 text-xs"
                                >
                                  <RotateCcw size={14} aria-hidden />
                                </button>
                              )}

                              {item.status === 'selesai' && (
                                <button
                                  type="button"
                                  onClick={() => void setRundownStatus(eventId!, item.id, 'belum')}
                                  className="btn-soft !min-h-[36px] !px-2.5 text-xs"
                                >
                                  <RotateCcw size={14} aria-hidden /> Buka Lagi
                                </button>
                              )}

                              {query === '' && teamFilter === 'semua' && statusFilter === 'all' && items.length > 1 && (
                                <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
                                  <button
                                    type="button"
                                    disabled={globalIndex === 0}
                                    onClick={async () => {
                                      const res = await reorderRundownItems(reorderList(items, item.id, 'up'))
                                      if (!res.ok) toast(res.message)
                                    }}
                                    aria-label={`Geser ${item.title} ke atas`}
                                    title="Geser urutan ke atas (jam otomatis menyesuaikan)"
                                    className="flex h-[36px] w-[32px] items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-35"
                                  >
                                    <ArrowUp size={14} aria-hidden />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={globalIndex === items.length - 1}
                                    onClick={async () => {
                                      const res = await reorderRundownItems(reorderList(items, item.id, 'down'))
                                      if (!res.ok) toast(res.message)
                                    }}
                                    aria-label={`Geser ${item.title} ke bawah`}
                                    title="Geser urutan ke bawah (jam otomatis menyesuaikan)"
                                    className="flex h-[36px] w-[32px] items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-35"
                                  >
                                    <ArrowDown size={14} aria-hidden />
                                  </button>
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={async () => {
                                  if (!eventId) return
                                  const res = await saveRundownItem(eventId, {
                                    startTime: item.endTime || item.startTime,
                                    endTime: '',
                                    title: `${item.title} (Salinan)`,
                                    pic: item.pic,
                                    location: item.location,
                                    roleTarget: item.roleTarget,
                                    notes: item.notes,
                                    status: 'belum',
                                    isImportant: item.isImportant,
                                  })
                                  toast(res.ok ? `Sesi "${item.title}" diduplikat` : res.message)
                                }}
                                aria-label={`Duplikat sesi ${item.title}`}
                                title="Duplikat sesi"
                                className="btn-soft !min-h-[36px] !w-[36px] !px-0 text-mute hover:text-ink"
                              >
                                <Copy size={14} aria-hidden />
                              </button>

                              {isConfirmingDelete ? (
                                <div className="inline-flex items-center gap-1 rounded-xl border border-warn-text/40 bg-warn-bg px-2 py-1 text-xs font-bold text-warn-text">
                                  <span>Hapus?</span>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await deleteRundownItem(item.id)
                                      setConfirmDeleteId(null)
                                      if (isEditing) setEditorState(null)
                                      toast(`Sesi "${item.title}" dihapus`)
                                    }}
                                    className="rounded-lg bg-warn-text px-2 py-1 text-white"
                                  >
                                    Ya
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded-lg bg-surface px-2 py-1 text-ink"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(item.id)}
                                  aria-label={`Hapus sesi ${item.title}`}
                                  title="Hapus sesi"
                                  className="btn-soft !min-h-[36px] !w-[36px] !px-0 text-mute hover:bg-warn-bg hover:text-warn-text"
                                >
                                  <Trash2 size={14} aria-hidden />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </article>
                  </li>
                )
              })}
            </ol>
          )}
        </div>

        {/* DIALOG MODAL TAMBAH / UBAH SESI SUSUNAN ACARA (LEGA & MUDAH DIBACA) */}
        {editorState && canManage && (
          <RundownFormModal
            key={editorState.mode === 'edit' ? editorState.item.id : `new-${suggestedNextStartTime}`}
            initialItem={editorState.mode === 'edit' ? editorState.item : undefined}
            defaultStartTime={suggestedNextStartTime}
            defaultRoleTarget={activeRole ?? 'semua'}
            locationSuggestions={locationSuggestions}
            onClose={() => setEditorState(null)}
            onSaved={(msg, keepOpenForNext) => {
              toast(msg)
              if (!keepOpenForNext) setEditorState(null)
            }}
          />
        )}
      </div>
    </div>
  )
}

/* ==================== DIALOG MODAL CRUD SUSUNAN ACARA ==================== */

function RundownFormModal({
  initialItem,
  defaultStartTime,
  defaultRoleTarget,
  locationSuggestions,
  onClose,
  onSaved,
}: {
  initialItem?: RundownItem
  defaultStartTime: string
  defaultRoleTarget: RundownRoleTarget
  locationSuggestions: string[]
  onClose: () => void
  onSaved: (message: string, keepOpenForNext?: boolean) => void
}) {
  const defaultEnd = useMemo(() => {
    const mins = parseTimeToMinutes(defaultStartTime)
    return mins !== null ? minutesToHHMM(mins + 30) : '18:30'
  }, [defaultStartTime])

  const eventId = useEventId()
  const [startTime, setStartTime] = useState(initialItem?.startTime ?? defaultStartTime)
  const [endTime, setEndTime] = useState(initialItem?.endTime ?? defaultEnd)
  const [title, setTitle] = useState(initialItem?.title ?? '')
  const [roleTarget, setRoleTarget] = useState<RundownRoleTarget>(initialItem?.roleTarget ?? defaultRoleTarget)
  const [status, setStatus] = useState<RundownStatus>(initialItem?.status ?? 'belum')
  const [location, setLocation] = useState(initialItem?.location ?? '')
  const [pic, setPic] = useState(initialItem?.pic ?? '')
  const [isImportant, setIsImportant] = useState(Boolean(initialItem?.isImportant))
  const [notes, setNotes] = useState(initialItem?.notes ?? '')
  const [error, setError] = useState<string | null>(null)

  const durationPreview = computeDurationLabel(startTime, endTime)

  const applyDurationMinutes = (mins: number) => {
    const base = parseTimeToMinutes(startTime)
    if (base === null) return
    setEndTime(minutesToHHMM(base + mins))
  }

  const applyPreset = (preset: SessionPreset) => {
    setTitle(preset.title)
    setPic(preset.pic)
    setLocation(preset.location)
    setRoleTarget(preset.roleTarget)
    setIsImportant(preset.isImportant)
    if (!notes.trim()) setNotes(preset.notes)
    const base = parseTimeToMinutes(startTime)
    if (base !== null) {
      setEndTime(minutesToHHMM(base + preset.durationMins))
    }
    setError(null)
  }

  const submitForm = async (keepOpenForNext = false) => {
    setError(null)
    if (!title.trim()) {
      setError('Nama kegiatan wajib diisi.')
      return
    }
    const payload: RundownInput = {
      startTime,
      endTime,
      title,
      roleTarget,
      status,
      location,
      pic,
      isImportant,
      notes,
    }
    try {
      if (!eventId) {
        setError('Acara belum siap.')
        return
      }
      const saved = await saveRundownItem(eventId, payload, initialItem?.id)
      if (!saved.ok) {
        setError(saved.message)
        return
      }
      const labelMsg = initialItem
        ? `Sesi "${title.trim()}" diperbarui`
        : `Sesi "${formatIndonesianClock(startTime)} ${title.trim()}" ditambahkan`

      if (keepOpenForNext && !initialItem) {
        const nextStart = endTime || startTime
        const nextMins = parseTimeToMinutes(nextStart)
        setStartTime(nextStart)
        setEndTime(nextMins !== null ? minutesToHHMM(nextMins + 30) : '')
        setTitle('')
        setNotes('')
        setIsImportant(false)
      }
      onSaved(labelMsg, keepOpenForNext)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan sesi rundown.')
    }
  }

  return (
    <Modal
      wide
      dismissOnBackdrop={false}
      title={initialItem ? 'Ubah Sesi Susunan Acara' : 'Tambah Sesi Susunan Acara'}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-soft !min-h-[42px] !px-4 text-sm">
            Batal
          </button>
          {!initialItem && (
            <button
              type="button"
              onClick={() => void submitForm(true)}
              className="btn-tint !min-h-[42px] !px-4 text-sm"
            >
              <Plus size={16} aria-hidden /> Simpan &amp; Tambah Lagi
            </button>
          )}
          <button type="submit" form="rundown-item-form" className="btn-primary !min-h-[42px] !px-5 text-sm">
            <Check size={17} aria-hidden /> {initialItem ? 'Simpan Perubahan' : 'Simpan Sesi'}
          </button>
        </div>
      }
    >
      <form
        id="rundown-item-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submitForm(false)
        }}
        className="space-y-3.5"
      >
        {/* Preset Cepat Resepsi Indonesia saat menambah sesi baru */}
        {!initialItem && (
          <div>
            <span className="mb-1.5 block text-xs font-bold text-mute">
              Isi Cepat dari Sesi Umum Resepsi:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SESSION_PRESETS.map((pr) => (
                <button
                  key={pr.label}
                  type="button"
                  onClick={() => applyPreset(pr)}
                  className="rounded-full border border-line bg-canvas px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg hover:text-primary-text"
                >
                  + {pr.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Baris 1: Nama Kegiatan */}
        <div>
          <label className="mb-1 block text-xs font-bold text-ink" htmlFor="rd-title">
            Nama Kegiatan / Sesi Acara
          </label>
          <input
            id="rd-title"
            type="text"
            required
            autoComplete="off"
            autoFocus={!initialItem}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              if (error) setError(null)
            }}
            placeholder="Contoh: Kirab Pengantin Menuju Pelaminan…"
            className="field !min-h-[44px] text-sm font-semibold sm:text-base"
          />
        </div>

        {/* Baris 2: Waktu Mulai & Selesai + Chip Durasi Cepat */}
        <div className="space-y-2.5 rounded-2xl border border-line bg-canvas/75 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <span className="mb-1 block text-xs font-bold text-ink">Waktu Mulai</span>
              <TimePicker24
                ariaLabelPrefix="Waktu mulai"
                value={startTime}
                onChange={setStartTime}
              />
            </div>
            <div className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink">Waktu Selesai</span>
                {durationPreview && (
                  <span className="shrink-0 rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-extrabold tabular-nums text-primary-text">
                    {durationPreview}
                  </span>
                )}
              </div>
              <TimePicker24
                ariaLabelPrefix="Waktu selesai"
                value={endTime}
                fallbackHour={startTime.split(':')[0] || '18'}
                allowClear
                onChange={setEndTime}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-2">
            <span className="mr-1 text-[11px] font-semibold text-mute">Durasi cepat:</span>
            {[15, 30, 45, 60].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => applyDurationMinutes(m)}
                className="min-h-[34px] rounded-lg border border-line bg-surface px-2.5 text-xs font-bold tabular-nums text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/50"
              >
                +{m} mnt
              </button>
            ))}
          </div>
        </div>

        {/* Baris 3: Fokus Tim & Status Sesi */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span className="mb-1 block text-xs font-bold text-ink">Fokus Tim</span>
            <SelectDropdown<RundownRoleTarget>
              compact
              ariaLabel="Pilih fokus tim untuk sesi ini"
              value={roleTarget}
              onChange={setRoleTarget}
              options={[
                { value: 'semua', label: 'Semua Tim', sub: 'Registrasi & Usher' },
                { value: 'registration', label: roleLabel('registration'), sub: 'Pintu & buku tamu' },
                { value: 'usher', label: roleLabel('usher'), sub: 'Denah, jalur & meja' },
              ]}
            />
          </div>

          <div>
            <span className="mb-1 block text-xs font-bold text-ink">Status Sesi</span>
            <SelectDropdown<RundownStatus>
              compact
              ariaLabel="Pilih status sesi"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'belum', label: 'Belum Mulai' },
                { value: 'berlangsung', label: 'Sedang Berlangsung' },
                { value: 'selesai', label: 'Selesai' },
              ]}
            />
          </div>
        </div>

        {/* Baris 4: Lokasi & Penanggung Jawab (PIC) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-ink" htmlFor="rd-loc">
              Lokasi Kegiatan (opsional)
            </label>
            <input
              id="rd-loc"
              type="text"
              autoComplete="off"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Contoh: Pelaminan, Pintu Masuk…"
              className="field !min-h-[42px] text-sm"
            />
            {locationSuggestions.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {locationSuggestions.slice(0, 5).map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => setLocation(loc)}
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                      location === loc
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-mute hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-ink" htmlFor="rd-pic">
              Penanggung Jawab / PIC (opsional)
            </label>
            <input
              id="rd-pic"
              type="text"
              autoComplete="off"
              value={pic}
              onChange={(e) => setPic(e.target.value)}
              placeholder="Contoh: MC & Usher, Tim Registrasi…"
              className="field !min-h-[42px] text-sm"
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {QUICK_PICS.slice(0, 4).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPic(p)}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    pic === p
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : 'border-line bg-surface text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Baris 5: Momen Kunci + Catatan Teknis */}
        <button
          type="button"
          role="switch"
          aria-checked={isImportant}
          onClick={() => setIsImportant((v) => !v)}
          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
            isImportant ? 'border-vip-text/40 bg-vip-bg/70' : 'border-line bg-canvas hover:bg-subtle/60'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                isImportant ? 'bg-vip-text text-white' : 'bg-subtle text-mute'
              }`}
            >
              <Sparkles size={15} aria-hidden />
            </span>
            <div>
              <p className="text-xs font-bold text-ink sm:text-sm">Tandai sebagai Momen Kunci</p>
              <p className="text-[11px] text-mute">Sorot sesi utama seperti Kirab Pengantin atau Sesi Foto VIP.</p>
            </div>
          </div>
          <span
            className={`inline-flex h-5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              isImportant ? 'justify-end bg-vip-text' : 'justify-start bg-[var(--switch-off)]'
            }`}
          >
            <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
          </span>
        </button>

        <div>
          <label className="mb-1 block text-xs font-bold text-ink" htmlFor="rd-notes">
            Catatan Teknis / Cue Lapangan (opsional)
          </label>
          <textarea
            id="rd-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contoh: Sterilkan jalur tengah 5 menit sebelum kirab, panggil rombongan VIP berurutan…"
            className="field !py-2 text-sm"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-xs font-bold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => {
  const v = String(h).padStart(2, '0')
  return { value: v, label: v }
})

const BASE_MINUTE_VALUES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))

/** Pemilih waktu 24 jam (Jam & Menit terpisah) agar dropdown tidak tumpang tindih di dialog modal. */
function TimePicker24({
  value,
  onChange,
  ariaLabelPrefix,
  fallbackHour = '18',
  allowClear = false,
}: {
  value: string
  onChange: (next: string) => void
  ariaLabelPrefix: string
  fallbackHour?: string
  allowClear?: boolean
}) {
  const [rawH = '', rawM = ''] = value ? value.split(':') : []
  const hour = rawH ? rawH.padStart(2, '0') : ''
  const minute = rawM ? rawM.padStart(2, '0') : ''

  const minuteOptions = useMemo(() => {
    const vals =
      minute && !BASE_MINUTE_VALUES.includes(minute)
        ? [...BASE_MINUTE_VALUES, minute].sort()
        : BASE_MINUTE_VALUES
    return vals.map((v) => ({ value: v, label: v }))
  }, [minute])

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <SelectDropdown
          compact
          fitTrigger
          ariaLabel={`${ariaLabelPrefix} — jam`}
          placeholder="Jam"
          value={hour}
          options={HOUR_OPTIONS}
          onChange={(nextH) => onChange(`${nextH}:${minute || '00'}`)}
          className="tabular-nums"
        />
      </div>
      <span className="shrink-0 font-bold text-mute" aria-hidden>
        :
      </span>
      <div className="min-w-0 flex-1">
        <SelectDropdown
          compact
          fitTrigger
          ariaLabel={`${ariaLabelPrefix} — menit`}
          placeholder="Mnt"
          value={minute}
          options={minuteOptions}
          onChange={(nextM) => onChange(`${hour || fallbackHour}:${nextM}`)}
          className="tabular-nums"
        />
      </div>
      {allowClear && value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={`Kosongkan ${ariaLabelPrefix.toLowerCase()}`}
          title="Kosongkan waktu selesai"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
        >
          <X size={15} aria-hidden />
        </button>
      )}
    </div>
  )
}

/**
 * Konsol Kelola Acara Admin (`AdminConsole`).
 *
 * - Pintu masuk admin & aktivasi lisensi kini terpusat di satu layar terpadu
 *   pada `LoginGate.tsx` (tidak ada lagi formulir `Masuk Admin` duplikat di sini).
 * - Pembuatan acara di `AdminConsole` dirancang zero-config: cukup Nama Acara /
 *   Pasangan + Tanggal Acara (opsional preset jenis), lalu Kode Acara, Kartu QR,
 *   dan Album Acara langsung aktif otomatis beserta kartu Akses Kru Hari-H.
 */
import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Loader2,
  Plus,
  QrCode,
  Smartphone,
} from 'lucide-react'
import { pairDeviceToEvent } from '../lib/pairing'
import { accountLabel, signOut, useAuth, roleLabel } from '../lib/session'
import { createEvent, EVENT_TYPE_PRESETS, type EventRecord, type EventType } from '../data/repository'
import { useAdminEvents } from '../lib/adminEvents'
import { setPairedDevice, usePairedDevice } from '../data/device'
import CrewAccessCard from './CrewAccessCard'
import { LoadingBlock, useToast } from './ui'

function todayDateInput(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-canvas p-6">
      <div className="w-full max-w-md space-y-5">{children}</div>
    </main>
  )
}

/**
 * Formulir pembuatan acara zero-config:
 * Hanya meminta Nama Acara / Pasangan dan Tanggal Acara (+ pilihan paket/jenis ringkas).
 * Kode Acara, Kartu QR, dan Album Acara langsung aktif otomatis.
 */
function ZeroConfigCreateEventForm({
  title,
  canCreate,
  busy,
  onCancel,
  onSubmit,
}: {
  title: string
  canCreate: boolean
  busy: boolean
  onCancel?: () => void
  onSubmit: (payload: { name: string; date: string; type: EventType }) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [date, setDate] = useState(todayDateInput)
  const [type, setType] = useState<EventType>('pernikahan')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !date.trim() || busy || !canCreate) return
    await onSubmit({ name: name.trim(), date: date.trim(), type })
    setName('')
  }

  return (
    <form className="card space-y-4 p-5 sm:p-6" onSubmit={handleSubmit}>
      <div>
        <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-sm text-mute">
          Kode Acara kru, Kartu QR tamu, dan Album Acara langsung disiapkan otomatis begitu acara dibuat.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[minmax(0,1.45fr)_minmax(11.5rem,0.85fr)]">
        <div>
          <label className="label" htmlFor="ev-create-name">
            Nama Acara / Pasangan
          </label>
          <input
            id="ev-create-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Resepsi Shefa & Adel"
            autoComplete="off"
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="ev-create-date">
            Tanggal Acara
          </label>
          <input
            id="ev-create-date"
            type="date"
            className="field tabular-nums"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </div>
      </div>

      <div>
        <span className="label">Paket / Jenis Acara</span>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Jenis acara">
          {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-bold transition-[background-color,border-color,color] duration-150 ${
                type === t
                  ? 'border-primary-solid bg-primary-solid text-white'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              {EVENT_TYPE_PRESETS[t].label}
            </button>
          ))}
        </div>
      </div>

      {!canCreate && (
        <p className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
          Kuota atau masa aktif tidak memungkinkan membuat acara baru. Hubungi penyedia layanan.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3.5">
        {onCancel && (
          <button type="button" className="btn-soft" onClick={onCancel} disabled={busy}>
            Batal
          </button>
        )}
        <button
          type="submit"
          className="btn-primary"
          disabled={!name.trim() || !date.trim() || busy || !canCreate}
        >
          {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
          {busy ? 'Menyiapkan acara…' : 'Buat Acara'}
        </button>
      </div>
    </form>
  )
}

/**
 * Konsol admin: daftar acara, kuota, pembuatan acara zero-config, dan kartu
 * Akses Kru Hari-H (Kode Acara + Link Kru + QR Akses Tablet).
 */
export function AdminConsole({
  embedded = false,
  onNeedEvent,
}: {
  /** true bila dirender di dalam panel admin (tanpa pembungkus halaman). */
  embedded?: boolean
  onNeedEvent?: () => void
}) {
  const { session } = useAuth()
  const paired = usePairedDevice()
  const toast = useToast()
  const { events, usage, loading, error, reload: load, openEvent, selectedEventId } = useAdminEvents()

  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [justCreated, setJustCreated] = useState<EventRecord | null>(null)
  const [expandedCrewId, setExpandedCrewId] = useState<string | null>(null)

  const activeEvents = useMemo(() => events.filter((e) => e.status === 'aktif'), [events])
  const canCreate = usage?.can_create_event ?? activeEvents.length === 0

  const handleCreateEvent = async (payload: { name: string; date: string; type: EventType }) => {
    setBusy(true)
    setFormError(null)
    const res = await createEvent(payload)
    setBusy(false)
    if (!res.ok) {
      setFormError(res.message)
      return
    }
    setCreating(false)
    setJustCreated(res.data.event)
    setExpandedCrewId(null)
    await openEvent(res.data.event)
    await load()
    toast(`Acara "${res.data.event.name}" siap dipakai`)
  }

  const body = (
    <>
      {!embedded && (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink">Panel Admin</h1>
            <p className="text-sm text-mute">
              {accountLabel(session)} · {roleLabel('customer_admin')}
            </p>
          </div>
          <button type="button" className="btn-soft !min-h-[44px] text-sm" onClick={() => void signOut()}>
            Keluar
          </button>
        </div>
      )}

      {usage && (
        <div className="card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div>
            <p className="text-sm font-bold text-ink">{usage.name}</p>
            <p className="text-xs text-mute">
              Kuota acara {usage.used_events ?? 0}/{usage.max_events ?? 1} ·{' '}
              {usage.valid_until
                ? `aktif s.d. ${new Date(usage.valid_until).toLocaleDateString('id-ID')}`
                : 'tanpa batas masa aktif'}
            </p>
          </div>
          {usage.expired && (
            <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
              Masa aktif berakhir — acara berjalan tetap dapat dipakai
            </span>
          )}
        </div>
      )}

      {(error ?? formError) && (
        <p role="alert" className="rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
          {error ?? formError}
        </p>
      )}

      {/* Kartu serah-terima instan tepat setelah acara dibuat */}
      {justCreated && (
        <CrewAccessCard
          eventName={justCreated.name}
          eventCode={justCreated.eventCode}
          badge="Acara siap dipakai"
          onDismiss={() => setJustCreated(null)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-mute">
              <span>Album Acara &amp; Kartu QR tamu sudah aktif otomatis dan siap dibagikan.</span>
              <button
                type="button"
                className="btn-tint !min-h-[40px] !px-3.5 text-xs font-bold"
                onClick={() => {
                  location.hash = '/pintu'
                }}
              >
                Buka Layar Pintu
              </button>
            </div>
          }
        />
      )}

      {loading ? (
        <LoadingBlock rows={3} label="Memuat daftar acara" />
      ) : events.length === 0 ? (
        <ZeroConfigCreateEventForm
          title="Buat acara pertama"
          canCreate={canCreate}
          busy={busy}
          onSubmit={handleCreateEvent}
        />
      ) : (
        <div className="space-y-3">
          {creating && (
            <ZeroConfigCreateEventForm
              title="Buat acara baru"
              canCreate={canCreate}
              busy={busy}
              onCancel={() => setCreating(false)}
              onSubmit={handleCreateEvent}
            />
          )}

          {events.map((ev) => {
            const isPairedToThis = paired?.eventId === ev.id
            const crewOpen = expandedCrewId === ev.id
            return (
              <div
                key={ev.id}
                className={`card space-y-3 p-5 transition-colors ${
                  isPairedToThis ? 'border-primary-solid/60 bg-primary-bg/15' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-lg font-semibold text-ink">{ev.name}</p>
                      {ev.eventCode && (
                        <span
                          className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-[0.12em] text-ink"
                          translate="no"
                        >
                          {ev.eventCode}
                        </span>
                      )}
                      {isPairedToThis && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-extrabold text-primary-text">
                          <Smartphone size={12} aria-hidden /> Tablet ini terhubung
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-mute">
                      {ev.type === 'pernikahan' ? 'Pernikahan' : 'Acara Umum'} ·{' '}
                      {ev.date
                        ? new Date(ev.date.length === 10 ? `${ev.date}T00:00:00` : ev.date).toLocaleDateString(
                            'id-ID',
                            { dateStyle: 'long' },
                          )
                        : 'tanggal belum diisi'}{' '}
                      · {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                      onClick={() => void openEvent(ev)}
                      aria-pressed={selectedEventId === ev.id}
                    >
                      {selectedEventId === ev.id ? (
                        <>
                          <Check size={17} aria-hidden /> Sedang dibuka
                        </>
                      ) : (
                        <>
                          <LayoutGrid size={17} aria-hidden /> Buka acara ini
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      aria-expanded={crewOpen}
                      className={`!min-h-[44px] !px-3.5 text-sm ${crewOpen ? 'btn-tint' : 'btn-primary'}`}
                      onClick={() => setExpandedCrewId((cur) => (cur === ev.id ? null : ev.id))}
                    >
                      <QrCode size={17} aria-hidden />
                      <span>Akses Kru</span>
                      {crewOpen ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
                    </button>
                  </div>
                </div>

                {crewOpen && (
                  <div className="pt-2">
                    <CrewAccessCard
                      eventName={ev.name}
                      eventCode={ev.eventCode}
                      footer={
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-mute">
                            Butuh mode kunci PIN per petugas di tablet ini?
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {isPairedToThis ? (
                              <button
                                type="button"
                                className="btn-soft !min-h-[38px] !px-3 text-xs"
                                onClick={async () => {
                                  await setPairedDevice(null)
                                  toast(`Pasangan tablet untuk ${ev.name} dilepas`)
                                }}
                              >
                                Lepas Tablet Ini
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn-soft !min-h-[38px] !px-3 text-xs"
                                onClick={async () => {
                                  await pairDeviceToEvent({
                                    tenantId: ev.tenantId,
                                    eventId: ev.id,
                                    eventName: ev.name,
                                    eventCode: ev.eventCode,
                                    authMode: 'pin',
                                  })
                                  location.hash = '/'
                                  window.location.reload()
                                }}
                              >
                                <Smartphone size={14} aria-hidden /> Pasangkan Mode PIN
                              </button>
                            )}
                          </div>
                        </div>
                      }
                    />
                  </div>
                )}
              </div>
            )
          })}

          {canCreate && !creating && (
            <button type="button" className="btn-soft w-full" onClick={() => setCreating(true)}>
              <Plus size={18} aria-hidden /> Buat Acara Baru
            </button>
          )}
          {!canCreate && (
            <p className="rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
              Kuota acara telah penuh ({usage?.used_events ?? events.length}/{usage?.max_events ?? 1}). Arsipkan acara
              lama atau hubungi penyedia untuk menambah kuota.
            </p>
          )}
        </div>
      )}

      {onNeedEvent && (
        <button type="button" className="btn-soft w-full" onClick={onNeedEvent}>
          <ArrowLeft size={17} aria-hidden /> Kembali ke awal
        </button>
      )}
    </>
  )

  if (embedded) return <div className="space-y-4">{body}</div>
  return <Shell>{body}</Shell>
}

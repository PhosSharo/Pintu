/**
 * Mode Scan — lembar pindai QR layar penuh (100dvh, nol gulir) untuk Meja Regis NERO.
 *
 * Ergonomi dua orientasi sejati:
 * - Potret (kios berdiri menghadap tamu): viewfinder kamera dominan di bidang pandang
 *   atas (setinggi tangan tamu mengangkat ponsel), panggung Sambutan/Status kontras tinggi di bawah.
 * - Lanskap (tablet mendatar di meja registrasi): tata letak berdampingan seimbang —
 *   kamera dominan di kiri, panggung Sambutan/Status + strip kedatangan terbaru di kanan.
 *
 * Menggunakan seluruh logika check-in idempoten NERO (`checkIn`, `undoCheckIn`,
 * `adjustArrivalPax`, `parseGuestQrPayload`, `createCheckInIdempotencyGuard`)
 * serta token desain dan tipografi NERO (`Fraunces Variable` + `Plus Jakarta Sans Variable`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Minus,
  Plus,
  Search,
  Undo2,
  UserCheck,
  UserPlus,
  UserX,
  WifiOff,
  X,
} from 'lucide-react'
import {
  adjustArrivalPax,
  checkIn,
  undoCheckIn,
  type Arrival,
  type Chair,
  type EventRecord,
  type Guest,
  type SeatTable,
} from '../data/repository'
import { resolveLiveEventDisplay } from '../features/invitation/schema'
import { formatTime } from '../lib/format'
import { fullName, greetingAddress, type computeStats } from '../lib/guests'
import {
  formatAlreadyCheckedInLabel,
  parseGuestQrPayload,
  type CheckInIdempotencyGuard,
} from '../lib/qrPipeline'
import { playScanFeedback, unlockScanAudio } from '../lib/scanAudio'
import {
  AUTO_RESET_DUPLICATE_MS,
  AUTO_RESET_ERROR_MS,
  AUTO_RESET_SUCCESS_MS,
  SAME_TOKEN_COOLDOWN_MS,
  createSameTokenCooldown,
  formatScanSeatLocation,
  readScanModePrefs,
  resolveEffectiveMirror,
  resolveEventCoverPhotoUrl,
  resolveScanTokenKey,
  writeScanModePrefs,
  type FormattedSeatLocation,
  type ScanModePrefs,
} from '../lib/scanMode'
import { useTapGuard } from '../lib/useTapGuard'
import { scanner, type ScannerSource } from '../services/scanner'
import { RingsIcon, SeatIcon } from '../icons'
import { CategoryBadge, TierBadge } from './badges'
import { ConnectionChip } from './AppChrome'
import CameraQrScanner, { type ScanPulseTone } from './CameraQrScanner'

type StatsData = ReturnType<typeof computeStats>

type ScanStage =
  | { kind: 'idle' }
  | {
      kind: 'success'
      seq: number
      guestId: string
      pax: number
      invited: number
      arrivalId: string | null
      seat: FormattedSeatLocation
      resetSeq: number
    }
  | {
      kind: 'confirm'
      seq: number
      guestId: string
      pax: number
      invited: number
      seat: FormattedSeatLocation
    }
  | {
      kind: 'duplicate'
      seq: number
      guestId: string
      arrived: number
      invited: number
      remaining: number
      checkedInAt: string | null
      statusLabel: string
      seat: FormattedSeatLocation
      resetSeq: number
    }
  | {
      kind: 'absent'
      seq: number
      guestId: string
      invited: number
      seat: FormattedSeatLocation
      resetSeq: number
    }
  | {
      kind: 'error'
      seq: number
      title: string
      detail: string
      resetSeq: number
    }

interface PendingPaxSync {
  seq: number
  arrivalId: string | null
  desiredPax: number
  savedPax: number
  syncing: boolean
}

export interface ModeScanSheetProps {
  event: EventRecord | null | undefined
  guests: Guest[]
  arrivals: Arrival[]
  stats: StatsData
  guestById: Map<string, Guest>
  guestByToken: Map<string, Guest>
  tableName: Map<string, string>
  tableById: Map<string, SeatTable>
  chairById: Map<string, Chair>
  roomNameById: Map<string, string>
  hasMultiRoom: boolean
  firstRoomId: string
  areaLabelById: Map<string, string>
  lastArrivedAt: Map<string, string>
  activeEventSlug: string | null
  alternateEventSlugs: string[]
  checkInGuard: CheckInIdempotencyGuard
  isStale: boolean
  paused: boolean
  onExitToManual: (opts?: { focusSearch?: boolean; selectGuestId?: string }) => void
}

function resolveGuestSeat(
  g: Guest,
  tableName: Map<string, string>,
  tableById: Map<string, SeatTable>,
  chairById: Map<string, Chair>,
  roomNameById: Map<string, string>,
  hasMultiRoom: boolean,
  firstRoomId: string,
  areaLabelById: Map<string, string>,
): FormattedSeatLocation {
  const tb = g.tableId ? tableName.get(g.tableId) : undefined
  const looseLabels = g.tableId
    ? []
    : g.chairIds
        .map((cid) => chairById.get(cid))
        .filter((ch): ch is Chair => Boolean(ch && !ch.tableId))
        .map((ch) => ch.label)

  let roomLabel: string | null = null
  if (hasMultiRoom) {
    if (g.tableId) {
      const rid = tableById.get(g.tableId)?.roomId ?? firstRoomId
      roomLabel = roomNameById.get(rid) ?? null
    } else {
      for (const cid of g.chairIds) {
        const ch = chairById.get(cid)
        if (ch) {
          roomLabel = roomNameById.get(ch.roomId ?? firstRoomId) ?? null
          break
        }
      }
    }
  }
  const areaLabel = g.areaId ? (areaLabelById.get(g.areaId) ?? null) : null
  return formatScanSeatLocation({
    tableName: tb,
    looseLabels,
    roomLabel,
    areaLabel,
  })
}

export default function ModeScanSheet({
  event,
  guests,
  arrivals,
  stats,
  guestById,
  guestByToken,
  tableName,
  tableById,
  chairById,
  roomNameById,
  hasMultiRoom,
  firstRoomId,
  areaLabelById,
  lastArrivedAt,
  activeEventSlug,
  alternateEventSlugs,
  checkInGuard,
  isStale,
  paused,
  onExitToManual,
}: ModeScanSheetProps) {
  const [prefs, setPrefs] = useState<ScanModePrefs>(() => readScanModePrefs())
  const [stage, setStage] = useState<ScanStage>({ kind: 'idle' })
  const [pulse, setPulse] = useState<{ tone: ScanPulseTone; key: number }>({ tone: 'none', key: 0 })
  const [actionBusy, setActionBusy] = useState(false)
  const [coverBroken, setCoverBroken] = useState(false)

  const stageSeqRef = useRef(0)
  const resetTimerRef = useRef<number | null>(null)
  const pulseTimerRef = useRef<number | null>(null)
  const sameTokenCooldownRef = useRef(
    createSameTokenCooldown({ windowMs: SAME_TOKEN_COOLDOWN_MS }),
  )
  const pendingPaxRef = useRef<PendingPaxSync | null>(null)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const tapGuard = useTapGuard()

  // Simpan preferensi petugas secara sinkron
  const updatePrefs = useCallback((updater: (prev: ScanModePrefs) => ScanModePrefs) => {
    unlockScanAudio()
    setPrefs((prev) => {
      const next = updater(prev)
      writeScanModePrefs(next)
      return next
    })
  }, [])

  const effectiveMirror = resolveEffectiveMirror(prefs.facing, prefs.mirrorOverride)

  // Info branding mempelai & sampul dari konfigurasi acara yang sudah ada
  const liveDisplay = useMemo(
    () =>
      resolveLiveEventDisplay({
        eventName: event?.name,
        eventDate: event?.date,
        invitationConfig: event?.invitationConfig,
      }),
    [event?.name, event?.date, event?.invitationConfig],
  )
  const coverPhotoUrl = useMemo(() => resolveEventCoverPhotoUrl(event), [event])
  useEffect(() => {
    setCoverBroken(false)
  }, [coverPhotoUrl])

  // Buka kunci Web Audio saat lembar Mode Scan aktif + bersihkan timer saat unmount
  useEffect(() => {
    unlockScanAudio()
    return () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current)
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    }
  }, [])

  // Tombol Escape keluar tenang ke daftar manual (saat tidak ada modal lebih tinggi terbuka)
  useEffect(() => {
    if (paused) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onExitToManual({ focusSearch: false })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paused, onExitToManual])

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
  }, [])

  const scheduleAutoReset = useCallback(
    (seq: number, durationMs: number) => {
      clearResetTimer()
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null
        setStage((cur) => ('seq' in cur && cur.seq === seq ? { kind: 'idle' } : cur))
      }, durationMs)
    },
    [clearResetTimer],
  )

  const triggerSignal = useCallback((tone: Exclude<ScanPulseTone, 'none'>) => {
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    setPulse((prev) => ({ tone, key: prev.key + 1 }))
    playScanFeedback(tone, { muted: prefsRef.current.muted })
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null
      setPulse((prev) => ({ ...prev, tone: 'none' }))
    }, 520)
  }, [])

  // Jalankan penyesuaian pax tertunda secara berurutan (anti race-condition saat tap cepat)
  const flushPendingPax = useCallback(async (seq: number) => {
    const state = pendingPaxRef.current
    if (!state || state.seq !== seq || !state.arrivalId || state.syncing) return
    if (state.desiredPax === state.savedPax) return

    state.syncing = true
    try {
      while (
        pendingPaxRef.current &&
        pendingPaxRef.current.seq === seq &&
        pendingPaxRef.current.arrivalId &&
        pendingPaxRef.current.desiredPax !== pendingPaxRef.current.savedPax
      ) {
        const target = pendingPaxRef.current.desiredPax
        const arrivalId = pendingPaxRef.current.arrivalId
        const res = await adjustArrivalPax(arrivalId, target)
        if (!pendingPaxRef.current || pendingPaxRef.current.seq !== seq) break
        if (res.ok) {
          pendingPaxRef.current.savedPax = target
        } else {
          // Kembalikan tampilan ke jumlah terakhir yang sah di server
          const fallback = pendingPaxRef.current.savedPax
          pendingPaxRef.current.desiredPax = fallback
          setStage((cur) =>
            cur.kind === 'success' && cur.seq === seq ? { ...cur, pax: fallback } : cur,
          )
          break
        }
      }
    } finally {
      if (pendingPaxRef.current && pendingPaxRef.current.seq === seq) {
        pendingPaxRef.current.syncing = false
      }
    }
  }, [])

  const seatFor = useCallback(
    (g: Guest) =>
      resolveGuestSeat(
        g,
        tableName,
        tableById,
        chairById,
        roomNameById,
        hasMultiRoom,
        firstRoomId,
        areaLabelById,
      ),
    [tableName, tableById, chairById, roomNameById, hasMultiRoom, firstRoomId, areaLabelById],
  )

  const commitAutoCheckIn = useCallback(
    async (g: Guest, pax: number, add = false) => {
      const invited = Math.max(1, g.peopleInvited)
      const seat = seatFor(g)

      if (!add) {
        const existingArrived = stats.arrivedByGuest.get(g.id) ?? 0
        const existingArrivedAt =
          existingArrived >= invited ? (lastArrivedAt.get(g.id) ?? g.updatedAt) : null
        const decision = checkInGuard.tryBegin(g.id, { alreadyCheckedInAt: existingArrivedAt })
        if (!decision.allowed) {
          const seq = ++stageSeqRef.current
          triggerSignal('duplicate')
          setStage({
            kind: 'duplicate',
            seq,
            guestId: g.id,
            arrived: existingArrived > 0 ? existingArrived : invited,
            invited,
            remaining: Math.max(0, invited - existingArrived),
            checkedInAt: decision.checkedInAt,
            statusLabel: decision.message,
            seat,
            resetSeq: 1,
          })
          scheduleAutoReset(seq, AUTO_RESET_DUPLICATE_MS)
          return
        }
      }

      await tapGuard.once(`mode-scan-checkin:${g.id}`, async () => {
        const seq = ++stageSeqRef.current
        pendingPaxRef.current = {
          seq,
          arrivalId: null,
          desiredPax: pax,
          savedPax: pax,
          syncing: false,
        }

        // 0ms optimistis: tampilan Emerald, pulse tepi, dan lonceng audio jatuh pada frame yang sama
        const writePromise = checkIn({ guests, arrivals }, g.id, pax, add)
        triggerSignal('success')
        setStage({
          kind: 'success',
          seq,
          guestId: g.id,
          pax,
          invited,
          arrivalId: null,
          seat,
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_SUCCESS_MS)

        const res = await writePromise
        if (!res.ok) {
          if (!add) checkInGuard.markFailed(g.id)
          if (pendingPaxRef.current?.seq === seq) pendingPaxRef.current = null
          const errSeq = ++stageSeqRef.current
          triggerSignal('error')
          setStage({
            kind: 'error',
            seq: errSeq,
            title: 'Check-In Gagal Disimpan',
            detail: res.message,
            resetSeq: 1,
          })
          scheduleAutoReset(errSeq, AUTO_RESET_ERROR_MS)
          return
        }

        if (res.conflict) {
          checkInGuard.markCompleted(g.id, res.conflict.confirmedAt)
          if (pendingPaxRef.current?.seq === seq) pendingPaxRef.current = null
          const dupSeq = ++stageSeqRef.current
          const already = formatAlreadyCheckedInLabel(res.conflict.confirmedAt)
          triggerSignal('duplicate')
          setStage({
            kind: 'duplicate',
            seq: dupSeq,
            guestId: g.id,
            arrived: res.conflict.people,
            invited,
            remaining: Math.max(0, invited - res.conflict.people),
            checkedInAt: res.conflict.confirmedAt,
            statusLabel: already.message,
            seat,
            resetSeq: 1,
          })
          scheduleAutoReset(dupSeq, AUTO_RESET_DUPLICATE_MS)
          return
        }

        checkInGuard.markCompleted(g.id, res.confirmedAt)
        const realArrivalId = res.arrivalId ?? null
        setStage((cur) =>
          cur.kind === 'success' && cur.seq === seq
            ? { ...cur, arrivalId: realArrivalId }
            : cur,
        )
        if (pendingPaxRef.current?.seq === seq && realArrivalId) {
          pendingPaxRef.current.arrivalId = realArrivalId
          if (pendingPaxRef.current.desiredPax !== pendingPaxRef.current.savedPax) {
            void flushPendingPax(seq)
          }
        }
      })
    },
    [
      arrivals,
      checkInGuard,
      flushPendingPax,
      guests,
      lastArrivedAt,
      scheduleAutoReset,
      seatFor,
      stats.arrivedByGuest,
      tapGuard,
      triggerSignal,
    ],
  )

  const handleDecodedQr = useCallback(
    (raw: string, _source: ScannerSource = 'camera') => {
      if (paused) return
      const trimmed = raw.trim()
      if (!trimmed) return
      const normalized = scanner.normalizeScanValue(trimmed)
      if (!normalized) return

      // Cooldown 2,5 detik untuk token IDENTIK; token BARU selalu lolos seketika (0ms preemption)
      const cooldownKey = resolveScanTokenKey(normalized, activeEventSlug, alternateEventSlugs)
      if (!cooldownKey) return
      if (sameTokenCooldownRef.current.shouldIgnore(cooldownKey)) return
      sameTokenCooldownRef.current.record(cooldownKey)

      // Token baru segera membatalkan timer auto-reset kartu sebelumnya
      clearResetTimer()

      if (isStale) {
        const seq = ++stageSeqRef.current
        triggerSignal('error')
        setStage({
          kind: 'error',
          seq,
          title: 'Tablet Sedang Luring',
          detail: 'Sambungkan tablet ke jaringan lalu arahkan kembali QR tamu.',
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_ERROR_MS)
        return
      }

      const parsed = parseGuestQrPayload(normalized, activeEventSlug, {
        alternateSlugs: alternateEventSlugs,
      })

      if (!parsed.ok) {
        const seq = ++stageSeqRef.current
        triggerSignal('error')
        setStage({
          kind: 'error',
          seq,
          title:
            parsed.reason === 'event_mismatch'
              ? 'QR Milik Acara Lain'
              : 'Kode QR Tidak Dikenali',
          detail:
            parsed.reason === 'event_mismatch'
              ? parsed.message
              : 'Pastikan tamu menunjukkan QR undangan resmi atau cari namanya secara manual.',
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_ERROR_MS)
        return
      }

      const guest = guestByToken.get(parsed.token)
      if (!guest) {
        const seq = ++stageSeqRef.current
        triggerSignal('error')
        setStage({
          kind: 'error',
          seq,
          title: 'Kode QR Tidak Dikenali',
          detail: 'Kode QR ini tidak terdaftar di daftar tamu acara ini. Cari nama tamu secara manual.',
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_ERROR_MS)
        return
      }

      const seat = seatFor(guest)
      const invited = Math.max(1, guest.peopleInvited)

      // Kasus 1: Tamu sebelumnya ditandai Tidak Hadir
      if (guest.attendanceStatus === 'tidak_hadir') {
        const seq = ++stageSeqRef.current
        triggerSignal('duplicate')
        setStage({
          kind: 'absent',
          seq,
          guestId: guest.id,
          invited,
          seat,
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_ERROR_MS)
        return
      }

      const arrived = stats.arrivedByGuest.get(guest.id) ?? 0
      const remaining = Math.max(0, invited - arrived)

      // Kasus 2: Sudah Check-In (penuh maupun sebagian)
      if (arrived > 0) {
        const seq = ++stageSeqRef.current
        const firstOrLastAt = lastArrivedAt.get(guest.id) ?? guest.checkedInAt ?? null
        const statusLabel =
          remaining > 0
            ? `Hadir sebagian (${arrived}/${invited} orang)`
            : formatAlreadyCheckedInLabel(firstOrLastAt).message
        triggerSignal('duplicate')
        setStage({
          kind: 'duplicate',
          seq,
          guestId: guest.id,
          arrived,
          invited,
          remaining,
          checkedInAt: firstOrLastAt,
          statusLabel,
          seat,
          resetSeq: 1,
        })
        scheduleAutoReset(seq, AUTO_RESET_DUPLICATE_MS)
        return
      }

      // Hitung jumlah pax bawaan (hormati RSVP bila hadir)
      const defaultPax =
        guest.rsvpStatus === 'attending' && guest.rsvpPax != null && guest.rsvpPax > 0
          ? Math.min(invited, Math.max(1, guest.rsvpPax))
          : invited

      // Kasus 3: Mode Auto Check-In MATI → tampilkan pratinjau konfirmasi 1-ketuk
      if (!prefsRef.current.autoCheckIn) {
        const seq = ++stageSeqRef.current
        triggerSignal('success')
        setStage({
          kind: 'confirm',
          seq,
          guestId: guest.id,
          pax: defaultPax,
          invited,
          seat,
        })
        return
      }

      // Kasus 4: Mode Auto Check-In AKTIF (bawaan) → catat hadir seketika
      void commitAutoCheckIn(guest, defaultPax, false)
    },
    [
      activeEventSlug,
      alternateEventSlugs,
      clearResetTimer,
      commitAutoCheckIn,
      guestByToken,
      isStale,
      lastArrivedAt,
      paused,
      scheduleAutoReset,
      seatFor,
      stats.arrivedByGuest,
      triggerSignal,
    ],
  )

  // Pemindai Bluetooth keyboard-wedge juga masuk ke alur Mode Scan saat terbuka
  useEffect(() => {
    if (paused) return
    return scanner.watchKeyboard((val, src) => handleDecodedQr(val, src))
  }, [paused, handleDecodedQr])

  const handleAdjustSuccessPax = useCallback(
    (delta: number) => {
      if (stage.kind !== 'success') return
      const nextPax = Math.max(1, Math.min(999, stage.pax + delta))
      if (nextPax === stage.pax) return
      unlockScanAudio()

      const seq = stage.seq
      setStage((cur) =>
        cur.kind === 'success' && cur.seq === seq
          ? { ...cur, pax: nextPax, resetSeq: cur.resetSeq + 1 }
          : cur,
      )
      // Perpanjang timer auto-reset 3,5 dtk setiap kali petugas mengetuk - / +
      scheduleAutoReset(seq, AUTO_RESET_SUCCESS_MS)

      if (pendingPaxRef.current && pendingPaxRef.current.seq === seq) {
        pendingPaxRef.current.desiredPax = nextPax
        if (pendingPaxRef.current.arrivalId) {
          void flushPendingPax(seq)
        }
      } else if (stage.arrivalId) {
        pendingPaxRef.current = {
          seq,
          arrivalId: stage.arrivalId,
          desiredPax: nextPax,
          savedPax: stage.pax,
          syncing: false,
        }
        void flushPendingPax(seq)
      }
    },
    [flushPendingPax, scheduleAutoReset, stage],
  )

  const handleUndoSuccess = useCallback(async () => {
    if (stage.kind !== 'success' || !stage.arrivalId || actionBusy) return
    setActionBusy(true)
    clearResetTimer()
    const targetGuest = guestById.get(stage.guestId)
    const res = await undoCheckIn(stage.arrivalId)
    setActionBusy(false)
    if (res.ok) {
      checkInGuard.release(stage.guestId)
      if (targetGuest?.inviteToken) {
        sameTokenCooldownRef.current.clear(`token:${targetGuest.inviteToken}`)
      }
      pendingPaxRef.current = null
      setStage({ kind: 'idle' })
    }
  }, [actionBusy, checkInGuard, clearResetTimer, guestById, stage])

  const handleAddPeopleFromDuplicate = useCallback(
    async (guestId: string, addCount: number) => {
      const g = guestById.get(guestId)
      if (!g || addCount < 1 || actionBusy) return
      setActionBusy(true)
      await commitAutoCheckIn(g, addCount, true)
      setActionBusy(false)
    },
    [actionBusy, commitAutoCheckIn, guestById],
  )

  const handleConfirmManualScan = useCallback(async () => {
    if (stage.kind !== 'confirm' || actionBusy) return
    const g = guestById.get(stage.guestId)
    if (!g) return
    setActionBusy(true)
    await commitAutoCheckIn(g, stage.pax, false)
    setActionBusy(false)
  }, [actionBusy, commitAutoCheckIn, guestById, stage])

  const handleCheckInAbsent = useCallback(async () => {
    if (stage.kind !== 'absent' || actionBusy) return
    const g = guestById.get(stage.guestId)
    if (!g) return
    setActionBusy(true)
    await commitAutoCheckIn(g, Math.max(1, g.peopleInvited), false)
    setActionBusy(false)
  }, [actionBusy, commitAutoCheckIn, guestById, stage])

  // 3 kedatangan terakhir untuk strip ringkas di lanskap (dijamin muat 100dvh tanpa gulir)
  const recentArrivals = useMemo(() => {
    return arrivals.slice(0, 3).map((a) => {
      const g = guestById.get(a.guestId)
      const seat = g ? seatFor(g) : null
      return {
        arrival: a,
        guest: g,
        name: g ? fullName(g) : 'Tamu',
        seatLabel: seat?.assigned ? seat.primary : null,
      }
    })
  }, [arrivals, guestById, seatFor])

  const attendancePct = stats.totalInvited
    ? Math.min(1, stats.totalArrived / stats.totalInvited)
    : 0
  const coupleHeading = liveDisplay.coupleNames || event?.name || 'NERO'
  const showCoverPhoto = Boolean(coverPhotoUrl && !coverBroken)

  const activeGuest =
    'guestId' in stage ? (guestById.get(stage.guestId) ?? null) : null

  const cameraCueText =
    stage.kind === 'success'
      ? 'Siap pindai QR tamu berikutnya'
      : stage.kind === 'confirm'
        ? 'Konfirmasi kehadiran di panel samping'
        : 'Arahkan QR Undangan ke Kamera'

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Mode Scan QR Meja Regis"
      className="scan-sheet-in fixed inset-0 z-[65] flex h-dvh w-screen flex-col overflow-hidden bg-canvas pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      {/* Bilah atas minimal: identitas acara + status koneksi + tombol keluar 1-ketuk Cari Manual */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-3.5 pt-[env(safe-area-inset-top)] sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
            <RingsIcon size={19} />
          </span>
          <div className="min-w-0">
            <p
              className="truncate font-display text-base font-semibold leading-tight text-ink sm:text-lg"
              translate="no"
            >
              {coupleHeading}
            </p>
            <div className="flex items-center gap-2 text-[11px] font-semibold text-mute tabular-nums">
              <span>Mode Scan</span>
              <span aria-hidden className="text-line">
                /
              </span>
              <span className="text-primary-text">
                {stats.totalArrived.toLocaleString('id-ID')} /{' '}
                {stats.totalInvited.toLocaleString('id-ID')} hadir
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ConnectionChip compact />
          <button
            type="button"
            onClick={() => onExitToManual({ focusSearch: true })}
            className="btn-soft !min-h-[42px] !px-3.5 text-sm"
          >
            <Search size={16} aria-hidden />
            <span>Cari Manual</span>
          </button>
        </div>
      </header>

      {/* Tubuh utama 100dvh nol-gulir: Potret (atas-bawah) vs Lanskap (kiri-kanan) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 sm:pb-[max(1rem,env(safe-area-inset-bottom))] landscape:grid landscape:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)] landscape:gap-4">
        {/* Panggung Kamera Dominan: bagian atas pada potret (~55%), kolom kiri penuh pada lanskap */}
        <section
          aria-label="Jendela kamera pemindai QR"
          className="h-[54%] min-h-[240px] shrink-0 landscape:h-full landscape:min-h-0"
        >
          <CameraQrScanner
            paused={paused}
            onScan={(raw) => handleDecodedQr(raw, 'camera')}
            facing={prefs.facing}
            onFlipCamera={() =>
              updatePrefs((prev) => ({
                ...prev,
                facing: prev.facing === 'environment' ? 'user' : 'environment',
                mirrorOverride: null,
              }))
            }
            mirrored={effectiveMirror}
            onToggleMirror={() =>
              updatePrefs((prev) => ({
                ...prev,
                mirrorOverride: !resolveEffectiveMirror(prev.facing, prev.mirrorOverride),
              }))
            }
            autoCheckIn={prefs.autoCheckIn}
            onToggleAutoCheckIn={() =>
              updatePrefs((prev) => ({ ...prev, autoCheckIn: !prev.autoCheckIn }))
            }
            muted={prefs.muted}
            onToggleMuted={() => updatePrefs((prev) => ({ ...prev, muted: !prev.muted }))}
            pulse={pulse.tone}
            pulseKey={pulse.key}
            cueText={cameraCueText}
            onManualFallback={() => onExitToManual({ focusSearch: true })}
          />
        </section>

        {/* Panggung Sambutan & Status (bawah pada potret; kanan pada lanskap + strip Baru Tiba) */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          <section
            aria-label="Status check-in tamu"
            aria-live="polite"
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {stage.kind === 'idle' && (
              <div
                key="idle"
                className="scan-stage-in card flex h-full min-h-0 flex-col justify-between overflow-hidden p-4 sm:p-5"
              >
                {/* Identitas Mempelai / Concierge Digital */}
                <div className="flex min-h-0 flex-1 flex-row items-center gap-4 landscape:flex-col landscape:justify-center landscape:text-center">
                  {showCoverPhoto && coverPhotoUrl ? (
                    <div className="relative h-28 w-24 shrink-0 overflow-hidden rounded-2xl border border-line bg-subtle shadow-soft sm:h-32 sm:w-28 landscape:h-28 landscape:w-44 xl:landscape:h-36 xl:landscape:w-56">
                      <img
                        src={coverPhotoUrl}
                        alt={coupleHeading}
                        width={224}
                        height={144}
                        decoding="async"
                        onError={() => setCoverBroken(true)}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border border-primary-solid/25 bg-primary-bg text-primary-text sm:h-24 sm:w-24">
                      <RingsIcon size={36} />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5 landscape:flex-none">
                    <p className="text-xs font-semibold text-primary-text sm:text-sm">
                      Selamat datang di resepsi
                    </p>
                    <h2
                      className="line-clamp-2 font-display text-[clamp(1.35rem,3vw,2.15rem)] font-semibold leading-[1.12] text-ink"
                      translate="no"
                    >
                      {coupleHeading}
                    </h2>
                    {(liveDisplay.eventDateLabel || liveDisplay.venueName) && (
                      <p className="truncate text-xs font-medium text-mute sm:text-sm">
                        {liveDisplay.eventDateLabel}
                        {liveDisplay.eventDateLabel && liveDisplay.venueName ? ' · ' : ''}
                        {liveDisplay.venueName}
                      </p>
                    )}
                    <div className="pt-1.5">
                      <p className="inline-flex items-center gap-2 rounded-full bg-subtle px-3.5 py-1.5 text-xs font-semibold text-ink sm:text-sm">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-primary-solid" aria-hidden />
                        <span>Arahkan QR Undangan ke Kamera</span>
                      </p>
                      {!prefs.autoCheckIn && (
                        <p className="mt-1 text-[11px] font-semibold text-warn-text">
                          Auto Check-In mati — petugas mengonfirmasi setiap scan
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Penghitung kehadiran langsung yang tenang */}
                <div className="mt-3 shrink-0 space-y-1.5 border-t border-line pt-3">
                  <div className="flex items-baseline justify-between gap-2 text-xs sm:text-sm">
                    <span className="font-semibold text-mute">Kehadiran tamu</span>
                    <span className="font-display text-base font-semibold tabular-nums text-ink sm:text-lg">
                      {stats.totalArrived.toLocaleString('id-ID')}
                      <span className="ml-1 font-sans text-xs font-semibold text-mute sm:text-sm">
                        / {stats.totalInvited.toLocaleString('id-ID')} orang
                      </span>
                    </span>
                  </div>
                  <div
                    className="h-1.5 w-full overflow-hidden rounded-full bg-subtle"
                    aria-hidden
                  >
                    <div
                      className="h-full origin-left rounded-full bg-primary-solid transition-transform duration-300"
                      style={{ transform: `scaleX(${attendancePct})` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {stage.kind === 'success' && activeGuest && (
              <div
                key={`success-${stage.seq}`}
                className="scan-stage-in relative flex h-full min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-primary-solid bg-surface shadow-soft"
              >
                {/* Garis kemajuan auto-reset (GPU scaleX, reset ulang setiap kali pax diubah) */}
                <div
                  key={`bar-${stage.seq}-${stage.resetSeq}`}
                  aria-hidden
                  className="scan-countdown-bar h-1 w-full shrink-0 bg-primary-solid"
                  style={
                    { '--scan-reset-ms': `${AUTO_RESET_SUCCESS_MS}ms` } as React.CSSProperties
                  }
                />

                {/* Pita atas status Berhasil */}
                <div className="flex shrink-0 items-center justify-between gap-2 bg-primary-bg/75 px-4 py-2.5 sm:px-5">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-primary-text">
                    <CheckCircle2 size={18} className="shrink-0" aria-hidden />
                    <span>Berhasil Check-In</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stage.arrivalId && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleUndoSuccess()}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-primary-text transition-[background-color,transform] duration-150 hover:bg-surface/70 active:scale-[0.97] disabled:opacity-45"
                      >
                        <Undo2 size={14} aria-hidden />
                        <span>Batalkan</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Kembali ke layar siap"
                      onClick={() => {
                        clearResetTimer()
                        setStage({ kind: 'idle' })
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-primary-text/75 transition-colors hover:bg-surface/60 hover:text-primary-text"
                    >
                      <X size={16} aria-hidden />
                    </button>
                  </div>
                </div>

                {/* Nama Tamu & Lencana VIP / Kategori */}
                <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 px-4 py-3 sm:px-5">
                  <p className="text-xs font-semibold text-mute">
                    Selamat datang, {greetingAddress(activeGuest, stage.pax)}
                  </p>
                  <h2 className="line-clamp-2 font-display text-[clamp(1.6rem,3.6vw,2.55rem)] font-bold leading-[1.08] text-ink [overflow-wrap:anywhere]">
                    {fullName(activeGuest)}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <TierBadge
                      name={activeGuest.tier}
                      color={activeGuest.tierColor}
                      priority={activeGuest.tierIsPriority}
                    />
                    <CategoryBadge
                      name={activeGuest.category}
                      color={activeGuest.categoryColor}
                      vip={Boolean(activeGuest.isVip && !activeGuest.tierIsPriority)}
                    />
                  </div>
                </div>

                {/* Dua ubin kunci bawah: Lokasi Meja/Kursi + Pengubah Pax Cepat (- / +) */}
                <div className="grid shrink-0 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-2.5 border-t border-line bg-canvas/60 p-3 sm:p-4">
                  <div
                    className={`flex min-w-0 flex-col justify-center rounded-xl px-3.5 py-2.5 ${
                      stage.seat.assigned
                        ? 'bg-primary-text text-white'
                        : 'border border-warn-text/30 bg-warn-bg text-warn-text'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold opacity-85">
                      <SeatIcon size={13} className="shrink-0" aria-hidden />
                      <span>{stage.seat.assigned ? 'Arahkan ke' : 'Tempat duduk'}</span>
                    </span>
                    <p className="mt-0.5 truncate font-display text-xl font-bold leading-tight sm:text-2xl">
                      {stage.seat.primary}
                    </p>
                    {stage.seat.secondary && (
                      <p className="truncate text-[11px] font-semibold opacity-85">
                        {stage.seat.secondary}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col justify-center rounded-xl border border-line bg-surface px-3 py-2">
                    <span className="text-[11px] font-semibold text-mute">
                      Hadir · undangan {stage.invited}
                    </span>
                    <div
                      className="mt-1 flex items-center justify-between gap-1.5"
                      role="group"
                      aria-label="Sesuaikan jumlah tamu hadir"
                    >
                      <button
                        type="button"
                        disabled={stage.pax <= 1}
                        onClick={() => handleAdjustSuccessPax(-1)}
                        aria-label="Kurangi jumlah hadir"
                        className="btn-soft h-10 w-10 !min-h-0 !rounded-lg !px-0"
                      >
                        <Minus size={18} aria-hidden />
                      </button>
                      <span className="min-w-[2.5rem] text-center font-display text-2xl font-bold tabular-nums text-ink">
                        {stage.pax}
                      </span>
                      <button
                        type="button"
                        disabled={stage.pax >= 999}
                        onClick={() => handleAdjustSuccessPax(1)}
                        aria-label="Tambah jumlah hadir"
                        className="btn-soft h-10 w-10 !min-h-0 !rounded-lg !px-0"
                      >
                        <Plus size={18} aria-hidden />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {stage.kind === 'confirm' && activeGuest && (
              <div
                key={`confirm-${stage.seq}`}
                className="scan-stage-in relative flex h-full min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-primary-solid/65 bg-surface shadow-soft"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 bg-subtle px-4 py-2.5 sm:px-5">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-ink">
                    <UserCheck size={17} className="text-primary-solid" aria-hidden />
                    <span>Konfirmasi Kehadiran</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeGuest.inviteToken) {
                        sameTokenCooldownRef.current.clear(`token:${activeGuest.inviteToken}`)
                      }
                      setStage({ kind: 'idle' })
                    }}
                    className="btn-ghost !min-h-[34px] !px-2.5 text-xs"
                  >
                    Batal
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 px-4 py-3 sm:px-5">
                  <h2 className="line-clamp-2 font-display text-[clamp(1.5rem,3.4vw,2.35rem)] font-bold leading-[1.1] text-ink [overflow-wrap:anywhere]">
                    {fullName(activeGuest)}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <TierBadge
                      name={activeGuest.tier}
                      color={activeGuest.tierColor}
                      priority={activeGuest.tierIsPriority}
                    />
                    <CategoryBadge
                      name={activeGuest.category}
                      color={activeGuest.categoryColor}
                      vip={Boolean(activeGuest.isVip && !activeGuest.tierIsPriority)}
                    />
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-mute">
                      <SeatIcon size={13} aria-hidden />
                      {stage.seat.primary}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-t border-line bg-canvas/60 p-3 sm:p-4">
                  <div
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface p-1"
                    role="group"
                    aria-label="Jumlah orang yang hadir"
                  >
                    <button
                      type="button"
                      disabled={stage.pax <= 1}
                      onClick={() =>
                        setStage((cur) =>
                          cur.kind === 'confirm'
                            ? { ...cur, pax: Math.max(1, cur.pax - 1) }
                            : cur,
                        )
                      }
                      aria-label="Kurangi jumlah hadir"
                      className="btn-soft h-11 w-11 !min-h-0 !rounded-lg !px-0"
                    >
                      <Minus size={18} aria-hidden />
                    </button>
                    <span className="min-w-[2.75rem] text-center font-display text-2xl font-bold tabular-nums text-ink">
                      {stage.pax}
                    </span>
                    <button
                      type="button"
                      disabled={stage.pax >= 999}
                      onClick={() =>
                        setStage((cur) =>
                          cur.kind === 'confirm'
                            ? { ...cur, pax: Math.min(999, cur.pax + 1) }
                            : cur,
                        )
                      }
                      aria-label="Tambah jumlah hadir"
                      className="btn-soft h-11 w-11 !min-h-0 !rounded-lg !px-0"
                    >
                      <Plus size={18} aria-hidden />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleConfirmManualScan()}
                    className="btn-primary min-h-[52px] flex-1 text-base"
                  >
                    <CheckCircle2 size={20} aria-hidden />
                    <span>Catat Hadir ({stage.pax})</span>
                  </button>
                </div>
              </div>
            )}

            {stage.kind === 'duplicate' && activeGuest && (
              <div
                key={`dup-${stage.seq}`}
                className="scan-stage-in relative flex h-full min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-warn-text/55 bg-surface shadow-soft"
              >
                <div
                  key={`bar-dup-${stage.seq}-${stage.resetSeq}`}
                  aria-hidden
                  className="scan-countdown-bar h-1 w-full shrink-0 bg-warn-text"
                  style={
                    { '--scan-reset-ms': `${AUTO_RESET_DUPLICATE_MS}ms` } as React.CSSProperties
                  }
                />

                <div className="flex shrink-0 items-center justify-between gap-2 bg-warn-bg px-4 py-2.5 text-warn-text sm:px-5">
                  <span className="inline-flex min-w-0 items-center gap-2 text-sm font-bold">
                    <Clock3 size={17} className="shrink-0" aria-hidden />
                    <span className="truncate">{stage.statusLabel}</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Kembali ke layar siap"
                    onClick={() => {
                      clearResetTimer()
                      setStage({ kind: 'idle' })
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-warn-text/80 transition-colors hover:bg-surface/60 hover:text-warn-text"
                  >
                    <X size={16} aria-hidden />
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 px-4 py-3 sm:px-5">
                  <h2 className="line-clamp-2 font-display text-[clamp(1.5rem,3.4vw,2.35rem)] font-bold leading-[1.1] text-ink [overflow-wrap:anywhere]">
                    {fullName(activeGuest)}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <TierBadge
                      name={activeGuest.tier}
                      color={activeGuest.tierColor}
                      priority={activeGuest.tierIsPriority}
                    />
                    <CategoryBadge
                      name={activeGuest.category}
                      color={activeGuest.categoryColor}
                      vip={Boolean(activeGuest.isVip && !activeGuest.tierIsPriority)}
                    />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-ink tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-primary-text">
                      <SeatIcon size={15} className="shrink-0" aria-hidden />
                      <span>{stage.seat.primary}</span>
                      {stage.seat.secondary && (
                        <span className="font-medium text-mute">· {stage.seat.secondary}</span>
                      )}
                    </span>
                    <span className="text-mute">
                      Tercatat {stage.arrived}/{stage.invited} orang
                      {stage.checkedInAt ? ` · pukul ${formatTime(stage.checkedInAt)}` : ''}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-canvas/60 p-3 sm:p-4">
                  {stage.remaining > 0 ? (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleAddPeopleFromDuplicate(stage.guestId, stage.remaining)
                      }
                      className="btn-primary min-h-[48px] flex-1 text-sm sm:text-base"
                    >
                      <UserPlus size={18} aria-hidden />
                      <span>Catat Sisa (+{stage.remaining} org)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleAddPeopleFromDuplicate(stage.guestId, 1)}
                      className="btn-soft min-h-[48px] flex-1 text-sm"
                    >
                      <Plus size={17} aria-hidden />
                      <span>Tambah +1 orang</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onExitToManual({ focusSearch: false, selectGuestId: stage.guestId })
                    }
                    className="btn-soft min-h-[48px] !px-4 text-sm"
                  >
                    Lihat di Daftar
                  </button>
                </div>
              </div>
            )}

            {stage.kind === 'absent' && activeGuest && (
              <div
                key={`absent-${stage.seq}`}
                className="scan-stage-in relative flex h-full min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-absent-text/50 bg-surface shadow-soft"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 bg-absent-bg px-4 py-2.5 text-absent-text sm:px-5">
                  <span className="inline-flex items-center gap-2 text-sm font-bold">
                    <UserX size={17} aria-hidden />
                    <span>Berstatus Tidak Hadir</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Kembali ke layar siap"
                    onClick={() => {
                      clearResetTimer()
                      setStage({ kind: 'idle' })
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-absent-text/80 hover:bg-surface/60"
                  >
                    <X size={16} aria-hidden />
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 px-4 py-3 sm:px-5">
                  <h2 className="line-clamp-2 font-display text-[clamp(1.5rem,3.4vw,2.35rem)] font-bold leading-[1.1] text-ink [overflow-wrap:anywhere]">
                    {fullName(activeGuest)}
                  </h2>
                  <p className="text-sm text-mute">
                    Tamu ini sebelumnya ditandai tidak hadir. Catat hadir sekarang jika tamu sudah tiba.
                  </p>
                  <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <SeatIcon size={15} className="text-mute" aria-hidden />
                    <span>{stage.seat.primary}</span>
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-canvas/60 p-3 sm:p-4">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleCheckInAbsent()}
                    className="btn-primary min-h-[48px] flex-1 text-sm sm:text-base"
                  >
                    <CheckCircle2 size={18} aria-hidden />
                    <span>Ternyata Hadir ({stage.invited} org)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onExitToManual({ focusSearch: true })}
                    className="btn-soft min-h-[48px] !px-4 text-sm"
                  >
                    Cari Manual
                  </button>
                </div>
              </div>
            )}

            {stage.kind === 'error' && (
              <div
                key={`err-${stage.seq}`}
                className="scan-stage-in relative flex h-full min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-absent-text/55 bg-surface shadow-soft"
              >
                <div
                  key={`bar-err-${stage.seq}-${stage.resetSeq}`}
                  aria-hidden
                  className="scan-countdown-bar h-1 w-full shrink-0 bg-absent-solid"
                  style={
                    { '--scan-reset-ms': `${AUTO_RESET_ERROR_MS}ms` } as React.CSSProperties
                  }
                />

                <div className="flex shrink-0 items-center justify-between gap-2 bg-absent-bg px-4 py-2.5 text-absent-text sm:px-5">
                  <span className="inline-flex items-center gap-2 text-sm font-bold">
                    {isStale ? (
                      <WifiOff size={17} aria-hidden />
                    ) : (
                      <AlertCircle size={17} aria-hidden />
                    )}
                    <span>{stage.title}</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Kembali ke layar siap"
                    onClick={() => {
                      clearResetTimer()
                      setStage({ kind: 'idle' })
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-absent-text/80 hover:bg-surface/60"
                  >
                    <X size={16} aria-hidden />
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 px-4 py-3 sm:px-5">
                  <h2 className="font-display text-2xl font-semibold leading-tight text-ink">
                    {stage.title}
                  </h2>
                  <p className="max-w-md text-sm leading-relaxed text-mute">{stage.detail}</p>
                </div>

                <div className="flex shrink-0 items-center gap-2.5 border-t border-line bg-canvas/60 p-3 sm:p-4">
                  <button
                    type="button"
                    onClick={() => onExitToManual({ focusSearch: true })}
                    className="btn-primary min-h-[50px] flex-1 text-base"
                  >
                    <Search size={18} aria-hidden />
                    <span>Cari Manual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearResetTimer()
                      sameTokenCooldownRef.current.clear()
                      setStage({ kind: 'idle' })
                    }}
                    className="btn-soft min-h-[50px] !px-4 text-sm"
                  >
                    Pindai Ulang
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Strip Kedatangan Terbaru — khusus orientasi Lanskap di meja registrasi */}
          <section
            aria-label="Kedatangan terbaru"
            className="card hidden shrink-0 flex-col overflow-hidden landscape:flex"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2">
              <span className="text-xs font-bold text-ink">Baru tiba</span>
              <span className="text-[11px] font-semibold tabular-nums text-mute">
                {stats.totalArrived.toLocaleString('id-ID')} /{' '}
                {stats.totalInvited.toLocaleString('id-ID')} org
              </span>
            </div>

            {recentArrivals.length === 0 ? (
              <p className="px-3.5 py-3 text-xs text-mute">
                Tamu yang baru saja check-in akan tampil ringkas di sini.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {recentArrivals.map(({ arrival, guest, name, seatLabel }) => (
                  <li key={arrival.id}>
                    <button
                      type="button"
                      onClick={() =>
                        guest &&
                        onExitToManual({ focusSearch: false, selectGuestId: guest.id })
                      }
                      className="flex min-h-[42px] w-full items-center justify-between gap-2.5 px-3.5 py-1.5 text-left transition-colors hover:bg-subtle active:bg-subtle"
                    >
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink sm:text-[13px]">
                        {name}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-[11px] font-semibold tabular-nums">
                        {seatLabel && (
                          <span className="max-w-[7rem] truncate rounded-md bg-primary-bg px-2 py-0.5 text-primary-text">
                            {seatLabel}
                          </span>
                        )}
                        <span className="text-mute">{arrival.peopleArrived} org</span>
                        <span className="text-mute/80">{formatTime(arrival.arrivedAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

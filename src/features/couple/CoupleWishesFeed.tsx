/**
 * Feed `Ucapan & Doa Tamu` bergaya Threads / X di Portal Pengantin:
 * - Kolom baca terpusat (`max-w-2xl mx-auto`) dengan pencarian & pil filter
 *   (`Semua`, `Belum Dibalas`, `Sudah Dibalas`) beserta angka `tabular-nums`.
 * - Satu wadah feed berkesinambungan (`divide-y`) dengan grid 2-kolom `40px + 1fr`,
 *   avatar inisial tamu, garis penghubung vertikal 2px ke balasan/komposer pengantin,
 *   serta komposer balasan inline (`Ctrl/Cmd + Enter` untuk kirim, `Esc` untuk batal).
 * - Mendukung tema Terang & Gelap NERO via token CSS, nol `backdrop-filter: blur()`,
 *   nol `transition: all`, dan `:focus-visible` ketat.
 */
import { useDeferredValue, useMemo, useState, type KeyboardEvent } from 'react'
import { Loader2, MessageCircle, MessageSquareHeart, Pencil, Send } from 'lucide-react'
import type { EventWish, Guest } from '../../data/types'
import { initials, relativeTime } from '../../lib/format'
import { SearchBar } from '../../components/ui'
import BrandMark from '../../components/BrandMark'
import {
  countCoupleWishes,
  filterCoupleWishes,
  formatWishThreadTimestamp,
  hasCoupleReply,
  resolveWishGuestTag,
  type CoupleWishFilter,
} from './wishThread'

export interface CoupleWishesFeedProps {
  wishes: readonly EventWish[]
  guests: readonly Guest[]
  coupleDisplayName: string
  savingReplyId: string | null
  onSaveReply: (wishId: string, nextText: string) => Promise<boolean>
}

const FILTER_OPTIONS: readonly { id: CoupleWishFilter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'unreplied', label: 'Belum Dibalas' },
  { id: 'replied', label: 'Sudah Dibalas' },
]

export default function CoupleWishesFeed({
  wishes,
  guests,
  coupleDisplayName,
  savingReplyId,
  onSaveReply,
}: CoupleWishesFeedProps) {
  const [filter, setFilter] = useState<CoupleWishFilter>('all')
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)

  const [replyingWishId, setReplyingWishId] = useState<string | null>(null)
  const [replyDraft, setReplyDraft] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const counts = useMemo(() => countCoupleWishes(wishes), [wishes])
  const filteredWishes = useMemo(
    () => filterCoupleWishes(wishes, filter, deferredQuery),
    [wishes, filter, deferredQuery],
  )
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])

  const coupleLabel = coupleDisplayName.trim() || 'Pengantin'
  const coupleMonogram = initials(coupleLabel)

  const openComposer = (wish: EventWish) => {
    setConfirmDeleteId(null)
    if (replyingWishId === wish.id) {
      setReplyingWishId(null)
      setReplyDraft('')
      return
    }
    setReplyingWishId(wish.id)
    setReplyDraft(wish.coupleReply ?? '')
  }

  const closeComposer = () => {
    setReplyingWishId(null)
    setReplyDraft('')
  }

  const submitReply = async (wishId: string, text: string) => {
    const ok = await onSaveReply(wishId, text)
    if (ok) {
      setReplyingWishId(null)
      setReplyDraft('')
      setConfirmDeleteId(null)
    }
  }

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, wishId: string) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      if (replyDraft.trim() && savingReplyId !== wishId) {
        void submitReply(wishId, replyDraft)
      }
      return
    }
    if (e.key === 'Escape' && savingReplyId !== wishId) {
      e.preventDefault()
      closeComposer()
    }
  }

  return (
    <div className="screen-in mx-auto max-w-2xl space-y-4">
      {/* Header terpusat */}
      <div className="space-y-1">
        <h2 className="font-display text-2xl font-semibold text-ink">Ucapan &amp; Doa Tamu</h2>
        <p className="text-sm tabular-nums text-mute">
          {counts.all} ucapan · tampil real-time
        </p>
      </div>

      {/* Bilah pencarian + pil filter status balasan */}
      <div className="space-y-2.5">
        <SearchBar
          compact
          value={query}
          onChange={setQuery}
          placeholder="Cari pengirim atau isi doa…"
          className="w-full"
        />

        <div
          role="group"
          aria-label="Filter status balasan ucapan"
          className="flex flex-wrap items-center gap-1.5"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id
            const count = counts[opt.id]
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.id)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] ${
                  active
                    ? 'border-primary-solid/35 bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-mute hover:border-[var(--border-hover)] hover:text-ink'
                }`}
              >
                <span>{opt.label}</span>
                <span
                  className={`rounded-full px-1.5 py-px text-[11px] font-bold tabular-nums leading-tight ${
                    active ? 'bg-surface/75 text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {count}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Feed Kontinu Bergaya Threads / X */}
      {filteredWishes.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-6 py-12 text-center shadow-soft">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-subtle text-mute">
            <MessageSquareHeart size={20} aria-hidden />
          </span>
          <p className="mt-3 font-display text-lg font-semibold text-ink">
            {query.trim()
              ? 'Ucapan tidak ditemukan'
              : filter === 'unreplied'
                ? 'Semua ucapan sudah dibalas'
                : filter === 'replied'
                  ? 'Belum ada ucapan yang dibalas'
                  : 'Belum ada ucapan yang tampil'}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-mute">
            {query.trim()
              ? 'Coba kata kunci pencarian lain atau ubah filter di atas.'
              : filter === 'unreplied'
                ? 'Seluruh doa dari tamu sudah menerima balasan hangat Anda.'
                : filter === 'replied'
                  ? 'Ketuk tombol Balas pada ucapan tamu untuk mulai menulis balasan.'
                  : 'Ucapan & doa dari tamu undangan digital yang disetujui WO akan mengalir otomatis di sini.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
          {filteredWishes.map((wish) => {
            const replied = hasCoupleReply(wish)
            const isComposerOpen = replyingWishId === wish.id
            const isSavingThis = savingReplyId === wish.id
            const isDeletingThis = confirmDeleteId === wish.id
            const showConnector = replied || isComposerOpen
            const guestTag = resolveWishGuestTag(wish, guestById)
            const wishTime = formatWishThreadTimestamp(wish.createdAt)
            const wishRel = relativeTime(wish.createdAt)
            const replyTime = formatWishThreadTimestamp(wish.coupleRepliedAt)

            return (
              <article key={wish.id} className="px-4 py-4 sm:px-5">
                {/* Post Utama Tamu (Grid 2 Kolom: 40px Avatar + Konten) */}
                <div className="grid grid-cols-[40px_1fr] gap-3">
                  {/* Kolom Kiri: Avatar 40px + Garis Penghubung Thread 2px */}
                  <div className="flex flex-col items-center">
                    <span
                      aria-hidden
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-bg text-xs font-bold tracking-tight text-primary-text ring-1 ring-ink/5"
                    >
                      {initials(wish.authorName) || 'T'}
                    </span>
                    {showConnector ? (
                      <span
                        aria-hidden
                        data-thread-connector="true"
                        className="mx-auto mb-1 mt-2 min-h-[16px] w-[2px] flex-1 rounded-full bg-ink/12"
                      />
                    ) : null}
                  </div>

                  {/* Kolom Kanan: Baris Penulis + Isi Ucapan + Bar Aksi Sunyi */}
                  <div className={`min-w-0 ${showConnector ? 'pb-3' : ''}`}>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug">
                      <h3 className="max-w-full break-words text-[15px] font-semibold text-ink">
                        {wish.authorName}
                      </h3>
                      {guestTag ? (
                        <span
                          className={`inline-flex shrink-0 items-center rounded-full px-2 py-px text-[11px] font-semibold ${
                            guestTag.tone === 'arrived'
                              ? 'bg-primary-bg/80 text-primary-text'
                              : 'bg-subtle text-mute'
                          }`}
                        >
                          {guestTag.label}
                        </span>
                      ) : null}
                      {wishTime ? (
                        <>
                          <span aria-hidden className="text-xs text-mute/50">
                            ·
                          </span>
                          <time
                            dateTime={wish.createdAt}
                            title={wishRel || undefined}
                            className="whitespace-nowrap text-xs font-medium tabular-nums text-mute"
                          >
                            {wishTime}
                          </time>
                        </>
                      ) : null}
                    </div>

                    <p className="mt-1 whitespace-pre-line break-words text-[15px] leading-relaxed text-ink">
                      {wish.message}
                    </p>

                    <div className="mt-2.5 flex items-center gap-4 text-xs text-mute">
                      <button
                        type="button"
                        onClick={() => openComposer(wish)}
                        aria-expanded={isComposerOpen}
                        className={`inline-flex items-center gap-1.5 rounded-lg py-1 pr-2 font-medium transition-[color,transform] duration-150 active:scale-[0.97] ${
                          isComposerOpen
                            ? 'text-primary-text'
                            : 'text-mute hover:text-primary-text'
                        }`}
                      >
                        {replied ? (
                          <Pencil size={13} aria-hidden />
                        ) : (
                          <MessageCircle size={14} aria-hidden />
                        )}
                        <span>{replied ? 'Edit Balasan' : 'Balas'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Balasan Terhubung Pengantin (Post Anak dalam Thread) */}
                {replied && !isComposerOpen ? (
                  <div className="grid grid-cols-[40px_1fr] gap-3">
                    <div className="flex justify-center pt-0.5">
                      {coupleMonogram ? (
                        <span
                          aria-hidden
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-solid text-[11px] font-bold text-white"
                        >
                          {coupleMonogram}
                        </span>
                      ) : (
                        <BrandMark size={32} shape="circle" decorative />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug">
                        <span className="truncate text-[14px] font-semibold text-ink">
                          {coupleLabel}
                        </span>
                        <span className="inline-flex shrink-0 items-center rounded-full bg-primary-bg px-2 py-px text-[10.5px] font-semibold text-primary-text">
                          Pengantin
                        </span>
                        {replyTime ? (
                          <>
                            <span aria-hidden className="text-xs text-mute/50">
                              ·
                            </span>
                            <time
                              dateTime={wish.coupleRepliedAt ?? undefined}
                              className="whitespace-nowrap text-xs font-medium tabular-nums text-mute"
                            >
                              {replyTime}
                            </time>
                          </>
                        ) : null}
                      </div>

                      <p className="mt-1 whitespace-pre-line break-words text-[14.5px] leading-relaxed text-ink">
                        {wish.coupleReply}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-mute">
                        {isDeletingThis ? (
                          <>
                            <span className="font-medium text-absent-text">Hapus balasan ini?</span>
                            <button
                              type="button"
                              disabled={isSavingThis}
                              onClick={() => void submitReply(wish.id, '')}
                              className="font-semibold text-absent-text transition-colors hover:underline disabled:opacity-50"
                            >
                              {isSavingThis ? 'Menghapus…' : 'Ya, Hapus'}
                            </button>
                            <button
                              type="button"
                              disabled={isSavingThis}
                              onClick={() => setConfirmDeleteId(null)}
                              className="font-medium text-mute transition-colors hover:text-ink"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openComposer(wish)}
                              className="font-medium text-mute transition-colors hover:text-ink"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(wish.id)}
                              className="font-medium text-mute transition-colors hover:text-absent-text"
                            >
                              Hapus
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Komposer Balasan Inline Terhubung oleh Garis Thread */}
                {isComposerOpen ? (
                  <div className="grid grid-cols-[40px_1fr] gap-3">
                    <div className="flex justify-center pt-0.5">
                      {coupleMonogram ? (
                        <span
                          aria-hidden
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-solid text-[11px] font-bold text-white"
                        >
                          {coupleMonogram}
                        </span>
                      ) : (
                        <BrandMark size={32} shape="circle" decorative />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="rounded-xl border border-line bg-canvas/70 px-3 py-2.5 transition-[border-color] duration-150 focus-within:border-[var(--focus-ring)]">
                        <label htmlFor={`wish-reply-${wish.id}`} className="sr-only">
                          Balasan hangat untuk {wish.authorName}
                        </label>
                        <textarea
                          id={`wish-reply-${wish.id}`}
                          rows={2}
                          maxLength={280}
                          autoFocus
                          disabled={isSavingThis}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          onKeyDown={(e) => handleComposerKeyDown(e, wish.id)}
                          placeholder={`Tulis balasan hangat untuk ${wish.authorName}…`}
                          className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink placeholder:text-mute/75 focus-visible:shadow-none sm:text-[14.5px]"
                        />
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2">
                          <span className="text-[11px] tabular-nums text-mute">
                            {replyDraft.trim().length}/280
                            <span className="ml-2 hidden text-mute/70 sm:inline">
                              Ctrl+Enter untuk kirim
                            </span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSavingThis}
                              onClick={closeComposer}
                              className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.97] disabled:opacity-50"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isSavingThis || !replyDraft.trim()}
                              onClick={() => void submitReply(wish.id, replyDraft)}
                              className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-semibold"
                            >
                              {isSavingThis ? (
                                <Loader2 size={13} className="animate-spin" aria-hidden />
                              ) : (
                                <Send size={12} aria-hidden />
                              )}
                              <span>{replied ? 'Simpan Balasan' : 'Kirim Balasan'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

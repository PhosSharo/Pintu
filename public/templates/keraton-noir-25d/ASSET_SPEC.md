# Asset Specification — `keraton-noir-25d` (Layered 2.5D Premium Stage)

Direktori ini menampung aset visual drop-in untuk template Premium **Keraton Royal 2.5D** (`keraton-noir-25d`).
Template ini sudah memiliki panggung arsitektural bawaan yang langsung siap jual; begitu berkas dengan nama persis di bawah diletakkan ke folder ini (atau ditimpa lewat URL di `invitation_config.customAssets` pada Studio Editor), panggung 2.5D akan otomatis memuat lapisan tersebut tanpa perlu mengubah kode.

---

## Daftar Berkas & Spesifikasi Teknis (`@2x` Mobile-First `460px` Stage)

| Nama Berkas | Peran Lapisan | Dimensi Disarankan (`@2x`) | Format & Alpha | Batas Ukuran | Zona Aman (Safe Zone) |
| --- | --- | --- | --- | --- | --- |
| `bg-texture.webp` | **Layer 0** — Tekstur latar belakang beludru/damask dengan paralaks GPU `0.08×` | `920 × 1840 px` (tileable / seamless vertikal disarankan) | `.webp` (lossy q80, tanpa alpha) | `<= 180 KB` | Hindari pola kontras tinggi di tengah agar teks `#F5EFE4` tetap WCAG AAA |
| `top-arch.webp` | **Layer 1** — Bingkai lengkung ukiran atas (tersemat di puncak panggung) | `920 × 300 px` | `.webp` **transparan** (lossy q85 + alpha) | `<= 140 KB` | Sisakan `120 px` tengah-bawah transparan untuk judul mempelai |
| `side-left.webp` | **Layer 2a** — Pilaster / ukiran tepi kiri (tersemat vertikal) | `96 × 1600 px` | `.webp` **transparan** (lossy q85 + alpha) | `<= 80 KB` | Lebar visual maksimum `48 px` (`24 px` @1x) agar tidak menutupi kartu isi |
| `side-right.webp` | **Layer 2b** — Pilaster / ukiran tepi kanan (cermin atau asimetris) | `96 × 1600 px` | `.webp` **transparan** (lossy q85 + alpha) | `<= 80 KB` | Lebar visual maksimum `48 px` (`24 px` @1x) agar tidak menutupi kartu isi |
| `bottom-ornament.webp` | **Layer 3** — Ornamen latar depan bawah dengan gerak mengambang halus | `920 × 240 px` | `.webp` **transparan** (lossy q85 + alpha) | `<= 130 KB` | Puncak ornamen berada di bagian bawah agar tidak menutupi tombol dock |
| `motion-overlay.webm` | **Layer 4 (Opsional)** — Partikel kelopak / kilau emas melayang transparan | `720 × 1280 px` @ `24 fps`, durasi loop `6–10 dtk` | `.webm` (**VP9 + Alpha `yuva420p`**, tanpa trek audio) | `<= 1.2 MB` | Opasitas partikel halus (`<= 55%`) & tersebar di tepi; otomatis nonaktif pada `prefers-reduced-motion` |

---

## Panduan Ekspor & Optimasi

### 1. Ekspor Transparent `.webp` dari PNG Master
Gunakan `cwebp` (libwebp) dari berkas PNG 32-bit transparan:

```bash
cwebp -q 84 -alpha_q 90 -m 6 top-arch.png -o top-arch.webp
cwebp -q 84 -alpha_q 90 -m 6 side-left.png -o side-left.webp
cwebp -q 84 -alpha_q 90 -m 6 side-right.png -o side-right.webp
cwebp -q 84 -alpha_q 90 -m 6 bottom-ornament.png -o bottom-ornament.webp
cwebp -q 80 -m 6 bg-texture.png -o bg-texture.webp
```

### 2. Ekspor Transparent Looping `.webm` (VP9 Alpha)
Dari rangkaian PNG transparan (`frame_0001.png` ...) atau ProRes 4444 (`.mov`) dengan saluran alpha:

```bash
ffmpeg -i motion-master.mov \
  -c:v libvpx-vp9 \
  -pix_fmt yuva420p \
  -b:v 650k -maxrate 900k -bufsize 1200k \
  -r 24 -an -auto-alt-ref 0 \
  motion-overlay.webm
```

> **Catatan Kompatibilitas:**
> - Tanpa trek audio (`-an`) agar `autoPlay loop muted playsInline` berjalan mulus di semua peramban.
> - Template ini otomatis mendeteksi keberadaan berkas secara progresif (`onLoad`/`onError`): jika berkas belum diletakkan di direktori ini, tidak akan muncul ikon gambar rusak dan arsitektur SVG emas bawaan langsung tampil.
> - Untuk tema kustom per klien (white-label / bespoke wedding), setiap lapisan juga dapat ditimpa langsung lewat URL S3/R2 pada panel **Aset 2.5D** di NERO Invitation Studio.

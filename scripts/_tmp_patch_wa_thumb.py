from pathlib import Path

p = Path("src/features/invitation/schema.ts")
t = p.read_text(encoding="utf-8")

old_import = (
    "import { formatDate, formatTableBadgeLabel } from '../../lib/format'\n"
    "import type { InvitationConfig, InvitationVideoMode } from '../../data/types'"
)
new_import = (
    "import { formatDate, formatTableBadgeLabel } from '../../lib/format'\n"
    "import type { InvitationConfig, InvitationVideoMode } from '../../data/types'\n"
    "import {\n"
    "  resolveWaShareThumbnail,\n"
    "  toAbsoluteHttpsUrl,\n"
    "  type WaShareThumbnailResult,\n"
    "  type WaShareThumbnailSource,\n"
    "} from '../../lib/waShareThumbnail'\n"
    "\n"
    "export { resolveWaShareThumbnail, toAbsoluteHttpsUrl }\n"
    "export type { WaShareThumbnailResult, WaShareThumbnailSource }"
)
if old_import not in t:
    raise SystemExit("import block not found")
t = t.replace(old_import, new_import, 1)

old_iface = (
    "  /** Foto latar khusus panggung kiri desktop/lanskap (opsional; fallback ke galeri / foto lanskap bawaan template). */\n"
    "  desktopBackdropUrl: string\n"
)
new_iface = (
    "  /** Foto latar khusus panggung kiri desktop/lanskap (opsional; fallback ke galeri / foto lanskap bawaan template). */\n"
    "  desktopBackdropUrl: string\n"
    "  /** Thumbnail kustom pratinjau tautan WhatsApp (kosong = pakai sampul potret undangan). */\n"
    "  waShareThumbnailUrl: string\n"
)
if old_iface not in t:
    raise SystemExit("interface field not found")
t = t.replace(old_iface, new_iface, 1)

old_ret = (
    "    version: 2,\n"
    "    desktopBackdropUrl: cleanStr(r.desktopBackdropUrl) || cleanStr(rawCover.desktopBackdropUrl),\n"
    "    sync: syncMeta,\n"
)
new_ret = (
    "    version: 2,\n"
    "    desktopBackdropUrl: cleanStr(r.desktopBackdropUrl) || cleanStr(rawCover.desktopBackdropUrl),\n"
    "    waShareThumbnailUrl: cleanStr(r.waShareThumbnailUrl),\n"
    "    sync: syncMeta,\n"
)
if old_ret not in t:
    raise SystemExit("hydrate return not found")
t = t.replace(old_ret, new_ret, 1)

old_ser = (
    "    version: 2,\n"
    "    desktopBackdropUrl: cfg.desktopBackdropUrl.trim() || undefined,\n"
    "    sync: cfg.sync,\n"
)
new_ser = (
    "    version: 2,\n"
    "    desktopBackdropUrl: cfg.desktopBackdropUrl.trim() || undefined,\n"
    "    waShareThumbnailUrl: cfg.waShareThumbnailUrl.trim() || undefined,\n"
    "    sync: cfg.sync,\n"
)
if old_ser not in t:
    raise SystemExit("serialize not found")
t = t.replace(old_ser, new_ser, 1)

p.write_text(t, encoding="utf-8")
print("schema.ts patched")

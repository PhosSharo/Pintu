#!/usr/bin/env python3
"""
Skrip pembuat Panduan Referensi Pengguna Pintu (.docx).

Menghasilkan `docs/guidebook/Panduan-Referensi-Pintu.docx` dengan tata letak
manual perangkat lunak profesional (gaya DaVinci Resolve Reference Manual),
100% dapat disunting di Microsoft Word dan Google Docs menggunakan gaya bawaan.

Penggunaan:
    python scripts/build_guidebook.py
"""

from __future__ import annotations

import io
import os
import re
import textwrap
from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor


# ---------------------------------------------------------------------------
# Jalur berkas & konstanta desain
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
GUIDEBOOK_DIR = REPO_ROOT / "docs" / "guidebook"
SCREENSHOTS_DIR = GUIDEBOOK_DIR / "screenshots"
OUTPUT_DOCX = GUIDEBOOK_DIR / "Panduan-Referensi-Pintu.docx"

DOC_TITLE = "Pintu"
DOC_SUBTITLE = "Panduan Referensi Pengguna"
DOC_VERSION = "1.0"
DOC_RELEASE_DATE = "27 Desember 2026"

FONT_FAMILY = "Segoe UI"

# Palet warna manual
HEX_H1 = "2F5D4B"
HEX_H2 = "1F3D32"
HEX_H3 = "2B2B2B"
HEX_BODY = "222222"
HEX_MUTE = "5B635F"
HEX_BORDER = "DDD8CE"
HEX_CALLOUT_BG = "F5F2EB"
HEX_CALLOUT_BORDER = "2F5D4B"
HEX_TABLE_HEADER = "EDF3F0"
HEX_TABLE_ALT = "FAF9F6"
HEX_COVER_BG = "F5F2EB"

RGB_H1 = RGBColor(0x2F, 0x5D, 0x4B)
RGB_H2 = RGBColor(0x1F, 0x3D, 0x32)
RGB_H3 = RGBColor(0x2B, 0x2B, 0x2B)
RGB_BODY = RGBColor(0x22, 0x22, 0x22)
RGB_MUTE = RGBColor(0x5B, 0x63, 0x5F)

# Dimensi halaman A4 Portrait dengan margin 2,2 cm (lebar isi = 16,6 cm)
PAGE_WIDTH_CM = 21.0
PAGE_HEIGHT_CM = 29.7
MARGIN_CM = 2.2
CONTENT_WIDTH_CM = PAGE_WIDTH_CM - (MARGIN_CM * 2)  # 16.6 cm
LANDSCAPE_IMG_WIDTH_CM = 16.2
PORTRAIT_IMG_WIDTH_CM = 7.4


# ---------------------------------------------------------------------------
# Utilitas XML OOXML
# ---------------------------------------------------------------------------

def set_font_family(rPr_parent, font_name: str = FONT_FAMILY) -> None:
    """Menetapkan nama fon secara konsisten pada rFonts (ascii, hAnsi, cs)."""
    rPr = rPr_parent.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), font_name)
    rFonts.set(qn("w:hAnsi"), font_name)
    rFonts.set(qn("w:cs"), font_name)
    rFonts.set(qn("w:eastAsia"), font_name)


def set_paragraph_border(
    paragraph,
    *,
    bottom: tuple[str, int, int] | None = None,
    top: tuple[str, int, int] | None = None,
) -> None:
    """Menambahkan garis tipis atas/bawah pada paragraf. Tuple: (hex_color, sz_eighth_pt, space_pt)."""
    pPr = paragraph._p.get_or_add_pPr()
    pBdr = pPr.find(qn("w:pBdr"))
    if pBdr is None:
        pBdr = OxmlElement("w:pBdr")
        pPr.append(pBdr)
    for side, spec in (("top", top), ("bottom", bottom)):
        if spec is None:
            continue
        color, sz, space = spec
        el = pBdr.find(qn(f"w:{side}"))
        if el is None:
            el = OxmlElement(f"w:{side}")
            pBdr.append(el)
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), str(space))
        el.set(qn("w:color"), color)


def set_cell_shading(cell, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn("w:shd"))
    if shd is not None:
        tcPr.remove(shd)
    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>'))


def set_cell_margins(cell, *, top: int = 90, bottom: int = 90, left: int = 130, right: int = 130) -> None:
    """Mengatur padding sel dalam satuan dxa (1 pt = 20 dxa)."""
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = tcPr.find(qn("w:tcMar"))
    if tcMar is not None:
        tcPr.remove(tcMar)
    tcMar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
        node = OxmlElement(f"w:{side}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tcMar.append(node)
    tcPr.append(tcMar)


def set_cell_borders(
    cell,
    *,
    top: tuple[str, str, int] | None = None,
    bottom: tuple[str, str, int] | None = None,
    left: tuple[str, str, int] | None = None,
    right: tuple[str, str, int] | None = None,
) -> None:
    """Mengatur garis tepi sel. Tuple: (val, color_hex, sz_eighth_pt)."""
    tcPr = cell._tc.get_or_add_tcPr()
    tcBorders = tcPr.find(qn("w:tcBorders"))
    if tcBorders is not None:
        tcPr.remove(tcBorders)
    tcBorders = OxmlElement("w:tcBorders")
    for side, spec in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        if spec is None:
            continue
        val, color, sz = spec
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), val)
        if val != "none":
            el.set(qn("w:sz"), str(sz))
            el.set(qn("w:space"), "0")
            el.set(qn("w:color"), color)
        tcBorders.append(el)
    tcPr.append(tcBorders)


def set_table_borders(table, color: str = HEX_BORDER, sz: int = 4, val: str = "single") -> None:
    tblPr = table._tbl.tblPr
    existing = tblPr.find(qn("w:tblBorders"))
    if existing is not None:
        tblPr.remove(existing)
    if val == "none":
        xml = (
            f'<w:tblBorders {nsdecls("w")}>'
            '<w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>'
            '<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>'
            "</w:tblBorders>"
        )
    else:
        xml = (
            f'<w:tblBorders {nsdecls("w")}>'
            f'<w:top w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            f'<w:left w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            f'<w:bottom w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            f'<w:right w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            f'<w:insideH w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            f'<w:insideV w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
            "</w:tblBorders>"
        )
    tblPr.append(parse_xml(xml))


def set_row_cant_split(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:cantSplit")) is None:
        trPr.append(OxmlElement("w:cantSplit"))


def set_row_header(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:tblHeader")) is None:
        trPr.append(OxmlElement("w:tblHeader"))


def set_table_width_cm(table, width_cm: float) -> None:
    tblPr = table._tbl.tblPr
    tblW = tblPr.find(qn("w:tblW"))
    if tblW is not None:
        tblPr.remove(tblW)
    dxa = int(round(width_cm * 566.929))
    tblPr.append(parse_xml(f'<w:tblW {nsdecls("w")} w:w="{dxa}" w:type="dxa"/>'))


def set_cell_width_cm(cell, width_cm: float) -> None:
    cell.width = Cm(width_cm)
    tcPr = cell._tc.get_or_add_tcPr()
    tcW = tcPr.find(qn("w:tcW"))
    if tcW is not None:
        tcPr.remove(tcW)
    dxa = int(round(width_cm * 566.929))
    tcPr.append(parse_xml(f'<w:tcW {nsdecls("w")} w:w="{dxa}" w:type="dxa"/>'))


def set_table_fixed_layout(table) -> None:
    tblPr = table._tbl.tblPr
    existing = tblPr.find(qn("w:tblLayout"))
    if existing is not None:
        tblPr.remove(existing)
    tblPr.append(parse_xml(f'<w:tblLayout {nsdecls("w")} w:type="fixed"/>'))


def set_table_col_widths_cm(table, widths_cm: Sequence[float]) -> None:
    """Menetapkan lebar kolom pada tblGrid, tblW, dan seluruh sel agar fixed layout presisi."""
    set_table_fixed_layout(table)
    set_table_width_cm(table, sum(widths_cm))
    tblGrid = table._tbl.find(qn("w:tblGrid"))
    if tblGrid is not None:
        table._tbl.remove(tblGrid)
    new_grid = OxmlElement("w:tblGrid")
    for w_cm in widths_cm:
        col = OxmlElement("w:gridCol")
        col.set(qn("w:w"), str(int(round(w_cm * 566.929))))
        new_grid.append(col)
    tblPr = table._tbl.tblPr
    tblPr.addnext(new_grid)
    for row in table.rows:
        for idx, w_cm in enumerate(widths_cm):
            set_cell_width_cm(row.cells[idx], w_cm)


def add_word_field(paragraph, instruction: str, *, font_size_pt: float = 8.5, color: RGBColor = RGB_MUTE) -> None:
    """Menyisipkan bidang otomatis Word (seperti PAGE atau NUMPAGES)."""
    run_begin = paragraph.add_run()
    run_begin.font.name = FONT_FAMILY
    run_begin.font.size = Pt(font_size_pt)
    run_begin.font.color.rgb = color
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    run_begin._r.append(fld_begin)

    run_instr = paragraph.add_run()
    run_instr.font.name = FONT_FAMILY
    run_instr.font.size = Pt(font_size_pt)
    run_instr.font.color.rgb = color
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = f" {instruction} "
    run_instr._r.append(instr)

    run_sep = paragraph.add_run()
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    run_sep._r.append(fld_sep)

    run_placeholder = paragraph.add_run("1")
    run_placeholder.font.name = FONT_FAMILY
    run_placeholder.font.size = Pt(font_size_pt)
    run_placeholder.font.color.rgb = color

    run_end = paragraph.add_run()
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run_end._r.append(fld_end)


def enable_update_fields_on_open(doc: Document) -> None:
    """Menginstruksikan Word memperbarui seluruh bidang (termasuk Daftar Isi) saat dibuka."""
    settings = doc.settings.element
    if settings.find(qn("w:updateFields")) is None:
        el = OxmlElement("w:updateFields")
        el.set(qn("w:val"), "true")
        settings.append(el)


# ---------------------------------------------------------------------------
# Penomoran prosedur asli Word (mulai ulang 1. pada setiap prosedur)
# ---------------------------------------------------------------------------

class NumberingAllocator:
    """Membuat daftar bernomor asli Word dengan penomoran ulang otomatis per prosedur."""

    def __init__(self, doc: Document) -> None:
        self.doc = doc
        self.numbering = doc.part.numbering_part.numbering_definitions._numbering
        self.decimal_abstract_id = self._create_decimal_abstract_num()
        self.bullet_abstract_id = self._create_bullet_abstract_num()
        self.bullet_num_id = self._create_num(self.bullet_abstract_id, restart=False)

    def _next_id(self, tag: str, attr: str) -> int:
        ids = []
        for el in self.numbering.findall(qn(tag)):
            raw = el.get(qn(attr))
            if raw and raw.isdigit():
                ids.append(int(raw))
        return (max(ids) + 1) if ids else 1

    def _create_decimal_abstract_num(self) -> int:
        abs_id = self._next_id("w:abstractNum", "w:abstractNumId")
        xml = f"""
        <w:abstractNum {nsdecls("w")} w:abstractNumId="{abs_id}">
          <w:multiLevelType w:val="singleLevel"/>
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="decimal"/>
            <w:lvlText w:val="%1."/>
            <w:lvlJc w:val="left"/>
            <w:pPr>
              <w:ind w:left="420" w:hanging="280"/>
            </w:pPr>
            <w:rPr>
              <w:rFonts w:ascii="{FONT_FAMILY}" w:hAnsi="{FONT_FAMILY}" w:cs="{FONT_FAMILY}"/>
              <w:b/>
              <w:color w:val="{HEX_H1}"/>
            </w:rPr>
          </w:lvl>
        </w:abstractNum>
        """
        self.numbering.append(parse_xml(xml))
        return abs_id

    def _create_bullet_abstract_num(self) -> int:
        abs_id = self._next_id("w:abstractNum", "w:abstractNumId")
        xml = f"""
        <w:abstractNum {nsdecls("w")} w:abstractNumId="{abs_id}">
          <w:multiLevelType w:val="singleLevel"/>
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="bullet"/>
            <w:lvlText w:val="-"/>
            <w:lvlJc w:val="left"/>
            <w:pPr>
              <w:ind w:left="360" w:hanging="220"/>
            </w:pPr>
            <w:rPr>
              <w:rFonts w:ascii="{FONT_FAMILY}" w:hAnsi="{FONT_FAMILY}" w:cs="{FONT_FAMILY}"/>
              <w:b/>
              <w:color w:val="{HEX_H1}"/>
            </w:rPr>
          </w:lvl>
        </w:abstractNum>
        """
        self.numbering.append(parse_xml(xml))
        return abs_id

    def _create_num(self, abstract_id: int, *, restart: bool = True) -> int:
        num_id = self._next_id("w:num", "w:numId")
        override = (
            '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>'
            if restart
            else ""
        )
        xml = (
            f'<w:num {nsdecls("w")} w:numId="{num_id}">'
            f'<w:abstractNumId w:val="{abstract_id}"/>'
            f"{override}"
            "</w:num>"
        )
        self.numbering.append(parse_xml(xml))
        return num_id

    def new_decimal_list_id(self) -> int:
        return self._create_num(self.decimal_abstract_id, restart=True)

    @staticmethod
    def apply_num_id(paragraph, num_id: int) -> None:
        pPr = paragraph._p.get_or_add_pPr()
        numPr = pPr.find(qn("w:numPr"))
        if numPr is not None:
            pPr.remove(numPr)
        pPr.append(
            parse_xml(
                f'<w:numPr {nsdecls("w")}>'
                '<w:ilvl w:val="0"/>'
                f'<w:numId w:val="{num_id}"/>'
                "</w:numPr>"
            )
        )


# ---------------------------------------------------------------------------
# Parser teks kaya (**tebal**, *miring*, dan `kode`)
# ---------------------------------------------------------------------------

INLINE_TOKEN_RE = re.compile(r"(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)")


def add_rich_runs(
    paragraph,
    text: str,
    *,
    font_size_pt: float = 10.0,
    color: RGBColor = RGB_BODY,
    base_bold: bool = False,
    base_italic: bool = False,
) -> None:
    """Memecah teks bertanda **tebal**, *miring*, dan `kode` menjadi run Word native."""
    pos = 0
    for match in INLINE_TOKEN_RE.finditer(text):
        if match.start() > pos:
            r = paragraph.add_run(text[pos : match.start()])
            _style_run(r, font_size_pt, color, base_bold, base_italic)
        tok = match.group(0)
        if tok.startswith("**") and tok.endswith("**"):
            r = paragraph.add_run(tok[2:-2])
            _style_run(r, font_size_pt, color, True, base_italic)
        elif tok.startswith("`") and tok.endswith("`"):
            r = paragraph.add_run(tok[1:-1])
            _style_run(r, max(font_size_pt - 0.5, 8.5), RGB_H2, False, False, font_name="Consolas")
        else:
            r = paragraph.add_run(tok[1:-1])
            _style_run(r, font_size_pt, color, base_bold, True)
        pos = match.end()
    if pos < len(text):
        r = paragraph.add_run(text[pos:])
        _style_run(r, font_size_pt, color, base_bold, base_italic)


def _style_run(
    run,
    font_size_pt: float,
    color: RGBColor,
    bold: bool,
    italic: bool,
    *,
    font_name: str = FONT_FAMILY,
) -> None:
    run.font.name = font_name
    run.font.size = Pt(font_size_pt)
    run.font.color.rgb = color
    run.bold = bold
    run.italic = italic
    set_font_family(run._r, font_name)


# ---------------------------------------------------------------------------
# Generator kerangka penanda tangkapan layar proporsional (Pillow)
# ---------------------------------------------------------------------------

def _load_pil_font(size: int, *, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\calibrib.ttf",
            r"C:\Windows\Fonts\arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\calibri.ttf",
            r"C:\Windows\Fonts\arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def build_placeholder_png(
    filename: str,
    orientation: str,
    summary: str,
) -> io.BytesIO:
    """
    Membuat gambar penanda proporsional (16:10 untuk landscape 1280x800,
    9:19,5 untuk portrait 390x844) apabila PNG asli belum tersedia.
    """
    is_portrait = orientation.lower() == "portrait"
    if is_portrait:
        width, height = 585, 1266  # skala 1,5x dari 390x844 (rasio 9:19,5 presisi)
        res_label = "Portrait 390×844 (Rasio 9:19,5)"
        badge_text = "PENANDA TANGKAPAN LAYAR PONSEL"
        wrap_chars = 30
    else:
        width, height = 1280, 800  # rasio 16:10 presisi
        res_label = "Landscape 1280×800 (Rasio 16:10)"
        badge_text = "PENANDA TANGKAPAN LAYAR"
        wrap_chars = 56

    img = Image.new("RGB", (width, height), (247, 245, 240))
    draw = ImageDraw.Draw(img)

    # Bilah tajuk tipis atas bergaya bingkai perangkat lunak
    bar_h = 56 if is_portrait else 48
    draw.rectangle([(0, 0), (width, bar_h)], fill=(237, 243, 240))
    draw.line([(0, bar_h), (width, bar_h)], fill=(216, 212, 202), width=2)

    # Garis bingkai bagian dalam putus-putus halus
    pad = 26 if is_portrait else 32
    x0, y0, x1, y1 = pad, bar_h + pad, width - pad, height - pad
    dash = 14
    gap = 10
    border_col = (196, 190, 179)
    for x in range(x0, x1, dash + gap):
        draw.line([(x, y0), (min(x + dash, x1), y0)], fill=border_col, width=2)
        draw.line([(x, y1), (min(x + dash, x1), y1)], fill=border_col, width=2)
    for y in range(y0, y1, dash + gap):
        draw.line([(x0, y), (x0, min(y + dash, y1))], fill=border_col, width=2)
        draw.line([(x1, y), (x1, min(y + dash, y1))], fill=border_col, width=2)

    # Garis luar tipis
    draw.rectangle([(0, 0), (width - 1, height - 1)], outline=(221, 216, 206), width=2)

    def _fit_font(text_val: str, start_size: int, *, bold: bool = False, min_size: int = 12):
        max_w = width - (pad * 2) - 44
        size = start_size
        while size >= min_size:
            f = _load_pil_font(size, bold=bold)
            bb = draw.textbbox((0, 0), text_val, font=f)
            if (bb[2] - bb[0]) <= max_w:
                return f
            size -= 2
        return _load_pil_font(min_size, bold=bold)

    font_bar = _load_pil_font(20 if is_portrait else 18, bold=True)
    font_badge = _fit_font(badge_text, 20 if is_portrait else 18, bold=True)
    font_file = _fit_font(filename, 28 if is_portrait else 36, bold=True)
    font_res = _fit_font(res_label, 22 if is_portrait else 24, bold=False)
    font_desc = _load_pil_font(20 if is_portrait else 22, bold=False)
    foot_text = (
        "Simpan PNG di docs/guidebook/screenshots/"
        if is_portrait
        else "Letakkan PNG di docs/guidebook/screenshots/ lalu jalankan python scripts/build_guidebook.py"
    )
    font_foot = _fit_font(foot_text, 17, bold=False)

    # Label bilah atas
    draw.text((pad, (bar_h - 22) // 2), "Pintu", fill=(47, 93, 75), font=font_bar)

    # Blok teks terpusat
    wrapped_desc = textwrap.wrap(summary, width=wrap_chars)
    lines: list[tuple[str, ImageFont.ImageFont, tuple[int, int, int], int]] = [
        (badge_text, font_badge, (47, 93, 75), 22),
        (filename, font_file, (31, 61, 50), 18),
        (res_label, font_res, (78, 86, 82), 34),
    ]
    for ln in wrapped_desc:
        lines.append((ln, font_desc, (50, 50, 50), 10))

    total_h = 0
    measured = []
    for text_line, fnt, col, spacing in lines:
        bbox = draw.textbbox((0, 0), text_line, font=fnt)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        measured.append((text_line, fnt, col, spacing, tw, th))
        total_h += th + spacing

    content_top = bar_h + pad
    content_bottom = height - pad - 56
    cur_y = content_top + max(20, (content_bottom - content_top - total_h) // 2)

    for text_line, fnt, col, spacing, tw, th in measured:
        draw.text(((width - tw) // 2, cur_y), text_line, fill=col, font=fnt)
        cur_y += th + spacing

    # Garis pemisah tipis dan petunjuk penyimpanan berkas di bawah
    fbbox = draw.textbbox((0, 0), foot_text, font=font_foot)
    ftw = fbbox[2] - fbbox[0]
    draw.text(((width - ftw) // 2, height - pad - 34), foot_text, fill=(115, 120, 117), font=font_foot)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Pembangun Dokumen Manual
# ---------------------------------------------------------------------------

class ManualBuilder:
    def __init__(self) -> None:
        self.doc = Document()
        self.num = NumberingAllocator(self.doc)
        self.toc_entries: list[tuple[int, str]] = []
        self.figure_count = 0
        self.landscape_figures = 0
        self.portrait_figures = 0
        self.real_images_used = 0
        self.placeholders_used = 0

        self._configure_styles()
        self._configure_first_section()
        enable_update_fields_on_open(self.doc)

    def _configure_styles(self) -> None:
        normal = self.doc.styles["Normal"]
        normal.font.name = FONT_FAMILY
        normal.font.size = Pt(10)
        normal.font.color.rgb = RGB_BODY
        set_font_family(normal.element, FONT_FAMILY)
        pf = normal.paragraph_format
        pf.line_spacing = 1.15
        pf.space_before = Pt(0)
        pf.space_after = Pt(5)

        h1 = self.doc.styles["Heading 1"]
        h1.font.name = FONT_FAMILY
        h1.font.size = Pt(17)
        h1.font.bold = True
        h1.font.color.rgb = RGB_H1
        set_font_family(h1.element, FONT_FAMILY)
        h1.paragraph_format.space_before = Pt(0)
        h1.paragraph_format.space_after = Pt(10)
        h1.paragraph_format.keep_with_next = True
        h1.paragraph_format.page_break_before = False  # Setiap bagian dimulai dengan section break baru
        pPr = h1.element.get_or_add_pPr()
        pBdr = parse_xml(
            f'<w:pBdr {nsdecls("w")}>'
            f'<w:bottom w:val="single" w:sz="6" w:space="4" w:color="{HEX_H1}"/>'
            "</w:pBdr>"
        )
        pPr.append(pBdr)

        h2 = self.doc.styles["Heading 2"]
        h2.font.name = FONT_FAMILY
        h2.font.size = Pt(12.5)
        h2.font.bold = True
        h2.font.color.rgb = RGB_H2
        set_font_family(h2.element, FONT_FAMILY)
        h2.paragraph_format.space_before = Pt(13)
        h2.paragraph_format.space_after = Pt(4)
        h2.paragraph_format.keep_with_next = True

        h3 = self.doc.styles["Heading 3"]
        h3.font.name = FONT_FAMILY
        h3.font.size = Pt(10.5)
        h3.font.bold = True
        h3.font.color.rgb = RGB_H3
        set_font_family(h3.element, FONT_FAMILY)
        h3.paragraph_format.space_before = Pt(9)
        h3.paragraph_format.space_after = Pt(3)
        h3.paragraph_format.keep_with_next = True

    def _apply_a4_margins(self, section) -> None:
        section.orientation = WD_ORIENT.PORTRAIT
        section.page_width = Cm(PAGE_WIDTH_CM)
        section.page_height = Cm(PAGE_HEIGHT_CM)
        section.top_margin = Cm(MARGIN_CM)
        section.bottom_margin = Cm(MARGIN_CM)
        section.left_margin = Cm(MARGIN_CM)
        section.right_margin = Cm(MARGIN_CM)
        section.header_distance = Cm(1.1)
        section.footer_distance = Cm(1.1)

    def _configure_first_section(self) -> None:
        sec = self.doc.sections[0]
        self._apply_a4_margins(sec)
        sec.different_first_page_header_footer = True

    def _set_running_header(self, section, section_name: str) -> None:
        section.header.is_linked_to_previous = False
        hdr = section.header
        p = hdr.paragraphs[0]
        p.text = ""
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(4)
        set_paragraph_border(p, bottom=(HEX_BORDER, 4, 4))
        r1 = p.add_run(f"{section_name}  |  ")
        _style_run(r1, 8.5, RGB_H1, True, False)
        r2 = p.add_run(f"{DOC_TITLE} — {DOC_SUBTITLE}")
        _style_run(r2, 8.5, RGB_MUTE, False, False)

    def _set_running_footer(self, section) -> None:
        section.footer.is_linked_to_previous = False
        ftr = section.footer
        p0 = ftr.paragraphs[0]
        p0.text = ""
        p0.paragraph_format.space_before = Pt(0)
        p0.paragraph_format.space_after = Pt(0)

        # Tabel 2 kolom tanpa garis selain garis tipis atas agar kiri & kanan sejajar presisi
        tbl = ftr.add_table(rows=1, cols=2, width=Cm(CONTENT_WIDTH_CM))
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, [CONTENT_WIDTH_CM * 0.65, CONTENT_WIDTH_CM * 0.35])
        set_table_borders(tbl, val="none")

        left_cell = tbl.cell(0, 0)
        right_cell = tbl.cell(0, 1)
        set_cell_margins(left_cell, top=60, bottom=0, left=0, right=0)
        set_cell_margins(right_cell, top=60, bottom=0, left=0, right=0)
        set_cell_borders(left_cell, top=("single", HEX_BORDER, 4))
        set_cell_borders(right_cell, top=("single", HEX_BORDER, 4))

        lp = left_cell.paragraphs[0]
        lp.alignment = WD_ALIGN_PARAGRAPH.LEFT
        lp.paragraph_format.space_before = Pt(0)
        lp.paragraph_format.space_after = Pt(0)
        rl = lp.add_run(DOC_SUBTITLE)
        _style_run(rl, 8.5, RGB_MUTE, False, False)

        rp = right_cell.paragraphs[0]
        rp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        rp.paragraph_format.space_before = Pt(0)
        rp.paragraph_format.space_after = Pt(0)
        r_pre = rp.add_run("Halaman ")
        _style_run(r_pre, 8.5, RGB_MUTE, False, False)
        add_word_field(rp, "PAGE", font_size_pt=8.5, color=RGB_MUTE)
        r_mid = rp.add_run(" dari ")
        _style_run(r_mid, 8.5, RGB_MUTE, False, False)
        add_word_field(rp, "NUMPAGES", font_size_pt=8.5, color=RGB_MUTE)

        # Hapus paragraf kosong bawaan di atas tabel footer agar ruang footer rapat
        p0._element.getparent().remove(p0._element)

    # -----------------------------------------------------------------------
    # Halaman Sampul & Daftar Isi
    # -----------------------------------------------------------------------

    def add_cover_page(self) -> None:
        # Pita aksen atas hijau tua
        band = self.doc.add_table(rows=1, cols=1)
        band.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(band, [CONTENT_WIDTH_CM])
        set_table_borders(band, val="none")
        cell = band.cell(0, 0)
        set_cell_shading(cell, HEX_H1)
        set_cell_margins(cell, top=50, bottom=50, left=0, right=0)
        p_bar = cell.paragraphs[0]
        p_bar.paragraph_format.space_after = Pt(0)
        r_bar = p_bar.add_run(" ")
        _style_run(r_bar, 4, RGBColor(0xFF, 0xFF, 0xFF), False, False)

        # Jarak vertikal lapang bergaya manual teknis
        spacer = self.doc.add_paragraph()
        spacer.paragraph_format.space_before = Pt(46)
        spacer.paragraph_format.space_after = Pt(0)

        kicker = self.doc.add_paragraph()
        kicker.paragraph_format.space_after = Pt(8)
        rk = kicker.add_run("DOKUMENTASI PERANGKAT LUNAK")
        _style_run(rk, 10, RGB_H1, True, False)

        title_p = self.doc.add_paragraph()
        title_p.paragraph_format.space_before = Pt(0)
        title_p.paragraph_format.space_after = Pt(4)
        rt = title_p.add_run(DOC_TITLE)
        _style_run(rt, 42, RGB_H2, True, False)

        sub_p = self.doc.add_paragraph()
        sub_p.paragraph_format.space_before = Pt(0)
        sub_p.paragraph_format.space_after = Pt(18)
        set_paragraph_border(sub_p, bottom=(HEX_H1, 8, 12))
        rs = sub_p.add_run(DOC_SUBTITLE)
        _style_run(rs, 18, RGB_H1, False, False)

        desc = self.doc.add_paragraph()
        desc.paragraph_format.space_before = Pt(12)
        desc.paragraph_format.space_after = Pt(10)
        desc.paragraph_format.line_spacing = 1.35
        add_rich_runs(
            desc,
            "Pintu adalah perangkat lunak operasional pengelolaan acara untuk pencatatan kehadiran tamu, "
            "pengaturan meja dan kursi, penyusunan denah ruangan interaktif, pemantauan susunan acara "
            "(rundown), penyediaan Kartu Akses Tamu digital, serta kolaborasi foto pada Album Acara.",
            font_size_pt=11,
            color=RGB_BODY,
        )

        desc2 = self.doc.add_paragraph()
        desc2.paragraph_format.space_after = Pt(42)
        desc2.paragraph_format.line_spacing = 1.35
        add_rich_runs(
            desc2,
            "Panduan referensi ini disusun sebagai acuan kerja harian bagi **Admin**, petugas "
            "**Meja Registrasi**, **Usher**, **Usher Utama**, serta operator penyedia layanan.",
            font_size_pt=10.5,
            color=RGB_MUTE,
        )

        # Kartu metadata sampul
        meta_rows = [
            ("Perangkat Lunak", DOC_TITLE),
            ("Jenis Dokumen", DOC_SUBTITLE),
            ("Versi", DOC_VERSION),
            ("Tanggal Rilis", DOC_RELEASE_DATE),
            ("Peran Pengguna", "Admin, Meja Registrasi, Usher, Usher Utama, Pengelola Utama"),
            ("Perangkat Sasaran", "Tablet dan Komputer (Ruang Kerja & Panel Admin); Ponsel (Undangan & Album); Proyektor"),
        ]
        tbl = self.doc.add_table(rows=len(meta_rows), cols=2)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, [4.8, CONTENT_WIDTH_CM - 4.8])
        set_table_borders(tbl, color=HEX_BORDER, sz=4, val="single")

        for idx, (label, val) in enumerate(meta_rows):
            row = tbl.rows[idx]
            set_row_cant_split(row)
            c0, c1 = row.cells[0], row.cells[1]
            set_cell_shading(c0, HEX_COVER_BG)
            set_cell_shading(c1, "FFFFFF")
            set_cell_margins(c0, top=95, bottom=95, left=140, right=120)
            set_cell_margins(c1, top=95, bottom=95, left=140, right=140)
            p0 = c0.paragraphs[0]
            p0.paragraph_format.space_after = Pt(0)
            r0 = p0.add_run(label)
            _style_run(r0, 9.5, RGB_H2, True, False)
            p1 = c1.paragraphs[0]
            p1.paragraph_format.space_after = Pt(0)
            r1 = p1.add_run(val)
            _style_run(r1, 9.5, RGB_BODY, False, False)

    def add_toc_section(self, planned_toc: Sequence[tuple[int, str]]) -> None:
        sec = self.doc.add_section(WD_SECTION.NEW_PAGE)
        self._apply_a4_margins(sec)
        sec.different_first_page_header_footer = False
        self._set_running_header(sec, "Daftar Isi")
        self._set_running_footer(sec)

        # Tajuk Daftar Isi tidak memakai gaya Heading 1 agar tidak masuk ke bidang TOC sendiri
        p_title = self.doc.add_paragraph()
        p_title.paragraph_format.space_before = Pt(0)
        p_title.paragraph_format.space_after = Pt(12)
        p_title.paragraph_format.keep_with_next = True
        set_paragraph_border(p_title, bottom=(HEX_H1, 6, 4))
        rt = p_title.add_run("Daftar Isi")
        _style_run(rt, 17, RGB_H1, True, False)

        # Bidang TOC native Word (TOC \o "1-2" \h \z \u) dengan pratinjau terstruktur
        p_open = self.doc.add_paragraph()
        p_open.paragraph_format.space_after = Pt(2)
        r_begin = p_open.add_run()
        fld_begin = OxmlElement("w:fldChar")
        fld_begin.set(qn("w:fldCharType"), "begin")
        fld_begin.set(qn("w:dirty"), "true")
        r_begin._r.append(fld_begin)

        r_instr = p_open.add_run()
        instr = OxmlElement("w:instrText")
        instr.set(qn("xml:space"), "preserve")
        instr.text = ' TOC \\o "1-2" \\h \\z \\u '
        r_instr._r.append(instr)

        r_sep = p_open.add_run()
        fld_sep = OxmlElement("w:fldChar")
        fld_sep.set(qn("w:fldCharType"), "separate")
        r_sep._r.append(fld_sep)

        # Isi terstruktur awal di dalam bidang TOC (langsung terbaca dan otomatis diganti saat Word memperbarui bidang)
        for level, heading_text in planned_toc:
            p_item = self.doc.add_paragraph()
            p_item.paragraph_format.line_spacing = 1.05
            if level == 1:
                p_item.paragraph_format.space_before = Pt(3.2)
                p_item.paragraph_format.space_after = Pt(0.5)
                p_item.paragraph_format.left_indent = Cm(0)
                r = p_item.add_run(heading_text)
                _style_run(r, 9.6, RGB_H2, True, False)
            else:
                p_item.paragraph_format.space_before = Pt(0)
                p_item.paragraph_format.space_after = Pt(0.4)
                p_item.paragraph_format.left_indent = Cm(0.65)
                r = p_item.add_run(heading_text)
                _style_run(r, 8.8, RGB_MUTE, False, False)

        p_close = self.doc.add_paragraph()
        p_close.paragraph_format.space_before = Pt(1)
        p_close.paragraph_format.space_after = Pt(4)
        r_end = p_close.add_run()
        fld_end = OxmlElement("w:fldChar")
        fld_end.set(qn("w:fldCharType"), "end")
        r_end._r.append(fld_end)

        p_note = self.doc.add_paragraph()
        p_note.paragraph_format.space_before = Pt(4)
        p_note.paragraph_format.space_after = Pt(0)
        rn = p_note.add_run(
            "Keterangan: Daftar Isi ini menggunakan bidang otomatis Word. Saat membuka berkas di Microsoft Word, "
            "izinkan pembaruan bidang atau klik kanan pada daftar lalu pilih Update Field untuk menampilkan nomor halaman terbaru."
        )
        _style_run(rn, 8.5, RGB_MUTE, False, True)

    # -----------------------------------------------------------------------
    # Struktur bagian, paragraf, daftar, kotak catatan, tabel, dan gambar
    # -----------------------------------------------------------------------

    def start_section(self, title: str) -> None:
        sec = self.doc.add_section(WD_SECTION.NEW_PAGE)
        self._apply_a4_margins(sec)
        sec.different_first_page_header_footer = False
        self._set_running_header(sec, title)
        self._set_running_footer(sec)

        p = self.doc.add_paragraph(style="Heading 1")
        r = p.add_run(title)
        _style_run(r, 17, RGB_H1, True, False)
        self.toc_entries.append((1, title))

    def add_h2(self, title: str) -> None:
        p = self.doc.add_paragraph(style="Heading 2")
        r = p.add_run(title)
        _style_run(r, 12.5, RGB_H2, True, False)
        self.toc_entries.append((2, title))

    def add_h3(self, title: str) -> None:
        p = self.doc.add_paragraph(style="Heading 3")
        r = p.add_run(title)
        _style_run(r, 10.5, RGB_H3, True, False)

    def add_body(self, text: str, *, space_after: float = 5.0) -> None:
        p = self.doc.add_paragraph()
        p.paragraph_format.space_after = Pt(space_after)
        add_rich_runs(p, text, font_size_pt=10.0, color=RGB_BODY)

    def add_bullets(self, items: Iterable[str]) -> None:
        items_list = list(items)
        for idx, item in enumerate(items_list):
            p = self.doc.add_paragraph()
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(4 if idx == len(items_list) - 1 else 2.5)
            p.paragraph_format.line_spacing = 1.15
            self.num.apply_num_id(p, self.num.bullet_num_id)
            add_rich_runs(p, item, font_size_pt=10.0, color=RGB_BODY)

    def add_steps(self, steps: Iterable[str]) -> None:
        steps_list = list(steps)
        num_id = self.num.new_decimal_list_id()
        for idx, step in enumerate(steps_list):
            p = self.doc.add_paragraph()
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(5 if idx == len(steps_list) - 1 else 2.5)
            p.paragraph_format.line_spacing = 1.15
            self.num.apply_num_id(p, num_id)
            add_rich_runs(p, step, font_size_pt=10.0, color=RGB_BODY)

    def add_callout(self, kind: str, body: str) -> None:
        """Menambahkan kotak Catatan / Perhatian 1 sel berlatar #F5F2EB dan garis kiri #2F5D4B."""
        label = kind.upper()
        tbl = self.doc.add_table(rows=1, cols=1)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, [CONTENT_WIDTH_CM])
        set_table_borders(tbl, val="none")

        row = tbl.rows[0]
        set_row_cant_split(row)
        cell = row.cells[0]
        set_cell_shading(cell, HEX_CALLOUT_BG)
        set_cell_margins(cell, top=110, bottom=110, left=180, right=150)
        set_cell_borders(
            cell,
            left=("single", HEX_CALLOUT_BORDER, 24),
            top=("single", HEX_BORDER, 4),
            right=("single", HEX_BORDER, 4),
            bottom=("single", HEX_BORDER, 4),
        )

        p_lbl = cell.paragraphs[0]
        p_lbl.paragraph_format.space_before = Pt(0)
        p_lbl.paragraph_format.space_after = Pt(2)
        p_lbl.paragraph_format.keep_with_next = True
        r_lbl = p_lbl.add_run(label)
        _style_run(r_lbl, 9.0, RGB_H1, True, False)

        p_txt = cell.add_paragraph()
        p_txt.paragraph_format.space_before = Pt(0)
        p_txt.paragraph_format.space_after = Pt(0)
        p_txt.paragraph_format.line_spacing = 1.15
        add_rich_runs(p_txt, body, font_size_pt=9.5, color=RGB_BODY)

        # Jarak halus setelah tabel kotak catatan
        sp = self.doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(4)

    def add_table(
        self,
        headers: Sequence[str],
        rows: Sequence[Sequence[str]],
        col_widths_cm: Sequence[float] | None = None,
    ) -> None:
        """Menambahkan tabel referensi berheader #EDF3F0, garis #DDD8CE, dan repeat header row."""
        num_cols = len(headers)
        if col_widths_cm is None:
            col_widths_cm = [CONTENT_WIDTH_CM / num_cols] * num_cols

        tbl = self.doc.add_table(rows=1 + len(rows), cols=num_cols)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, col_widths_cm)
        set_table_borders(tbl, color=HEX_BORDER, sz=4, val="single")

        # Baris header (otomatis berulang lintas halaman)
        hdr_row = tbl.rows[0]
        set_row_header(hdr_row)
        set_row_cant_split(hdr_row)
        for c_idx, text in enumerate(headers):
            cell = hdr_row.cells[c_idx]
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_shading(cell, HEX_TABLE_HEADER)
            set_cell_margins(cell, top=90, bottom=90, left=110, right=110)
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            r = p.add_run(text)
            _style_run(r, 9.2, RGB_H2, True, False)

        # Baris isi
        for r_idx, row_vals in enumerate(rows):
            row = tbl.rows[r_idx + 1]
            set_row_cant_split(row)
            fill = HEX_TABLE_ALT if r_idx % 2 == 1 else "FFFFFF"
            for c_idx, text in enumerate(row_vals):
                cell = row.cells[c_idx]
                cell.vertical_alignment = WD_ALIGN_VERTICAL.TOP
                set_cell_shading(cell, fill)
                set_cell_margins(cell, top=80, bottom=80, left=110, right=110)
                p = cell.paragraphs[0]
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after = Pt(0)
                p.paragraph_format.line_spacing = 1.12
                add_rich_runs(p, text, font_size_pt=9.2, color=RGB_BODY)

        sp = self.doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(5)

    def _resolve_figure_source(self, filename: str, expected_orientation: str, summary: str) -> tuple[Path | io.BytesIO, str]:
        """Mengembalikan sumber gambar (PNG asli bila ada, atau penanda proporsional) dan orientasi aktual."""
        img_path = SCREENSHOTS_DIR / filename
        if img_path.is_file():
            with Image.open(img_path) as im:
                w, h = im.size
            actual_orientation = "portrait" if h > w else "landscape"
            self.real_images_used += 1
            return img_path, actual_orientation
        self.placeholders_used += 1
        return build_placeholder_png(filename, expected_orientation, summary), expected_orientation

    def add_figure(
        self,
        filename: str,
        caption_body: str,
        summary: str,
        *,
        orientation: str = "landscape",
    ) -> None:
        """Menyisipkan satu tangkapan layar (otomatis 16,2 cm untuk landscape atau 7,4 cm untuk portrait)."""
        self.figure_count += 1
        fig_num = self.figure_count
        src, actual_orient = self._resolve_figure_source(filename, orientation, summary)

        if actual_orient == "portrait":
            self.portrait_figures += 1
            img_width = PORTRAIT_IMG_WIDTH_CM
        else:
            self.landscape_figures += 1
            img_width = LANDSCAPE_IMG_WIDTH_CM

        frame_width = min(img_width + 0.40, CONTENT_WIDTH_CM)
        tbl = self.doc.add_table(rows=1, cols=1)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, [frame_width])
        set_table_borders(tbl, val="none")

        row = tbl.rows[0]
        set_row_cant_split(row)
        cell = row.cells[0]
        set_cell_shading(cell, "FFFFFF")
        set_cell_margins(cell, top=90, bottom=90, left=90, right=90)
        set_cell_borders(
            cell,
            top=("single", HEX_BORDER, 6),
            bottom=("single", HEX_BORDER, 6),
            left=("single", HEX_BORDER, 6),
            right=("single", HEX_BORDER, 6),
        )

        p_img = cell.paragraphs[0]
        p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_img.paragraph_format.space_before = Pt(0)
        p_img.paragraph_format.space_after = Pt(0)
        p_img.paragraph_format.keep_with_next = True
        run = p_img.add_run()
        run.add_picture(str(src) if isinstance(src, Path) else src, width=Cm(img_width))

        p_cap = self.doc.add_paragraph()
        p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_cap.paragraph_format.space_before = Pt(4)
        p_cap.paragraph_format.space_after = Pt(8)
        r_cap = p_cap.add_run(f"Gambar {fig_num} — {caption_body}")
        _style_run(r_cap, 9.0, RGB_MUTE, False, True)

    def add_portrait_figure_pair(
        self,
        left_spec: tuple[str, str, str],
        right_spec: tuple[str, str, str],
    ) -> None:
        """
        Menyisipkan dua tangkapan layar ponsel portrait berdampingan (~7,4 cm per kolom)
        dengan bingkai tipis dan keterangan miring masing-masing di bawah gambar.
        """
        left_file, left_caption, left_summary = left_spec
        right_file, right_caption, right_summary = right_spec

        self.figure_count += 1
        left_num = self.figure_count
        self.figure_count += 1
        right_num = self.figure_count

        left_src, _ = self._resolve_figure_source(left_file, "portrait", left_summary)
        right_src, _ = self._resolve_figure_source(right_file, "portrait", right_summary)
        self.portrait_figures += 2

        col_w = PORTRAIT_IMG_WIDTH_CM + 0.35  # 7.75 cm
        gap_w = round(CONTENT_WIDTH_CM - (col_w * 2), 2)  # 1.10 cm

        tbl = self.doc.add_table(rows=2, cols=3)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_col_widths_cm(tbl, [col_w, gap_w, col_w])
        set_table_borders(tbl, val="none")

        img_row = tbl.rows[0]
        cap_row = tbl.rows[1]
        set_row_cant_split(img_row)
        set_row_cant_split(cap_row)

        for row in (img_row, cap_row):
            set_cell_margins(row.cells[1], top=0, bottom=0, left=0, right=0)

        for col_idx, src, fig_num, caption_body in (
            (0, left_src, left_num, left_caption),
            (2, right_src, right_num, right_caption),
        ):
            img_cell = img_row.cells[col_idx]
            set_cell_shading(img_cell, "FFFFFF")
            set_cell_margins(img_cell, top=85, bottom=85, left=85, right=85)
            set_cell_borders(
                img_cell,
                top=("single", HEX_BORDER, 6),
                bottom=("single", HEX_BORDER, 6),
                left=("single", HEX_BORDER, 6),
                right=("single", HEX_BORDER, 6),
            )
            p_i = img_cell.paragraphs[0]
            p_i.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_i.paragraph_format.space_before = Pt(0)
            p_i.paragraph_format.space_after = Pt(0)
            p_i.paragraph_format.keep_with_next = True
            r_i = p_i.add_run()
            r_i.add_picture(str(src) if isinstance(src, Path) else src, width=Cm(PORTRAIT_IMG_WIDTH_CM))

            cap_cell = cap_row.cells[col_idx]
            set_cell_margins(cap_cell, top=65, bottom=40, left=30, right=30)
            p_c = cap_cell.paragraphs[0]
            p_c.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_c.paragraph_format.space_before = Pt(0)
            p_c.paragraph_format.space_after = Pt(0)
            p_c.paragraph_format.line_spacing = 1.12
            r_c = p_c.add_run(f"Gambar {fig_num} — {caption_body}")
            _style_run(r_c, 8.8, RGB_MUTE, False, True)

        sp = self.doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(6)

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.doc.save(str(path))


# ---------------------------------------------------------------------------
# Isi Panduan Referensi Pengguna (sesuai kode sumber aktual Pintu)
# ---------------------------------------------------------------------------

PLANNED_TOC: list[tuple[int, str]] = [
    (1, "Memulai"),
    (2, "Gambaran Umum"),
    (2, "Pembagian Peran dan Hak Akses"),
    (2, "Aktivasi Akun Penyelenggara"),
    (2, "Masuk sebagai Admin"),
    (2, "Membuat Acara Baru"),
    (1, "Menyiapkan Perangkat Kru"),
    (2, "Membagikan Akses Kru Hari-H"),
    (2, "Memasangkan Perangkat ke Acara"),
    (2, "Memilih Peran dan Memasukkan PIN"),
    (2, "Mengganti Petugas dan Keluar dari Acara"),
    (1, "Mengenal Ruang Kerja"),
    (2, "Tampilan Antarmuka"),
    (2, "Pencarian Cepat dan Pintasan"),
    (2, "Indikator Koneksi dan Penggunaan Luring"),
    (1, "Halaman Pintu"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Halaman Tamu"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Halaman Meja"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Halaman Denah"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Halaman Rundown"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Halaman Ringkasan"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Undangan Digital, Album Acara, dan Layar Proyektor"),
    (2, "Tampilan Antarmuka Ponsel Tamu"),
    (2, "Undangan Digital (Kartu Akses Tamu)"),
    (2, "Album Acara"),
    (2, "Layar Proyektor"),
    (1, "Panel Admin"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
    (1, "Pemecahan Masalah"),
    (1, "Lampiran: Konsol Pengelola Utama"),
    (2, "Tampilan Antarmuka"),
    (2, "Prosedur Kerja"),
]


def build_guidebook() -> ManualBuilder:
    m = ManualBuilder()

    # =======================================================================
    # 1. HALAMAN SAMPUL
    # =======================================================================
    m.add_cover_page()

    # =======================================================================
    # 2. DAFTAR ISI
    # =======================================================================
    m.add_toc_section(PLANNED_TOC)

    # =======================================================================
    # 3. MEMULAI
    # =======================================================================
    m.start_section("Memulai")

    m.add_h2("Gambaran Umum")
    m.add_body(
        "Pintu adalah perangkat lunak operasional untuk mengelola tamu resepsi dan acara secara "
        "terpadu. Seluruh perubahan data kehadiran, penempatan meja, pembaruan denah ruangan, dan "
        "tahapan jadwal tersimpan terpusat di server acara sehingga seluruh perangkat kru yang "
        "terhubung menampilkan kondisi yang seragam secara langsung."
    )
    m.add_body(
        "Ruang kerja operasional dan **Panel Admin** dirancang khusus untuk layar tablet serta "
        "komputer atau laptop. Sementara itu, halaman publik tamu (**Kartu Akses Tamu** dan "
        "**Album Acara**) dirancang optimal untuk layar ponsel, dan layar tampilan ruangan "
        "(**Layar Proyektor** serta **Layar Sapa**) dirancang untuk layar lebar proyektor atau televisi."
    )
    m.add_figure(
        "01-masuk-acara.png",
        "Halaman Masuk Kode Acara sebagai gerbang utama perangkat kru.",
        "Halaman pintu depan MASUK KE ACARA dengan kolom Kode Acara, tombol Masuk ke Acara, dan tautan Portal Admin / Vendor.",
        orientation="landscape",
    )

    m.add_h2("Pembagian Peran dan Hak Akses")
    m.add_body(
        "Pintu memisahkan kewenangan operasional ke dalam tiga peran utama, ditambah status "
        "**Usher Utama** untuk satu orang Usher yang ditunjuk oleh Admin pada tiap acara. "
        "Pembagian ini mencegah perubahan tata letak yang tidak disengaja di tengah jalannya acara."
    )
    m.add_table(
        headers=["Halaman / Kewenangan", "Meja Registrasi", "Usher", "Usher Utama", "Admin"],
        rows=[
            ["**Pintu** (catat hadir, Scan QR, Walk-in, tidak hadir)", "Ya", "Ya", "Ya", "Ya"],
            ["**Tamu** (tambah, ubah, impor berkas, Kartu QR)", "Ya", "Ya", "Ya", "Ya"],
            ["Menghapus data tamu", "Tidak", "Ya", "Ya", "Ya"],
            ["**Meja** (tambah meja/kursi, tempatkan & pindah tamu)", "Tidak", "Ya", "Ya", "Ya"],
            ["**Denah** — mode **Pantau Acara** & pelacakan duduk", "Tidak", "Ya", "Ya", "Ya"],
            ["**Denah** — mode **Atur Denah** (ubah tata letak)", "Tidak", "Tidak", "Ya", "Ya"],
            ["Mencetak denah ruangan", "Tidak", "Ya", "Ya", "Ya"],
            ["**Rundown** (lihat, tambah, ubah, jalankan sesi)", "Ya", "Ya", "Ya", "Ya"],
            ["**Ringkasan** (Papan Meja, Semua Tamu, Area & Cetak)", "Baca saja", "Ya", "Ya", "Ya"],
            ["**Panel Admin** (Kelola Acara, Staf & PIN, Pengaturan)", "Tidak", "Tidak", "Tidak", "Ya"],
        ],
        col_widths_cm=[7.0, 2.5, 2.2, 2.5, 2.4],
    )

    m.add_h2("Aktivasi Akun Penyelenggara")
    m.add_body(
        "Penyelenggara acara yang baru menerima **Kode Lisensi** atau tautan aktivasi dari penyedia "
        "layanan perlu mengaktifkan akun Admin satu kali sebelum membuat acara pertama."
    )
    m.add_figure(
        "02-portal-admin.png",
        "Halaman Portal Admin / Vendor untuk masuk akun penyelenggara dan aktivasi lisensi.",
        "Kartu Portal Admin / Vendor dengan tombol Kembali, tab Masuk dan Aktivasi, kolom Email atau Nomor HP, dan Kata sandi.",
        orientation="landscape",
    )
    m.add_steps([
        "Buka alamat utama Pintu lalu klik tautan **Portal Admin / Vendor** di bagian bawah layar, "
        "atau buka langsung tautan aktivasi yang diberikan penyedia layanan.",
        "Pilih tab **Aktivasi** pada bagian atas kartu (tab ini terbuka otomatis bila Anda membuka "
        "tautan aktivasi langsung).",
        "Masukkan **Kode Lisensi** pada kolom yang tersedia.",
        "Masukkan **Email atau Nomor HP** yang akan digunakan sebagai identitas masuk (nomor "
        "WhatsApp dapat digunakan langsung tanpa kode verifikasi SMS).",
        "Buat **Kata Sandi Baru** minimal 8 karakter.",
        "Klik **Aktifkan & Masuk**. Setelah aktivasi berhasil, aplikasi langsung mengarahkan Anda "
        "ke **Panel Admin**.",
    ])

    m.add_h2("Masuk sebagai Admin")
    m.add_body(
        "Setelah akun aktif, penyelenggara dapat masuk kapan saja dari komputer atau tablet "
        "menggunakan alamat email atau nomor HP terdaftar."
    )
    m.add_steps([
        "Buka alamat utama Pintu lalu klik **Portal Admin / Vendor**.",
        "Pastikan tab **Masuk** dalam keadaan terpilih.",
        "Masukkan **Email atau Nomor HP** beserta **Kata sandi** akun penyelenggara Anda.",
        "Klik **Masuk** untuk membuka **Panel Admin**.",
    ])

    m.add_h2("Membuat Acara Baru")
    m.add_body(
        "Pembuatan acara baru hanya memerlukan informasi pokok. Begitu acara dibuat, **Kode Acara**, "
        "tautan **Kartu Akses Tamu**, dan **Album Acara** langsung aktif dan siap digunakan."
    )
    m.add_steps([
        "Di **Panel Admin**, buka menu **Kelola Acara** pada bilah navigasi kiri.",
        "Klik **Buat Acara Baru** (apabila belum ada acara sama sekali, formulir **Buat acara pertama** "
        "langsung tampil di layar).",
        "Isi **Nama Acara / Pasangan** (misalnya Resepsi Shefa & Adel) dan pilih **Tanggal Acara**.",
        "Pilih **Paket / Jenis Acara**, yaitu **Pernikahan** atau **Acara Umum**.",
        "Klik **Buat Acara**. Kartu **Akses Kru Hari-H** langsung tampil beserta **Kode Acara**, "
        "tautan kru, dan QR akses tablet. Klik **Buka Layar Pintu** untuk langsung masuk ke ruang kerja.",
    ])
    m.add_callout(
        "CATATAN",
        "Jumlah acara aktif mengikuti kuota dan masa aktif paket instansi yang tertera di bagian "
        "atas halaman **Kelola Acara**. Apabila ruang kerja dibuka pada layar ponsel berukuran kecil, "
        "layar akan menampilkan pemberitahuan **Akses Layar HP Dibatasi** agar operasional tetap "
        "dijalankan pada tablet atau komputer.",
    )

    # =======================================================================
    # 4. MENYIAPKAN PERANGKAT KRU
    # =======================================================================
    m.start_section("Menyiapkan Perangkat Kru")
    m.add_body(
        "Satu acara dapat dioperasikan oleh beberapa tablet kru secara bersamaan tanpa membagikan "
        "akun atau kata sandi Admin. Koordinator cukup membagikan akses acara, kemudian setiap "
        "petugas masuk dengan peran dan PIN masing-masing."
    )

    m.add_h2("Membagikan Akses Kru Hari-H")
    m.add_steps([
        "Masuk ke **Panel Admin**, lalu buka tab **Acara & Perangkat** (kartu **Akses Kru Hari-H** "
        "selalu berada di bagian paling atas) atau buka tab **Kelola Acara** dan klik **Akses Kru** "
        "pada acara yang dimaksud.",
        "Pilih salah satu metode berbagi berikut sesuai kebutuhan lapangan: klik **Salin Kode** "
        "untuk membagikan **Kode Acara** secara manual, klik **Salin Link Kru** untuk mengirim "
        "tautan satu ketukan lewat pesan singkat, atau klik **Unduh QR** untuk menyimpan gambar "
        "**QR Akses Tablet** yang siap dipindai kamera tablet kru.",
    ])

    m.add_h2("Memasangkan Perangkat ke Acara")
    m.add_steps([
        "Pada tablet kru, buka tautan kru satu ketukan atau pindai **QR Akses Tablet** dengan "
        "kamera perangkat agar tablet langsung terhubung otomatis ke acara.",
        "Untuk pemasangan manual, buka halaman utama **MASUK KE ACARA**, ketik **Kode Acara** "
        "(minimal 4 karakter huruf dan angka, tidak membedakan huruf besar atau kecil), lalu klik "
        "**Masuk ke Acara**.",
        "Tunggu hingga perangkat selesai terhubung dan menampilkan halaman **Pilih Peran** untuk "
        "acara yang dimaksud.",
    ])

    m.add_h2("Memilih Peran dan Memasukkan PIN")
    m.add_figure(
        "03-pilih-peran-pin.png",
        "Halaman Pilih Peran pada perangkat yang telah terhubung ke acara.",
        "Halaman Pilih Peran menampilkan nama acara, kartu Meja Registrasi dan Usher beserta jumlah petugas, tombol Masuk Admin, dan Gunakan kode acara lain.",
        orientation="landscape",
    )
    m.add_steps([
        "Pada halaman **Pilih Peran**, ketuk kartu peran yang sesuai dengan tugas Anda: "
        "**Meja Registrasi** atau **Usher**.",
        "Masukkan PIN pribadi Anda (4–6 angka) pada papan angka sentuh atau papan ketik fisik. "
        "Gunakan tombol **Ulangi** untuk mengosongkan seluruh angka bila terjadi kesalahan ketik.",
        "Klik **Masuk sebagai Meja Registrasi** atau **Masuk sebagai Usher**. Perangkat langsung "
        "membuka halaman **Pintu**.",
        "Untuk membuka konfigurasi dari layar ini, klik **Masuk Admin**. Bila **PIN Admin** aktif, "
        "masukkan 6 angka pada jendela **Masuk Panel Admin** (atau klik **Lupa PIN? Masuk dengan "
        "Email atau Nomor HP**). Bila **PIN Admin** nonaktif, jendela **Masuk Admin** langsung "
        "meminta email atau nomor HP dan kata sandi.",
    ])

    m.add_h2("Mengganti Petugas dan Keluar dari Acara")
    m.add_h3("Mengganti Petugas Tanpa Memutus Acara")
    m.add_steps([
        "Pada ruang kerja, ketuk kartu nama petugas yang sedang bertugas di bagian bawah bilah "
        "navigasi kiri (atau di kanan atas pada tablet potret) untuk membuka lembar **Ganti petugas**.",
        "Pilih peran petugas berikutnya (**Meja Registrasi** atau **Usher**), lalu klik "
        "**Masukkan PIN Meja Registrasi** atau **Masukkan PIN Usher**.",
        "Masukkan PIN petugas berikutnya lalu klik **Masuk sebagai Meja Registrasi** atau "
        "**Masuk sebagai Usher**. Perangkat tetap terhubung ke acara yang sama dan berpindah ke "
        "identitas petugas baru.",
        "Untuk mengosongkan sesi petugas sementara tanpa mengganti acara (misalnya saat pergantian "
        "jaga), klik **Kunci** pada lembar **Ganti petugas** agar tablet kembali ke halaman "
        "**Pilih Peran**.",
    ])

    m.add_h3("Keluar dari Acara atau Mengganti Acara")
    m.add_steps([
        "Untuk memutus perangkat dari acara aktif dan berpindah ke acara lain, buka lembar "
        "**Ganti petugas** lalu klik **Ganti Acara**, kemudian konfirmasi dengan menekan "
        "**Ganti Acara** (pada layar **Pilih Peran**, gunakan tautan **Gunakan kode acara lain**).",
        "Pada **Panel Admin**, klik **Keluar dari akun** di bagian kiri bawah (atau pada tab "
        "**Acara & Perangkat** di dalam **Pengaturan Lanjutan**) untuk mengakhiri sesi penyelenggara "
        "dan kembali ke halaman **MASUK KE ACARA**.",
    ])
    m.add_callout(
        "PERHATIAN",
        "Setiap pencatatan kehadiran dan perubahan data dicatat atas nama petugas yang PIN-nya "
        "sedang aktif. Apabila kartu peran menampilkan status *Belum ada petugas*, Admin harus "
        "menambahkan minimal satu staf pada peran tersebut melalui **Panel Admin** tab **Staf & PIN**. "
        "Memilih **Ganti Acara** hanya memutus perangkat dari acara aktif dan tidak menghapus data "
        "acara yang tersimpan di server.",
    )

    # =======================================================================
    # 5. MENGENAL RUANG KERJA
    # =======================================================================
    m.start_section("Mengenal Ruang Kerja")
    m.add_body(
        "Setelah masuk ke acara, seluruh pekerjaan operasional terpusat pada satu kerangka ruang "
        "kerja yang seragam. Tata letak menyesuaikan orientasi tablet secara otomatis agar nama "
        "acara, daftar menu, dan area kerja selalu terbaca jelas tanpa tumpang tindih."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "04-ruang-kerja-pintu.png",
        "Anatomi ruang kerja Pintu pada orientasi lanskap dengan bilah navigasi terbuka.",
        "Ruang kerja lanskap dengan bilah navigasi kiri terbuka: nama acara, tanggal, status Sinkron, enam menu utama, kartu petugas aktif, Layar penuh, dan Panel Admin.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Bilah Navigasi Kiri (Lanskap dan Komputer):** Secara bawaan tampil ringkas berupa "
        "deretan ikon agar area kerja seluas mungkin. Klik **Lebarkan panel navigasi** di pojok "
        "kiri bawah untuk menampilkan teks penuh, dan klik **Ringkas panel** untuk meringkasnya "
        "kembali. Memuat identitas acara aktif, tanggal acara, status koneksi, enam menu ruang "
        "kerja (**Pintu**, **Tamu**, **Meja**, **Ringkasan**, **Rundown**, **Denah**), kartu "
        "petugas aktif dengan tombol **Ganti**, tombol **Layar penuh** / **Keluar layar penuh**, "
        "serta tombol **Panel Admin**.",
        "**Bilah Atas dan Navigasi Bawah (Potret Tablet):** Pada posisi tegak, nama acara, "
        "tanggal, indikator koneksi, tombol petugas aktif, dan tombol layar penuh tampil pada "
        "bilah atas dua baris, sedangkan perpindahan halaman berada di bilah navigasi bawah.",
        "**Penanda Sesi Berlangsung:** Menu **Rundown** menampilkan titik hijau kecil apabila "
        "terdapat sesi acara yang sedang berstatus **Sedang Berlangsung**.",
        "**Mode Layar Penuh:** Menekan **Layar penuh** menyembunyikan bilah navigasi agar kanvas "
        "atau daftar tamu tampil maksimal. Tekan ikon **Keluar Layar Penuh** di sudut kanan atas "
        "untuk mengembalikan bilah navigasi.",
    ])

    m.add_h2("Pencarian Cepat dan Pintasan")
    m.add_body(
        "Pada perangkat dengan papan ketik fisik, Anda dapat membuka jendela **Perintah cepat** "
        "untuk berpindah halaman atau menjalankan tindakan tanpa mencari tombol."
    )
    m.add_table(
        headers=["Pintasan / Akses", "Cakupan", "Fungsi"],
        rows=[
            ["**Ctrl + K** atau **Cmd + K**", "Seluruh ruang kerja", "Membuka jendela **Perintah cepat** untuk berpindah halaman atau memilih **Ganti petugas**, **Ganti Acara**, **Layar penuh**, dan **Panel Admin**."],
            ["**V** / **H** (tahan **Spasi**)", "Halaman **Denah**", "Beralih antara alat **Pilih objek** dan **Geser kanvas**."],
            ["**0**", "Halaman **Denah**", "Mengepaskan seluruh tata letak ruangan ke layar."],
            ["**F**", "Halaman **Denah** (Pantau)", "Membuka kolom pencarian tamu atau meja langsung di kanvas."],
            ["**Ctrl + Z** / **Ctrl + Shift + Z**", "Halaman **Denah** (Atur)", "Mengurungkan (*Undo*) atau mengulangi (*Redo*) perubahan tata letak."],
        ],
        col_widths_cm=[4.4, 3.8, 8.4],
    )

    m.add_h2("Indikator Koneksi dan Penggunaan Luring")
    m.add_body(
        "Status sambungan ke server acara ditampilkan secara tenang melalui lencana koneksi di "
        "bilah navigasi serta penanda bawah layar ketika jaringan melemah:"
    )
    m.add_bullets([
        "**Sinkron / Tersambung:** Perangkat terhubung aktif ke server acara; seluruh pembaruan "
        "dari perangkat lain tampil secara langsung.",
        "**Menyambung…:** Perangkat sedang menyambungkan ulang saluran pembaruan setelah sinyal "
        "berubah.",
        "**Luring / Tidak ada koneksi — editan dijeda:** Sambungan internet terputus. Kerangka "
        "aplikasi tetap dapat dibuka dari penyimpanan lokal perangkat, tetapi pencatatan dan "
        "perubahan data baru dijeda hingga koneksi kembali pulih.",
    ])
    m.add_callout(
        "CATATAN",
        "Saat koneksi internet kembali tersambung, pemberitahuan singkat *Tersambung kembali. Data "
        "acara dimuat ulang* akan tampil dan seluruh daftar di layar langsung diperbarui otomatis.",
    )

    # =======================================================================
    # 6. HALAMAN PINTU
    # =======================================================================
    m.start_section("Halaman Pintu")
    m.add_body(
        "Halaman **Pintu** merupakan layar kerja utama untuk menyambut tamu di meja registrasi, "
        "mencatat kehadiran secara cepat melalui pencarian nama atau pemindaian kode QR, serta "
        "mendaftarkan tamu datang langsung (*Walk-in*). Halaman ini otomatis terbuka pertama kali "
        "saat petugas masuk ke ruang kerja."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "05-halaman-pintu.png",
        "Halaman Pintu saat menampilkan detail tamu terpilih yang siap dicatat hadir.",
        "Halaman Pintu dua panel: daftar tamu, pencarian, Filter, Scan QR, Walk-in di kiri; metrik kehadiran, detail tamu terpilih, penunjuk meja, dan Tandai hadir di kanan.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Panel Kiri (Daftar & Pencarian Tamu):** Kolom pencarian cepat (nama, tipe, kategori, "
        "meja), tombol **Filter** (**Tipe**, **Kategori**, dan **Kehadiran**: *Belum hadir*, "
        "*Hadir*, *Tidak hadir*), tombol **Scan QR**, tombol **Walk-in**, dan daftar tamu yang "
        "diurutkan berdasarkan prioritas tipe lalu abjad nama (atau terbaru lebih dulu saat "
        "menyaring status *Hadir*).",
        "**Strip Metrik Kehadiran:** Menampilkan **Total hadir** (beserta batang kemajuan), "
        "**Undangan hadir**, **Walk-in**, dan **Tidak hadir**.",
        "**Panel Kanan (Panel Check-in):** Menampilkan detail tamu terpilih (nama, gelar, tipe, "
        "kategori, status konfirmasi kehadiran, catatan khusus, penunjuk meja/kursi, pengatur "
        "jumlah hadir, tombol **Tandai hadir**, serta **Riwayat kedatangan**). Sesaat setelah "
        "kehadiran dicatat, panel menampilkan kartu sapaan *Selamat datang* yang otomatis tertutup "
        "pada ketukan berikutnya.",
        "**Bilah Check-in Terakhir:** Berada di tepi bawah panel check-in untuk melihat catatan "
        "kehadiran paling baru dan tombol **Undo** / **Batalkan**. Bilah ini dapat diseret ke "
        "bawah atau disembunyikan lewat tombol panah bawah agar area kerja lebih lapang.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Mencatat Kehadiran Melalui Pencarian Nama")
    m.add_steps([
        "Ketik sebagian nama tamu, kategori, atau nomor meja pada kolom pencarian di panel kiri. "
        "Jika hasil pencarian hanya menyisakan satu nama (pada lanskap), detail tamu langsung "
        "terbuka di panel kanan; jika lebih dari satu, ketuk kartu nama tamu yang sesuai.",
        "Periksa penunjuk meja atau kursi tamu, catatan khusus, serta jumlah rombongan yang "
        "diundang.",
        "Sesuaikan jumlah orang yang datang pada pengatur angka di kiri tombol utama. Untuk tamu "
        "yang belum hadir penuh, jumlah otomatis terisi sebesar sisa undangan; untuk tamu yang "
        "sudah hadir penuh tetapi membawa tambahan orang, naikkan angka dari 0 lalu tombol akan "
        "berlabel **Tambah hadir**.",
        "Klik **Tandai hadir (X)** (atau **Tambah hadir (X)**). Sapaan *Selamat datang* tampil "
        "untuk dibacakan petugas dan kolom pencarian siap menerima tamu berikutnya.",
        "Untuk membatalkan catatan yang keliru, klik **Undo** / **Batalkan** pada bilah "
        "**Check-in terakhir**, atau pilih tamu lalu klik **Batalkan** pada baris **Riwayat kedatangan**.",
        "Bila tamu mengonfirmasi tidak datang, klik **Tandai tidak hadir**. Jika tamu tersebut "
        "kemudian hadir, pilih namanya lalu klik **Ternyata hadir** atau **Pulihkan**.",
    ])

    m.add_h3("Mencatat Kehadiran dengan Pemindaian QR")
    m.add_steps([
        "Klik tombol **Scan QR** di sebelah kanan kolom pencarian untuk menyalakan kamera pemindai "
        "langsung di atas daftar tamu (tombol berubah menjadi **QR Aktif**). Apabila perangkat "
        "memiliki lebih dari satu kamera, gunakan ikon ganti kamera di sudut kanan atas jendela "
        "kamera.",
        "Arahkan kamera ke kode QR pada **Kartu Akses Tamu** (ponsel maupun cetakan). Bila Anda "
        "menggunakan alat pemindai kode batang/QR fisik yang terhubung ke tablet, pindai langsung "
        "tanpa perlu menyalakan kamera.",
        "Tamu yang belum hadir akan langsung tercatat hadir sesuai jumlah konfirmasi atau jumlah "
        "undangan, disertai indikator hijau dan kartu sapaan.",
        "Apabila QR milik tamu yang baru hadir sebagian dipindai ulang, spanduk peringatan akan "
        "muncul dengan tombol **Catat sisa** untuk langsung mencatat sisa rombongan atau **Lihat tamu** "
        "untuk memeriksa rinciannya.",
        "Klik kembali tombol **QR Aktif** atau ikon tutup pada jendela kamera untuk mematikan "
        "kamera setelah antrean reda.",
    ])

    m.add_h3("Mencatat Tamu Datang Langsung (Walk-in)")
    m.add_steps([
        "Klik tombol **Walk-in** di samping kolom pencarian. Sebagai alternatif, bila pencarian "
        "nama tidak menemukan hasil, klik kartu **Tambah walk-in** yang muncul di daftar kiri.",
        "Isi **Nama tamu** pada formulir **Tambah walk-in**.",
        "Pilih **Tipe walk-in** (wajib diisi) dan **Kategori walk-in**, lalu atur **Jumlah orang**.",
        "Khusus **Usher** dan **Admin**, Anda dapat langsung memilih **Meja** atau **Kursi tanpa meja** "
        "secara opsional.",
        "Klik **Tambah & tandai hadir (X)** untuk mendaftarkan tamu sekaligus mencatat kehadirannya.",
    ])

    m.add_h3("Menempatkan Tamu Belum Berkursi Langsung dari Pintu (Usher dan Admin)")
    m.add_steps([
        "Pilih tamu yang menampilkan penanda **Belum ada kursi** di panel kanan.",
        "Pilih meja tujuan pada daftar **Meja**, atau pilih kursi mandiri pada daftar "
        "**Kursi tanpa meja**, atau klik **Otomatis** untuk menempatkan tamu ke kursi mandiri "
        "kosong terdekat.",
    ])
    m.add_callout(
        "CATATAN",
        "Bagi peran **Meja Registrasi**, kotak lokasi meja pada panel detail bersifat baca saja "
        "(*Arahkan tamu*) agar petugas cukup mengarahkan tamu tanpa mengubah denah. Bila dua "
        "perangkat mencatat tamu yang sama secara bersamaan, Pintu menampilkan informasi petugas "
        "dan jam pencatatan pertama agar tidak terjadi duplikasi.",
    )

    # =======================================================================
    # 7. HALAMAN TAMU
    # =======================================================================
    m.start_section("Halaman Tamu")
    m.add_body(
        "Halaman **Tamu** digunakan untuk mengelola seluruh daftar undangan acara, menambah tamu "
        "satu per satu maupun mengimpor massal dari Excel atau CSV, menyaring data berdasarkan "
        "berbagai kriteria, serta mengirimkan atau mencetak **Kartu Akses Tamu** (Kartu QR)."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "06-halaman-tamu.png",
        "Halaman Tamu dengan penyaring data dan tombol tindakan langsung per tamu.",
        "Halaman Tamu menampilkan jumlah undangan, saklar Duduk, Impor Excel / CSV, Tambah tamu, empat penyaring, dan kartu tamu dengan tombol Kartu QR.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Bilah Tajuk:** Menampilkan ringkasan jumlah undangan dan total orang yang cocok dengan "
        "filter aktif, saklar **Duduk** untuk menyalakan atau mematikan pelacakan status duduk "
        "(khusus **Usher** dan **Admin**), tombol **Impor Excel / CSV**, dan tombol **Tambah tamu**.",
        "**Bilah Pencarian dan Filter:** Kolom pencarian nama tamu, meja, kursi, kategori, atau "
        "catatan, disertai empat penyaring: **Tipe**, **Kategori**, **Kehadiran** (**Hadir**, "
        "**Belum Hadir**, **Tidak Hadir**), dan **Kursi** (**Sudah Ada Kursi**, **Belum Ada Kursi**, "
        "serta **Sudah Duduk**, **Hadir · Blm Duduk**, dan **Sedang Pergi** saat pelacakan duduk aktif).",
        "**Kartu Tamu:** Menampilkan nama lengkap, lencana kategori dan tipe, nomor meja atau "
        "kursi (dapat diketuk oleh **Usher** dan **Admin** untuk langsung melompat ke kursinya di "
        "**Denah**), status pengiriman **WA Terkirim**, status konfirmasi kehadiran, tombol "
        "tindakan kehadiran (**Tandai Hadir**, **Batal Hadir**, **Tidak Hadir**, **Pulihkan**), "
        "pengubah status duduk, serta enam tombol ikon: salin tautan Kartu QR, kirim via WhatsApp, "
        "cetak Kartu QR, unduh Kartu QR (PNG), ubah data, dan hapus tamu.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Menambah atau Mengubah Data Tamu")
    m.add_steps([
        "Klik **Tambah tamu** di kanan atas untuk membuka jendela **Tambah Tamu Baru** (untuk "
        "mengubah data yang sudah ada, klik nama tamu atau ikon pensil **Ubah** pada kartunya).",
        "Pilih **Gelar / Sapaan** cepat (**Bpk.**, **Ibu**, **Bpk./Ibu**, **Dr.**, **H.**, **Hj.**, "
        "**Sdr.**) atau ketik sendiri, lalu isi **Nama Tamu** (peringatan muncul otomatis bila ada "
        "nama mirip yang sudah terdaftar).",
        "Pilih **Tipe Tamu** (wajib), **Kategori Tamu**, dan atur **Jumlah Orang Diundang**.",
        "Secara opsional, pilih **Area Tempat Duduk**, **Meja** (khusus **Usher** dan **Admin**), "
        "isi **No. WA** (format `08xx` atau `62xx`), serta **Catatan Khusus**.",
        "Klik **Simpan Tamu** (atau **Simpan & Tambah Lagi** bila ingin langsung mengisi tamu "
        "berikutnya tanpa menutup jendela). Pada mode ubah, klik **Simpan Perubahan**.",
    ])

    m.add_h3("Mengimpor Daftar Tamu dari Excel atau CSV")
    m.add_steps([
        "Klik **Impor Excel / CSV** untuk membuka jendela **Impor Tamu dari Berkas**.",
        "Bila belum memiliki format tabel, klik **Unduh Template** untuk mendapatkan berkas "
        "`Template-Daftar-Tamu.xlsx` dengan susunan kolom yang langsung dikenali (Nama, Gelar, "
        "Jumlah Orang, Kategori, Tipe, Catatan).",
        "Klik **Pilih Berkas** lalu pilih berkas `.xlsx` atau `.csv` (pemisah koma maupun titik "
        "koma) dari perangkat Anda.",
        "Tinjau jumlah baris yang terbaca dan pratinjau 50 baris pertama. Apabila muncul penanda "
        "nama ganda (*KEMBAR* atau *SUDAH ADA*), aktifkan centang **Lewati baris dengan nama yang "
        "sudah ada** bila ingin membuang duplikasi.",
        "Jika acara sudah memiliki tamu sebelumnya, pilih **Tambahkan ke daftar yang ada** atau "
        "**Ganti semua tamu yang ada**.",
        "Klik **Impor X Tamu** (atau **Tambahkan X Tamu** / **Ganti & Impor X Tamu**) lalu tunggu "
        "hingga pemberitahuan selesai muncul.",
    ])

    m.add_h3("Mengirimkan, Mengunduh, dan Mencetak Kartu QR Tamu")
    m.add_steps([
        "Temukan tamu yang dituju menggunakan kolom pencarian atau penyaring.",
        "Klik ikon tautan (**Salin link kartu QR**) untuk menyalin tautan undangan digital tamu "
        "ke papan klip.",
        "Klik ikon **WhatsApp** (**Kirim via WhatsApp**) untuk membuka pesan undangan siap kirim "
        "ke nomor WA tamu; setelah dibuka, kartu tamu otomatis mendapat penanda **WA Terkirim**. "
        "Bila nomor WA belum diisi, jendela ubah tamu otomatis terbuka agar Anda dapat melengkapinya.",
        "Klik ikon **Cetak** untuk langsung mencetak Kartu QR sesuai ukuran cetak yang dipilih "
        "di **Panel Admin**, atau klik ikon **Unduh** untuk menyimpan Kartu QR berformat PNG.",
    ])
    m.add_callout(
        "PERHATIAN",
        "Memilih opsi **Ganti semua tamu yang ada** saat mengimpor berkas akan menghapus seluruh "
        "daftar tamu lama beserta riwayat kehadiran dan penempatan kursinya secara permanen. Selain "
        "itu, kolom Meja pada berkas impor diabaikan karena penataan meja dan kursi dilakukan "
        "melalui halaman **Meja** atau **Denah**.",
    )

    # =======================================================================
    # 8. HALAMAN MEJA
    # =======================================================================
    m.start_section("Halaman Meja")
    m.add_body(
        "Halaman **Meja** menyediakan pengelolaan daftar meja, kursi mandiri, dan penempatan tamu "
        "secara terstruktur dalam tampilan daftar dua kolom. Halaman ini dapat diakses oleh "
        "**Usher** dan **Admin** untuk mempercepat pembuatan meja dalam jumlah banyak serta "
        "memindahkan rombongan tamu antar-meja."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "07-halaman-meja.png",
        "Halaman Meja menampilkan daftar tamu belum duduk di kiri dan kartu meja di kanan.",
        "Halaman Meja dua kolom: panel Belum Dapat Kursi di kiri dan Daftar Meja beserta Kursi Tanpa Meja di kanan.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Panel Kiri (Belum Dapat Kursi):** Daftar seluruh tamu yang belum memperoleh kursi "
        "(atau sebagian anggotanya masih kekurangan kursi), dilengkapi pencarian dan tombol "
        "**Filter** (**Tipe**, **Kategori**, **Kehadiran**) serta gagang seret di sisi kiri nama "
        "tamu pada orientasi lanskap.",
        "**Panel Kanan (Daftar Meja & Kursi Tanpa Meja):** Menampilkan bilah pencarian meja/area/"
        "nama tamu, filter kapasitas (**Masih Ada Sisa Kursi**, **Penuh / Kelebihan**, **Meja Kosong "
        "(0 Tamu)**), filter **Ruangan** (jika lebih dari satu ruangan), filter **Kedudukan**, "
        "tombol **Ringkas Semua** / **Buka Semua**, serta tombol **+ Meja / Kursi** (berlabel "
        "**+ Tambah** pada tampilan potret).",
        "**Kartu Kursi Tanpa Meja dan Kartu Meja:** Menampilkan jumlah kursi terisi, komposisi "
        "kursi campuran bila ada, indikator sisa kursi atau kelebihan kapasitas, daftar tamu di "
        "dalamnya, tombol **Pindah**, **Lepas**, **Ubah Meja**, dan **Hapus Meja**.",
    ])
    m.add_figure(
        "08-tambah-meja-kursi.png",
        "Jendela Tambah Meja / Kursi untuk pembuatan meja satuan, massal, atau kursi mandiri.",
        "Jendela Tambah Meja / Kursi tab Meja menampilkan Preset Cepat, Awalan Nama Meja, Jumlah Meja, Bentuk Meja, serta Kursi Biasa dan Kursi Panjang.",
        orientation="landscape",
    )

    m.add_h2("Prosedur Kerja")
    m.add_h3("Menambah Meja Satuan atau Massal dengan Kombinasi Kursi")
    m.add_steps([
        "Klik tombol **+ Meja / Kursi** di sudut kanan atas (atau **+ Tambah** pada tablet potret) "
        "untuk membuka jendela **Tambah Meja / Kursi**.",
        "Pastikan tab **Meja** terpilih. Untuk pengisian cepat, ketuk salah satu kartu pada "
        "**Preset Cepat** (**Bundar 8**, **Bundar 10**, **Persegi 8**, **Panjang 12**, "
        "**VIP Sofa**, atau **Meja Saja**).",
        "Isi **Nama Meja** (untuk 1 meja) atau **Awalan Nama Meja** (untuk pembuatan massal), "
        "lalu atur **Jumlah Meja** dari 1 hingga 30 meja. Penomoran lanjutan disusun otomatis.",
        "Bila acara memiliki lebih dari satu lantai, pilih **Lantai / Ruangan** tujuan, lalu "
        "tentukan **Bentuk Meja** (**Bundar**, **Persegi**, atau **Panjang**).",
        "Pada bagian **Kursi pada Setiap Meja**, atur jumlah **Kursi Biasa** (1 dudukan per unit) "
        "dan/atau **Kursi Panjang** (pilih **2D** atau **3D** dudukan per unit). Keduanya dapat "
        "dikombinasikan dalam satu meja yang sama.",
        "Periksa ringkasan pratinjau di bagian bawah lalu klik **Simpan Meja** (atau **Buat X Meja**).",
    ])

    m.add_h3("Menambah Kursi Mandiri atau Baris Kursi")
    m.add_steps([
        "Buka jendela **Tambah Meja / Kursi**, lalu pilih tab **Kursi Mandiri**.",
        "Pilih salah satu **Preset Cepat** (**1 Kursi**, **Baris 6**, **Kursi Panjang 2D**, "
        "**Kursi Panjang 3D**) atau pilih **Jenis Kursi** secara manual (**Kursi Biasa (1D)**, "
        "**Kursi Panjang 2D**, **Kursi Panjang 3D**).",
        "Atur **Jumlah per Baris** (1–30 kursi sejajar ke samping) dan **Jumlah Baris** (1–20 baris "
        "berurutan ke belakang), lalu isi **Awalan Baris** (misalnya `Baris` untuk menghasilkan "
        "Baris A, Baris B, dan seterusnya).",
        "Pilih **Lantai / Ruangan** bila tersedia, lalu klik **Tambah X Kursi** atau "
        "**Buat X Baris (Y Kursi)**.",
    ])

    m.add_h3("Menempatkan, Memindahkan, dan Melepas Tamu")
    m.add_steps([
        "**Penempatan 1-Ketukan (Mode Pilih):** Ketuk tajuk kartu meja (atau pilih salah satu "
        "baris di dalam kartu **Kursi Tanpa Meja**) hingga bilah **Mode Pilih** aktif, kemudian "
        "ketuk nama tamu di panel **Belum Dapat Kursi** untuk langsung menempatkannya. Klik "
        "**Selesai** saat selesai mengisi meja tersebut.",
        "**Penempatan Seret dan Lepas (Lanskap/Komputer):** Tahan gagang di sisi kiri kartu nama "
        "tamu pada panel kiri, seret ke atas kartu meja atau baris **Kursi Tanpa Meja** tujuan, "
        "lalu lepaskan. Apabila sisa kursi meja kurang dari jumlah anggota tamu, jendela "
        "**Konfirmasi penempatan** akan menanyakan apakah sebagian anggota ingin ditempatkan "
        "terlebih dahulu.",
        "**Memindahkan atau Melepas:** Pada baris tamu di dalam kartu meja, klik **Pindah**, atur "
        "**Jumlah dipindah** jika ingin memisahkan sebagian rombongan, lalu pilih meja tujuan. "
        "Klik **Lepas** untuk mengosongkan kursi tamu tersebut tanpa menghapus datanya.",
        "**Mengubah atau Menghapus Meja:** Buka rincian kartu meja lalu klik **Ubah Meja** untuk "
        "mengganti nama, ruangan, bentuk, atau kapasitas, atau klik **Hapus Meja** lalu **Ya** "
        "untuk menghapus meja beserta penempatannya.",
    ])
    m.add_callout(
        "CATATAN",
        "Seluruh meja dan baris kursi mandiri yang ditambahkan dari halaman **Meja** otomatis "
        "ditempatkan dengan tata letak rapi tanpa tumpang tindih pada halaman **Denah** sesuai "
        "lantai atau ruangan yang dipilih.",
    )

    # =======================================================================
    # 9. HALAMAN DENAH
    # =======================================================================
    m.start_section("Halaman Denah")
    m.add_body(
        "Halaman **Denah** menampilkan kanvas tata letak ruangan secara visual dan interaktif. "
        "Halaman ini memiliki dua mode kerja yang saling melengkapi: **Atur Denah** untuk "
        "merancang tata letak meja, kursi, dan fasilitas sebelum acara, serta **Pantau Acara** "
        "untuk memantau status duduk dan menempatkan tamu pada hari pelaksanaan."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "09-halaman-denah-atur.png",
        "Halaman Denah pada mode Atur Denah untuk menyusun tata letak ruangan.",
        "Kanvas Denah mode Atur Denah dengan meja, fasilitas ruangan, pemilih lantai di kiri atas, kontrol zoom di kanan atas, dan dok bawah.",
        orientation="landscape",
    )
    m.add_figure(
        "10-halaman-denah-pantau.png",
        "Halaman Denah pada mode Pantau Acara lengkap dengan Daftar Tamu dan Legenda warna kursi.",
        "Kanvas Denah mode Pantau Acara menampilkan warna status kursi, tombol Cari/Belum duduk/Kursi kosong/Rombongan, laci Daftar Tamu, dan Legenda.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Bilah Mode Atas:** Pengalih antara tab **Atur Denah** (khusus **Admin** dan "
        "**Usher Utama**) dan **Pantau Acara**. Pada mode **Pantau Acara**, sisi kanan bilah "
        "menampilkan tombol **Cari**, **Belum duduk**, **Kursi kosong**, dan **Rombongan**.",
        "**Pulau Kiri Atas:** Pemilih **Lantai / Ruangan** (menambah, mengganti nama, atau "
        "menghapus lantai di mode Atur Denah), tombol **Tamu** (membuka laci **Daftar Tamu** pada "
        "mode Pantau Acara dengan tab **Perlu Kursi**, **Belum Kursi**, dan **Sudah Kursi**), menu "
        "pengaturan kanvas (**Kunci kanvas**, **Pelacakan duduk**, **Rapikan meja ke grid**, "
        "**Semua tamu hadir -> duduk**, **Cetak denah**), serta tombol **Cetak**.",
        "**Pulau Kanan Atas:** Kontrol pembesaran (**Perkecil**, angka persentase untuk kembali "
        "ke **100%**, **Perbesar**), **Paskan seluruh ruangan ke layar**, dan **Layar penuh**.",
        "**Dok Melayang Bawah (Atur Denah):** Alat kursor (**Pilih objek** dan **Geser kanvas**), "
        "penambah elemen (**Meja +**, **Kursi +**, **Fasilitas** beserta tab **Area Duduk**), "
        "tombol **Putar bebas**, **Urungkan** (*Undo*), dan **Ulangi** (*Redo*).",
        "**Bilah Kontekstual Objek Terpilih & Legenda:** Muncul di bawah kanvas saat meja, kursi, "
        "atau fasilitas dipilih; tombol **Legenda** di pojok kiri bawah menampilkan arti warna kursi.",
    ])

    m.add_table(
        headers=["Status Warna Kursi", "Arti Kondisi di Lapangan"],
        rows=[
            ["**Kosong** (putih bergaris abu-abu)", "Kursi belum ditempati tamu mana pun."],
            ["**Terisi, belum hadir** (krem lembut)", "Tamu sudah ditempatkan di kursi ini tetapi belum tercatat hadir di **Pintu**."],
            ["**Hadir, belum duduk** (kuning/amber tegas)", "Tamu sudah tercatat hadir di **Pintu** dan sedang menuju kursi ini."],
            ["**Sudah duduk** (hijau solid)", "Tamu sudah hadir dan ditandai sedang duduk di kursinya."],
            ["**Sedang pergi** (hijau muda bergaris putus)", "Tamu sudah hadir dan sedang meninggalkan kursi sementara (misalnya mengambil hidangan atau berfoto)."],
            ["**Tidak hadir** (merah solid)", "Tamu ditandai tidak hadir; kursinya tetap dipertahankan hingga dialihkan atau dikosongkan Usher."],
            ["**VIP** (aksen emas/mahkota)", "Penanda khusus bagi tamu bertipe prioritas."],
        ],
        col_widths_cm=[5.8, 10.8],
    )

    m.add_h2("Prosedur Kerja")
    m.add_h3("Menambahkan Meja, Kursi, dan Fasilitas (Atur Denah)")
    m.add_steps([
        "Pastikan mode **Atur Denah** aktif. Jika ruangan memiliki beberapa lantai, pilih atau "
        "tambahkan lantai terlebih dahulu melalui menu lantai di sudut kiri atas.",
        "Pada dok melayang bawah, klik **Meja** lalu pilih paket satu ketukan (seperti **Bundar "
        "8**, **Bundar 10**, **Persegi 8**, **Panjang 12**, **VIP Sofa**, atau **Meja saja**) "
        "atau atur **Ukuran kustom** dengan kombinasi **Kursi Biasa** dan **Kursi Panjang**, lalu "
        "klik **Tambah**.",
        "Klik **Kursi** untuk menambahkan **1 Kursi**, **Baris 6**, **Kursi Panjang** (2D/3D), "
        "atau jumlah kustom kursi mandiri.",
        "Klik **Fasilitas** untuk menempatkan elemen ruangan (*Pelaminan*, *Prasmanan*, *Pintu "
        "Masuk*, *Panggung Musik*, *Meja Registrasi*, *Photo Booth*, atau nama fasilitas lain), "
        "atau pilih tab **Area Duduk** (*Area VIP*, *Keluarga*, *Rekan Kerja*, *Sahabat*, atau "
        "nama area kustom).",
        "Seret objek pada kanvas ke posisi yang diinginkan; garis bantu otomatis tampil untuk "
        "menyejajarkan objek secara presisi. Gunakan gagang ubah ukuran pada tepi objek, putar 90 "
        "derajat pada bilah objek terpilih, atau aktifkan **Putar bebas** di dok bawah untuk "
        "memutar dengan sudut bebas.",
    ])

    m.add_h3("Menggunakan Tata Letak Otomatis dan Perataan")
    m.add_steps([
        "Untuk menyusun seluruh meja tidak terkunci dalam ruangan aktif menjadi barisan teratur "
        "secara otomatis, buka menu pengaturan kanvas di kiri atas lalu klik **Rapikan meja ke grid**.",
        "Untuk merapikan kursi mengelilingi satu meja tertentu, pilih meja tersebut, buka panel "
        "susun otomatis pada bilah bawah, lalu pilih **Keliling**, **2 Sisi**, atau **1 Sisi**.",
        "Untuk meratakan beberapa objek sekaligus, seret kotak seleksi di atas beberapa objek "
        "(atau tahan **Shift** sambil mengklik tiap objek), lalu buka menu perataan untuk memilih "
        "rata kiri/tengah/kanan/atas/bawah, bagi jarak merata, atau rapikan susunan.",
        "Apabila hasil tata letak perlu dikembalikan, tekan **Urungkan** (`Ctrl + Z`) di dok bawah.",
    ])

    m.add_h3("Memantau dan Menempatkan Tamu pada Hari Acara (Pantau Acara)")
    m.add_steps([
        "Pilih tab **Pantau Acara** pada bilah atas (mode ini terpilih otomatis sejak tanggal "
        "acara).",
        "Klik tombol **Tamu** di pulau kiri atas untuk membuka laci **Daftar Tamu**, lalu pilih "
        "tab **Perlu Kursi**, **Belum Kursi**, atau **Sudah Kursi**.",
        "Untuk menempatkan tamu ke kursi, klik **Tempatkan** lalu ketuk meja atau kursi tujuan "
        "di kanvas, atau seret langsung kartu tamu dari laci ke atas meja/kursi di kanvas.",
        "Ketuk satu kursi atau meja pada kanvas untuk mencatat kehadiran cepat, mengubah status "
        "duduk (**Sedang Duduk** / **Sedang Pergi**), memindahkan atau menukar kursi, atau "
        "mengalihkan kursi merah milik tamu tidak hadir. Untuk menandai seluruh tamu hadir di "
        "ruangan menjadi duduk sekaligus, buka pengaturan kanvas lalu pilih **Semua tamu hadir -> duduk**.",
        "Gunakan tombol **Cari** untuk melompat langsung ke kursi tamu tertentu, **Belum duduk** "
        "untuk menyorot tamu hadir yang belum duduk, **Kursi kosong** untuk mencari kursi tersisa, "
        "dan **Rombongan** untuk menampilkan garis penghubung antar-kursi milik satu rombongan.",
    ])

    m.add_h3("Navigasi Kanvas dan Cetak Denah")
    m.add_steps([
        "Geser tampilan ruangan dengan menyeret ruang kosong kanvas (pada mode **Atur Denah**, "
        "aktifkan alat **Geser kanvas** di dok bawah atau tahan tombol **Spasi**).",
        "Perbesar atau perkecil kanvas dengan gerakan cubit dua jari, roda gulir tetikus, atau "
        "tombol **Perbesar** / **Perkecil** di pulau kanan atas. Klik angka persentase untuk "
        "kembali ke **100%**, dan klik **Paskan seluruh ruangan ke layar** (atau tekan **0**) "
        "untuk melihat seluruh ruangan.",
        "Aktifkan **Kunci kanvas** pada menu pengaturan kanvas bila ingin mencegah pergeseran "
        "tampilan saat berjalan membawa tablet. Klik **Cetak** di kiri atas untuk mencetak denah.",
    ])
    m.add_callout(
        "CATATAN",
        "Secara otomatis, halaman **Denah** dibuka pada mode **Atur Denah** sebelum tanggal acara "
        "dan beralih ke **Pantau Acara** pada hari acara. Hanya **Admin** dan **Usher Utama** "
        "yang dapat masuk ke mode **Atur Denah**; Usher lainnya tetap leluasa mengelola tamu dan "
        "kursi pada mode **Pantau Acara**.",
    )

    # =======================================================================
    # 10. HALAMAN RUNDOWN
    # =======================================================================
    m.start_section("Halaman Rundown")
    m.add_body(
        "Halaman **Rundown** berfungsi menyusun jadwal kegiatan dari awal hingga penutupan acara "
        "serta memantau sesi yang sedang berlangsung pada hari pelaksanaan. Perubahan status sesi "
        "langsung terlihat serempak pada seluruh perangkat **Meja Registrasi**, **Usher**, dan "
        "**Admin**."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "11-halaman-rundown.png",
        "Halaman Rundown menampilkan pemantauan sesi berjalan dan garis waktu acara.",
        "Halaman Rundown dengan spanduk sesi Sedang Berlangsung, jam lokal, progres selesai, tombol Selesai & Lanjut, filter, dan garis waktu sesi.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Spanduk Status Langsung:** Menampilkan sesi yang **Sedang Berlangsung** (atau **Sesi "
        "Berikutnya**), jam pelaksanaan, lokasi, jam lokal perangkat, persentase kemajuan sesi "
        "selesai, serta tombol kendali cepat satu ketukan (**Mulai Sesi**, **Selesai & Lanjut**, "
        "**Tandai Selesai**, atau **Reset Status**).",
        "**Bilah Filter dan Aksi:** Kolom pencarian kegiatan/waktu/PIC, filter **Status** (*Belum "
        "Mulai*, *Sedang Berlangsung*, *Selesai*), filter **Tim** (*Meja Registrasi*, *Usher*, "
        "*Momen Kunci*), tombol **Cetak**, dan tombol **Tambah Sesi**.",
        "**Garis Waktu Sesi:** Menampilkan daftar kronologis sesi dengan kolom jam mulai–selesai "
        "dan durasi di kiri, penanda urutan/status di tengah, serta kartu rincian (lencana "
        "**Momen Kunci**, fokus tim, lokasi, **PIC**, catatan lapangan, tombol **Mulai**, "
        "**Selesai**, **Ubah**, geser urutan atas/bawah, duplikat, dan hapus) di kanan.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Menyusun Sesi Jadwal Acara")
    m.add_steps([
        "Klik **Tambah Sesi** (atau **Buat Sesi Pertama** bila jadwal masih kosong) untuk membuka "
        "jendela **Tambah Sesi Susunan Acara**.",
        "Untuk mempercepat pengisian, pilih salah satu preset pada **Isi Cepat dari Sesi Umum "
        "Resepsi** (**Briefing Tim**, **Buka Registrasi**, **Kirab Pengantin**, **Sambutan & "
        "Doa**, **Buka Prasmanan**, **Foto VIP**, **Penutupan**), atau ketik langsung **Nama "
        "Kegiatan / Sesi Acara**.",
        "Atur **Waktu Mulai** dan **Waktu Selesai** (tersedia tombol **Durasi cepat**: **+15 mnt**, "
        "**+30 mnt**, **+45 mnt**, **+60 mnt**).",
        "Tentukan **Fokus Tim** (**Semua Tim**, **Meja Registrasi**, atau **Usher**), **Status "
        "Sesi**, **Lokasi Kegiatan** (dapat memilih saran otomatis dari ruangan dan fasilitas "
        "denah), serta **Penanggung Jawab / PIC**.",
        "Aktifkan saklar **Tandai sebagai Momen Kunci** bila sesi memerlukan perhatian khusus, "
        "dan tambahkan **Catatan Teknis / Cue Lapangan** bila perlu.",
        "Klik **Simpan Sesi** (atau **Simpan & Tambah Lagi** untuk langsung menyusun sesi "
        "berikutnya dengan jam mulai berlanjut otomatis).",
    ])

    m.add_h3("Memantau Tahapan pada Hari Pelaksanaan")
    m.add_steps([
        "Saat sesi pertama dimulai, klik **Mulai Sesi** pada spanduk atas atau klik **Mulai** "
        "pada kartu sesi yang sesuai.",
        "Setiap kali rangkaian berpindah ke tahap berikutnya, klik **Selesai & Lanjut** di spanduk "
        "atas agar sesi aktif selesai dan sesi berikutnya langsung berstatus **Sedang Berlangsung**.",
        "Bila seluruh sesi diuji saat gladi bersih, klik **Reset Status** lalu **Ya, Reset Status** "
        "untuk mengembalikan semua sesi menjadi *Belum Mulai*.",
    ])

    m.add_h3("Mengubah Urutan, Menyaring, dan Mencetak Jadwal")
    m.add_steps([
        "Gunakan tombol panah atas/bawah pada kartu sesi untuk memindahkan urutan sesi (pastikan "
        "filter dan pencarian dalam keadaan kosong).",
        "Gunakan ikon duplikat untuk menyalin sesi serupa, klik **Ubah** (atau ketuk kolom jam "
        "di sisi kiri sesi) untuk memperbarui isi, atau klik ikon tempat sampah lalu **Ya** untuk "
        "menghapus sesi.",
        "Saring tampilan menurut **Tim** atau **Status** bila diperlukan, lalu klik **Cetak** "
        "untuk mencetak lembar susunan acara yang telah disusun rapi dalam format tabel cetak.",
    ])
    m.add_callout(
        "CATATAN",
        "Saat mencetak dari halaman **Rundown**, susunan acara yang dicetak mengikuti filter tim "
        "yang sedang dipilih sehingga koordinator dapat mencetak jadwal khusus **Meja Registrasi**, "
        "khusus **Usher**, atau gabungan **Semua Tim**.",
    )

    # =======================================================================
    # 11. HALAMAN RINGKASAN
    # =======================================================================
    m.start_section("Halaman Ringkasan")
    m.add_body(
        "Halaman **Ringkasan** menyajikan gambaran menyeluruh mengenai tingkat kehadiran, "
        "keterisian kapasitas meja dan kursi, direktori seluruh tamu, serta daftar zona area dan "
        "fasilitas ruangan dalam satu tampilan yang siap ditinjau maupun dicetak."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "12-halaman-ringkasan.png",
        "Halaman Ringkasan pada tampilan Papan Meja beserta ringkasan metrik acara.",
        "Halaman Ringkasan menampilkan strip metrik Hadir/Tidak Hadir/Kapasitas/Duduk, tab Papan Meja/Semua Tamu/Area & Fasilitas, dan kartu meja.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Strip Metrik Utama:** Menampilkan angka **Hadir** (beserta batang kemajuan), "
        "**Tidak Hadir**, **Kapasitas** (kursi terisi dari total kapasitas), serta **Duduk** "
        "(tampil apabila pelacakan duduk diaktifkan).",
        "**Tab Tampilan:** Terdiri dari tiga tampilan utama, yaitu **Papan Meja**, **Semua Tamu**, "
        "dan **Area & Fasilitas**.",
        "**Bilah Filter dan Cetak:** Tombol **Filter** untuk menyaring berdasarkan **Ruangan** "
        "(bila multi-ruangan), **Tipe**, **Kategori**, dan **Kehadiran** (termasuk *Belum Ada "
        "Kursi*), tombol **Reset**, serta tombol **Cetak**.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Meninjau Okupansi pada Papan Meja")
    m.add_steps([
        "Buka tab **Papan Meja** pada halaman **Ringkasan**.",
        "Pilih mode **Rencana** untuk melihat susunan penempatan tamu yang dijadwalkan di tiap "
        "meja, atau pilih **Kehadiran** untuk membandingkan kapasitas meja dengan tamu yang "
        "benar-benar sudah hadir.",
        "Periksa indikator status tiap meja (*Sisa*, *Penuh*, atau *Kelebihan*), deretan titik "
        "kursi, serta kartu **Kursi Tanpa Meja** dan **Belum Ada Kursi** di bagian akhir daftar.",
    ])

    m.add_h3("Meninjau Direktori Semua Tamu")
    m.add_steps([
        "Pilih tab **Semua Tamu**.",
        "Tentukan cara pengelompokan daftar: **Semua**, **Per Meja**, **Per Ruangan** (bila "
        "lebih dari satu ruangan), atau **Per Kategori**.",
        "Pilih tata letak **Direktori 2 Kolom** untuk pemindaian cepat atau **Tabel Lengkap** "
        "untuk melihat rincian kolom (Nama, Tipe, Kategori, Meja / Kursi, Ruangan, Diundang, "
        "Hadir, Status). Pada **Tabel Lengkap**, klik judul kolom mana saja untuk mengurutkan data.",
    ])

    m.add_h3("Meninjau Area dan Fasilitas serta Mencetak Laporan")
    m.add_steps([
        "Pilih tab **Area & Fasilitas** untuk melihat daftar seluruh **Area Tempat Duduk** dan "
        "**Fasilitas Ruangan** yang terpasang pada denah. Bagi **Usher** dan **Admin**, klik "
        "**Lihat di Denah** pada kartu mana saja untuk langsung mengarahkan kamera denah ke lokasi "
        "tersebut.",
        "Untuk mencetak laporan ringkasan, buka tab yang diinginkan (**Papan Meja**, **Semua Tamu**, "
        "atau **Area & Fasilitas**), atur filter bila perlu, lalu klik **Cetak**.",
        "Untuk mengunduh rekap kehadiran dalam format berkas lembar sebar (`CSV`), buka "
        "**Panel Admin** tab **Acara & Perangkat**, gulir ke bagian **Laporan**, lalu klik "
        "**Unduh CSV Kehadiran**.",
    ])
    m.add_callout(
        "CATATAN",
        "Halaman **Ringkasan** dapat diakses oleh seluruh peran. Bagi petugas **Meja Registrasi**, "
        "tampilan **Papan Meja** disediakan secara baca saja sebagai rujukan cepat untuk membantu "
        "mengarahkan tamu.",
    )

    # =======================================================================
    # 12. UNDANGAN DIGITAL, ALBUM ACARA, DAN LAYAR PROYEKTOR
    # =======================================================================
    m.start_section("Undangan Digital, Album Acara, dan Layar Proyektor")
    m.add_body(
        "Selain ruang kerja kru, Pintu menyediakan halaman publik bagi tamu undangan melalui "
        "ponsel serta dua layar tampilan khusus untuk proyektor atau televisi di ruang acara. "
        "Seluruh tautan publik ini dapat dibuka langsung tanpa masuk akun kru."
    )

    m.add_h2("Tampilan Antarmuka Ponsel Tamu")
    m.add_portrait_figure_pair(
        (
            "13-undangan-digital-ponsel.png",
            "Tampilan Undangan Digital (Kartu Akses Tamu) di layar ponsel tamu.",
            "Layar ponsel Kartu Akses Tamu: nama pasangan, jadwal, Kepada Yth., nomor meja, kode QR, Simpan Kartu QR, dan Buka Album Acara.",
        ),
        (
            "14-album-acara-ponsel.png",
            "Tampilan Album Acara di layar ponsel tamu pada mode Galeri.",
            "Layar ponsel Album Acara: foto sampul, statistik Momen/Galeri/Tamu, Ambil Foto, strip kontributor, tab Galeri dan Feed, serta bilah bawah.",
        ),
    )

    m.add_h2("Undangan Digital (Kartu Akses Tamu)")
    m.add_body(
        "Setiap tamu dalam daftar undangan memiliki tautan **Kartu Akses Tamu** unik yang "
        "dibagikan penyelenggara dari halaman **Tamu**. Saat dibuka di ponsel, kartu diawali "
        "animasi pembukaan amplop bersegel lilin lalu menampilkan tiket QR siap pindai."
    )
    m.add_bullets([
        "**Identitas Acara & Tamu:** Menampilkan nama acara/mempelai, tanggal, waktu, nama lokasi, "
        "kotak **Kepada Yth.** berisi nama tamu, jumlah orang, serta nomor meja apabila sudah "
        "ditempatkan.",
        "**Kode QR Registrasi:** Kode QR dan kode akses unik tamu yang ditunjukkan di meja "
        "registrasi untuk dipindai pada halaman **Pintu**.",
        "**Simpan Kartu QR:** Menyimpan gambar Kartu QR ke galeri ponsel tamu agar tetap dapat "
        "ditunjukkan walaupun sinyal di lokasi acara lemah.",
        "**Tautan Album Acara:** Bagian bawah kartu menampilkan potongan **Album Acara** dengan "
        "tombol **Buka Album Acara** apabila modul Album Acara aktif (nama tamu langsung terisi "
        "otomatis saat membuka album melalui tombol ini).",
    ])

    m.add_h2("Album Acara")
    m.add_body(
        "**Album Acara** adalah ruang galeri kolaboratif tempat tamu memotret dan mengunggah momen "
        "selama acara berlangsung dengan pilihan filter warna film, melihat hasil foto tamu lain, "
        "dan mengunduh kenangan."
    )

    m.add_h3("Masuk dan Mengunggah Foto dengan Pilihan Filter")
    m.add_steps([
        "Buka tautan Album Acara dari tombol **Buka Album Acara** pada Kartu Akses Tamu atau "
        "pindai kode QR pada kartu meja atau layar proyektor.",
        "Pada layar pembuka, isi nama pada kolom **Nama kamu** (terisi otomatis bila berasal dari "
        "tautan undangan) lalu ketuk **Masuk Album**.",
        "Untuk memotret langsung dengan kamera bawaan ponsel, ketuk tombol **Ambil Foto**. Untuk "
        "memilih beberapa foto dari galeri ponsel, ketuk ikon galeri di sebelah kanannya.",
        "Untuk memilih filter warna sebelum memotret atau mengunggah, ketuk ikon pengatur tone "
        "atau tombol **+** pada bilah bawah guna membuka lembar **Bagikan Foto**.",
        "Pilih salah satu dari empat **Tone film**: **Asli**, **Hangat**, **Monokrom**, atau "
        "**Malam**. Kemudian pilih **Kamera HP** (disarankan untuk hasil paling tajam di ruangan "
        "redup), **Pilih dari Galeri**, atau **Pratinjau Filter (Kamera Browser)** untuk memotret "
        "langsung dengan pratinjau filter di layar.",
    ])

    m.add_h3("Menyaring, Melihat, dan Mengunduh Foto")
    m.add_steps([
        "Gunakan strip kontributor di bawah bilah aksi untuk menyaring tampilan: **Semua**, "
        "**Foto Saya** (menampilkan sisa kuota unggah pribadi), foto milik tamu tertentu, atau "
        "ketuk **+N Lainnya** untuk mencari nama tamu lain.",
        "Beralih antara tampilan **Galeri** (susunan foto ringkas multi-kolom) dan **Feed** "
        "(kartu sosial berurutan lengkap dengan waktu unggah dan nama filter).",
        "Ketuk satu foto untuk membuka pratinjau layar penuh; gunakan tombol **Perbesar** (atau "
        "ketuk ganda) untuk pembesaran 2 kali, geser kiri/kanan untuk berpindah foto, klik "
        "**Unduh** untuk menyimpan satuan, atau klik **Hapus** (konfirmasi dua ketukan) khusus "
        "pada foto milik sendiri.",
        "Untuk mengunduh banyak foto sekaligus, ketuk ikon **Info** lalu klik **Unduh Arsip Foto "
        "(ZIP)**. Pada layar komputer, tersedia pula tombol **Pilih Foto** untuk mengunduh foto "
        "pilihan saja.",
    ])

    m.add_h3("Mengganti Identitas Perangkat pada Album Acara")
    m.add_body(
        "Apabila satu ponsel digunakan bergantian oleh tamu lain atau Anda ingin masuk ulang "
        "dengan nama berbeda, bersihkan identitas sesi pada perangkat tersebut dengan langkah berikut:"
    )
    m.add_steps([
        "Pada halaman **Album Acara**, ketuk ikon **Info** di bilah aksi atas.",
        "Gulir lembar informasi hingga ke bagian paling bawah.",
        "Ketuk tombol **Ganti Nama / Keluar dari Roll**. Sesi tamu pada perangkat akan dikosongkan "
        "dan layar kembali ke halaman masuk **Nama kamu**.",
    ])

    m.add_h2("Layar Proyektor")
    m.add_body(
        "Pintu menyediakan dua tampilan layar lebar yang dibuka dari **Panel Admin** tab "
        "**Acara & Perangkat** untuk ditampilkan pada proyektor atau televisi ruang resepsi."
    )
    m.add_figure(
        "15-layar-proyektor-album.png",
        "Tampilan Layar Proyektor Album Acara (Dinding Polaroid) pada layar lebar.",
        "Layar Proyektor Album Acara 16:9: panel kiri sampul/statistik/QR pindai album, panel kanan sebaran Polaroid foto tamu, dan bilah kontrol Auto-Sorot, Mode Terang, serta Layar Penuh.",
        orientation="landscape",
    )

    m.add_h3("Menjalankan Layar Proyektor Album Acara (Dinding Polaroid)")
    m.add_steps([
        "Pada komputer yang terhubung ke proyektor atau layar LED, buka **Panel Admin** tab "
        "**Acara & Perangkat**, gulir ke kartu **Album Acara**, lalu klik **Buka Layar Proyektor**.",
        "Panel kiri layar menampilkan sampul acara, jumlah **Momen**, jumlah **Tamu**, status "
        "galeri, serta kode QR besar dengan ajakan *Scan untuk ikut mengisi & unduh Album*. Panel "
        "kanan menampilkan hingga 30 cetakan Polaroid foto terbaru yang diperbarui otomatis secara "
        "berkala (tersedia panah halaman apabila foto melebihi 30).",
        "Gerakkan penunjuk tetikus ke sudut kanan atas untuk memunculkan bilah kontrol proyektor "
        "(otomatis meredup setelah 3 detik diam): klik **Auto-Sorot** agar foto baru atau bergilir "
        "tampil besar secara berkala, klik **Mode Terang** atau **Mode Gelap** sesuai pencahayaan "
        "ruangan, dan klik **Layar Penuh** untuk memenuhi layar proyektor.",
        "Klik salah satu kartu Polaroid untuk membuka sorotan besar lengkap dengan kartu "
        "**Scan & Unduh Foto Ini** (kode QR khusus untuk mengunduh foto tersebut ke ponsel tamu), "
        "tombol **Unduh Foto**, serta navigasi **Sebelumnya** dan **Berikutnya**.",
    ])

    m.add_h3("Menjalankan Layar Sapa")
    m.add_steps([
        "Pada **Panel Admin** tab **Acara & Perangkat**, buka kartu **Kartu Akses QR & Layar Sapa** "
        "lalu klik **Buka Layar Sapa**.",
        "Saat belum ada tamu yang baru masuk, layar menampilkan judul acara dan lokasi secara "
        "tenang. Begitu petugas mencatat kehadiran di halaman **Pintu**, layar otomatis menampilkan "
        "sapaan *Selamat Datang*, nama lengkap tamu, lencana **VIP** (bila prioritas), dan nomor "
        "meja secara bergiliran selama 6 detik per tamu.",
    ])
    m.add_callout(
        "CATATAN",
        "Pada peramban ponsel, pengunduhan **Unduh Arsip Foto (ZIP)** untuk album berisi lebih "
        "dari 30 foto akan menampilkan peringatan batas memori dengan pilihan **Unduh 30 terbaru**. "
        "Untuk mengunduh seluruh foto berjumlah besar sekaligus, buka tautan Album Acara atau "
        "**Panel Admin** melalui komputer atau laptop.",
    )

    # =======================================================================
    # 13. PANEL ADMIN
    # =======================================================================
    m.start_section("Panel Admin")
    m.add_body(
        "**Panel Admin** adalah pusat kendali penyelenggara untuk mengelola daftar acara, "
        "membagikan akses perangkat kru, mengatur **PIN Admin** dan akun petugas, menyusun "
        "pengaturan acara serta Album Acara, dan meninjau riwayat aktivitas. Halaman ini hanya "
        "dapat dibuka oleh sesi **Admin**."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "16-panel-admin-staf-pin.png",
        "Panel Admin tab Staf & PIN untuk pengelolaan PIN Admin dan daftar petugas.",
        "Panel Admin tab Staf & PIN menampilkan 5 menu kiri, pemilih Acara aktif, kartu PIN Admin, formulir Tambah Staf Acara, dan Daftar Staf.",
        orientation="landscape",
    )
    m.add_figure(
        "17-panel-admin-pengaturan.png",
        "Panel Admin tab Acara & Perangkat dengan kartu Akses Kru Hari-H dan pengaturan acara.",
        "Panel Admin tab Acara & Perangkat menampilkan kartu Akses Kru Hari-H, Identitas Acara, dan Kartu Akses QR & Layar Sapa.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Bilah Navigasi Kiri Admin:** Memuat lima menu pengelolaan: **Staf & PIN**, **Rundown**, "
        "**Catatan Aktivitas**, **Acara & Perangkat**, dan **Kelola Acara**, serta dua tombol "
        "bawah: **Ke Layar Petugas** (kembali ke ruang kerja **Pintu**) dan **Keluar dari akun**.",
        "**Pemilih Acara Aktif:** Berada di sudut kanan atas tajuk Panel Admin untuk berpindah "
        "antar-acara milik instansi dalam satu ketukan.",
        "**Tab Staf & PIN:** Berisi kartu **PIN Admin**, formulir **Tambah Staf Acara**, "
        "**Daftar Staf**, dan ringkasan **Tangga Peran**.",
        "**Tab Acara & Perangkat:** Berisi kartu **Akses Kru Hari-H**, **Identitas Acara**, "
        "**Kartu Akses QR & Layar Sapa**, **Album Acara** (sub-tab **Pengaturan & QR** dan "
        "**Moderasi Galeri**), **Laporan**, **Akun & Login Nomor HP**, dan bagian lipat "
        "**Pengaturan Lanjutan**.",
        "**Tab Kelola Acara:** Menampilkan kuota acara, daftar seluruh acara instansi, kartu "
        "**Akses Kru** per acara, dan tombol **Buat Acara Baru**.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Mengelola Acara dan Kartu Akses Kru Hari-H")
    m.add_steps([
        "Buka tab **Kelola Acara** untuk melihat seluruh acara milik instansi beserta status "
        "kuota dan masa aktif paket.",
        "Klik **Buka acara ini** pada acara yang ingin dikelola, atau klik **Akses Kru** untuk "
        "membuka kartu **Akses Kru Hari-H** (**Salin Kode**, **Salin Link Kru**, **Unduh QR**). "
        "Bila tablet sedang terpasang pada acara tersebut, tombol **Lepas Tablet** tersedia di "
        "bagian bawah kartu.",
        "Klik **Buat Acara Baru** untuk membuat acara tambahan selama kuota masih tersedia.",
    ])

    m.add_h3("Mengelola PIN Admin (Aktif/Nonaktif, Lihat, Salin, dan Ubah)")
    m.add_steps([
        "Buka tab **Staf & PIN** lalu temukan kartu **PIN Admin** di bagian atas.",
        "Untuk menyalakan atau mematikan gerbang PIN, ketuk saklar **PIN Admin Aktif** / "
        "**PIN Admin Nonaktif**. Apabila PIN belum pernah dibuat sebelumnya, menyalakan saklar "
        "langsung membuka jendela **Atur PIN Admin**.",
        "Pada jendela **Atur PIN Admin** (atau saat mengklik **Atur PIN** / **Ubah PIN**), "
        "masukkan 6 angka PIN baru lalu ketik ulang 6 angka yang sama untuk konfirmasi dan klik "
        "**Simpan PIN Admin**.",
        "Saat **PIN Admin** aktif, gunakan tombol **Lihat** / **Sembunyikan** pada baris "
        "**PIN saat ini** untuk memeriksa angka PIN, dan klik **Salin** untuk menyalinnya ke "
        "papan klip.",
    ])

    m.add_h3("Menambah dan Mengelola Staf serta PIN Petugas")
    m.add_steps([
        "Pada tab **Staf & PIN**, isi **Nama Staf** pada formulir **Tambah Staf Acara**.",
        "Pilih **Peran Staf**: **Meja Registrasi** atau **Usher**. Jika memilih **Usher**, Anda "
        "dapat mengaktifkan saklar **Jadikan Usher Utama** untuk memberikan kewenangan mengubah "
        "tata letak pada mode **Atur Denah** (satu acara hanya memiliki satu Usher Utama).",
        "Isi **PIN Unik (4–6 angka)** lalu klik **Simpan Staf Baru**.",
        "Pada **Daftar Staf**, gunakan baris PIN tiap petugas untuk **Lihat** / **Tutup** atau "
        "**Salin** PIN. Gunakan tombol **Jadikan Utama** / **Cabut Utama** (khusus Usher aktif), "
        "**Nonaktifkan** / **Aktifkan**, **Reset PIN**, atau ikon hapus untuk memperbarui akses staf.",
    ])

    m.add_h3("Mengatur Identitas Acara, Kartu QR, dan Layar Sapa")
    m.add_steps([
        "Buka tab **Acara & Perangkat**. Pada kartu **Identitas Acara**, perbarui **Nama Acara**, "
        "**Tanggal Acara**, atau **Jenis Acara**, lalu klik **Simpan**.",
        "Pada kartu **Kartu Akses QR & Layar Sapa**, isi **Nama Acara / Mempelai**, **Tanggal "
        "Acara**, **Waktu Acara**, dan **Lokasi / Venue**. Buka bagian **Detail tambahan "
        "(opsional)** untuk melengkapi *Alamat Venue*, *Link Google Maps*, *Dress code*, *Amplop "
        "Digital*, dan *Pesan Sambutan*, lalu klik **Simpan**.",
        "Gunakan tombol **Buka Pratinjau Kartu QR** untuk memeriksa tampilan undangan contoh dan "
        "**Buka Layar Sapa** untuk menjalankan layar sambutan tamu.",
    ])

    m.add_h3("Mengatur Album Acara, Kartu Meja QR, dan Moderasi Galeri")
    m.add_steps([
        "Pada kartu **Album Acara** tab **Pengaturan & QR**, gunakan tombol **Salin Tautan**, "
        "**Buka Pratinjau**, dan **Buka Layar Proyektor** untuk mengakses album yang sudah aktif "
        "otomatis.",
        "Unggah gambar pada bagian **Foto Sampul** (pilih berkas atau seret gambar ke kotak "
        "unggah) untuk menghias halaman pembuka album tamu dan layar proyektor.",
        "Buka bagian lipat **Pengaturan Lanjutan** di dalam kartu Album Acara apabila ingin "
        "mengubah alamat tautan album, memilih **Waktu Reveal Galeri** (**Langsung tampil** atau "
        "**Jadwal reveal** lengkap dengan tanggal dan jam), mengatur saklar akses galeri bersama, "
        "mengubah **Batas Foto per Tamu** (1–200, dengan tombol cepat 10, 20, 30, 50), atau memilih "
        "**Filter Film Bawaan** (**Asli**, **Hangat**, **Monokrom**, **Malam**), lalu klik "
        "**Simpan Pengaturan**.",
        "Pada panel kanan **Pratinjau Kartu Meja QR**, klik **Unduh QR (PNG)** atau klik "
        "**Cetak Kartu Meja** lalu pilih tata letak kertas (**1× A5**, **2× A6 di A4** dengan "
        "garis potong untuk printer kantor, atau **1× A6**).",
        "Buka tab **Moderasi Galeri** untuk memantau jumlah foto tampil dan tersembunyi, menyaring "
        "foto menurut visibilitas atau nama tamu, menyembunyikan/menampilkan ulang maupun menghapus "
        "foto, klik **Buka Reveal Sekarang** bila ingin membuka galeri terjadwal lebih awal, "
        "**Muat Ulang** untuk menarik foto terbaru, serta **Unduh Semua (ZIP)** untuk arsip penuh.",
    ])

    m.add_h3("Mengelola Laporan, Login Nomor HP, Kategori, Tipe, dan Catatan Aktivitas")
    m.add_steps([
        "Pada bagian **Laporan**, klik **Unduh CSV Kehadiran** untuk menyimpan rekap daftar tamu "
        "dan jam hadir, atau klik **Cetak Ringkasan**.",
        "Pada kartu **Akun & Login Nomor HP**, tambahkan atau perbarui **Nomor HP (WhatsApp)** "
        "lalu klik **Simpan Nomor HP** agar akun Admin dapat masuk menggunakan email maupun nomor HP.",
        "Buka bagian lipat **Pengaturan Lanjutan** untuk mengatur saklar **Modul Acara** "
        "(mengaktifkan/menonaktifkan *Kartu Akses QR & Layar Sapa* serta *Album Acara*), memilih "
        "**Ukuran Cetak QR** (*Thermal 58mm*, *Thermal 80mm*, *Stiker 50×70mm*, atau *Kartu A6 "
        "(105×148mm)*) beserta **Tes Cetak**, mengelola **Kategori Tamu** dan **Tipe Tamu** "
        "(tambah, ubah warna/nama, urutkan, atur tipe bawaan atau prioritas, hapus), serta "
        "**Lepas perangkat** dan **Keluar dari akun**.",
        "Buka tab **Catatan Aktivitas** pada bilah navigasi kiri untuk meninjau daftar kronologis "
        "seluruh perubahan yang dilakukan kru dan Admin beserta waktu kejadiannya.",
    ])
    m.add_callout(
        "PERHATIAN",
        "**PIN Admin** bersifat opsional. Jika dinonaktifkan, akses **Panel Admin** dari tablet "
        "yang memakai sesi Admin berlangsung langsung tanpa permintaan PIN. Tombol **Keluar dari "
        "akun** selalu mengeluarkan sesi secara langsung dan memutus pasangan perangkat kembali "
        "ke halaman **MASUK KE ACARA**.",
    )

    # =======================================================================
    # 14. PEMECAHAN MASALAH
    # =======================================================================
    m.start_section("Pemecahan Masalah")
    m.add_body(
        "Gunakan tabel referensi berikut untuk menangani kendala operasional yang paling sering "
        "ditemui saat persiapan maupun selama acara berlangsung."
    )
    m.add_table(
        headers=["Gejala", "Kemungkinan Penyebab", "Langkah Penanganan"],
        rows=[
            [
                "Muncul penanda **Tidak ada koneksi — editan dijeda** atau tombol check-in tidak dapat ditekan.",
                "Sambungan Wi-Fi atau jaringan seluler pada tablet terputus atau tidak stabil.",
                "Periksa koneksi internet tablet atau hubungkan ke jaringan cadangan (hotspot). Setelah indikator kembali **Sinkron**, data dimuat ulang otomatis dan pencatatan dapat dilanjutkan.",
            ],
            [
                "Petugas lupa PIN saat masuk di halaman **Pilih Peran** atau **Ganti petugas**.",
                "PIN 4–6 angka petugas tidak tercatat atau keliru dimasukkan.",
                "Minta Admin membuka **Panel Admin** tab **Staf & PIN**, lalu klik **Lihat** atau **Salin** pada baris PIN staf terkait, atau klik **Reset PIN** untuk membuat PIN baru yang langsung berlaku di semua tablet.",
            ],
            [
                "Lupa **PIN Admin** atau papan angka terkunci sementara beberapa detik.",
                "PIN Admin 6 angka salah dimasukkan berulang kali sehingga pengaman sementara aktif.",
                "Tunggu hitungan detik kunci selesai, atau klik tautan **Lupa PIN? Masuk dengan Email atau Nomor HP** untuk masuk menggunakan email atau nomor HP dan kata sandi Admin, lalu ubah PIN di tab **Staf & PIN**.",
            ],
            [
                "Perangkat membuka daftar tamu dari acara yang salah.",
                "Tablet masih terpasang pada acara sebelumnya atau kru memasukkan Kode Acara lain.",
                "Buka lembar **Ganti petugas** lalu klik **Ganti Acara** (atau klik **Gunakan kode acara lain** pada layar **Pilih Peran**), kemudian masukkan **Kode Acara** yang benar atau pindai **QR Akses Tablet** acara aktif.",
            ],
            [
                "Kartu peran **Meja Registrasi** atau **Usher** nonaktif dengan penanda *Belum ada petugas*.",
                "Admin belum mendaftarkan staf aktif pada peran tersebut untuk acara yang sedang dibuka.",
                "Klik **Masuk Admin**, buka tab **Staf & PIN**, tambahkan minimal satu staf pada peran yang dibutuhkan, lalu kembali ke layar petugas.",
            ],
            [
                "Tamu datang tanpa undangan atau namanya tidak ditemukan saat dicari di **Pintu**.",
                "Tamu tidak tercatat di daftar undangan awal atau nama ditulis dengan ejaan berbeda.",
                "Coba cari menggunakan sebagian nama belakang atau kategori tamu. Jika benar tanpa undangan, klik kartu **Tambah walk-in** atau tombol **Walk-in**, pilih tipe dan kategori, lalu klik **Tambah & tandai hadir**.",
            ],
            [
                "Kamera **Scan QR** di halaman **Pintu** tidak menyala atau menampilkan pesan galat.",
                "Izin kamera pada peramban belum diberikan atau kamera sedang dipakai aplikasi lain.",
                "Buka pengaturan peramban untuk mengizinkan akses kamera, tutup aplikasi lain yang memakai kamera, lalu klik **Coba lagi** pada jendela pemindai. Bila masih terkendala, catat kehadiran melalui pencarian nama.",
            ],
            [
                "Layar menampilkan penutup **Akses Layar HP Dibatasi**.",
                "Halaman ruang kerja operasional dibuka pada layar ponsel yang terlalu sempit.",
                "Gunakan tablet atau komputer/laptop sesuai ketentuan operasional. Jika dalam keadaan darurat terpaksa memakai ponsel, aktifkan opsi *Situs Desktop* pada menu peramban dalam posisi tegak.",
            ],
            [
                "Tamu tidak dapat membuka Undangan Digital / Album Acara, atau foto tamu lain belum tampil di Album Acara.",
                "Modul terkait belum diaktifkan di Pengaturan, atau Album Acara masih menggunakan mode **Jadwal reveal** / galeri pribadi.",
                "Buka **Panel Admin** tab **Acara & Perangkat**. Periksa saklar **Modul Acara** di dalam **Pengaturan Lanjutan**. Untuk Album Acara terjadwal, buka tab **Moderasi Galeri** lalu klik **Buka Reveal Sekarang**, atau aktifkan opsi galeri bersama di **Pengaturan Lanjutan** album.",
            ],
        ],
        col_widths_cm=[4.2, 4.8, 7.6],
    )

    # =======================================================================
    # 15. LAMPIRAN: KONSOL PENGELOLA UTAMA
    # =======================================================================
    m.start_section("Lampiran: Konsol Pengelola Utama")
    m.add_body(
        "Lampiran ini diperuntukkan khusus bagi operator penyedia layanan Pintu. **Konsol "
        "Superadmin** berjalan pada alamat internal `/#/console` dengan sesi terpisah dari ruang "
        "kerja pelanggan maupun perangkat kru."
    )

    m.add_h2("Tampilan Antarmuka")
    m.add_figure(
        "18-konsol-pengelola-utama.png",
        "Konsol Pengelola Utama (Konsol Superadmin) pada tab Instansi.",
        "Halaman Konsol Superadmin tab Instansi: empat ringkasan status, pencarian, Buat Baru, serta tabel instansi dengan tombol Salin Kode, Salin Link, Detail, dan Ubah.",
        orientation="landscape",
    )
    m.add_bullets([
        "**Bilah Atas Konsol:** Menampilkan identitas operator, tiga menu utama (**Instansi**, "
        "**Akun Admin EO**, **Dukungan & Jejak**), dan tombol **Keluar**.",
        "**Ringkasan Status Instansi:** Empat kartu yang dapat diklik untuk menyaring daftar "
        "(**Total Instansi**, **Aktif**, **Belum Dipakai**, **Nonaktif / Selesai**).",
        "**Tabel Daftar Instansi:** Menampilkan nama instansi, lencana status dan masa aktif, "
        "kolom **Lisensi & Kode Acara** (lengkap dengan tombol **Salin Kode**, **Salin Link**, "
        "atau **Buat Ulang Kode** / **Buat Lisensi**), informasi kuota acara dan staf, serta "
        "tombol aksi **Detail**, **Ubah**, dan **Hapus**.",
    ])

    m.add_h2("Prosedur Kerja")
    m.add_h3("Masuk ke Konsol Pengelola Utama")
    m.add_steps([
        "Buka alamat internal `/#/console` pada peramban komputer operator.",
        "Masukkan **Email Superadmin** dan **Kata Sandi** yang terdaftar sebagai pengelola utama.",
        "Klik **Masuk Konsol**.",
    ])

    m.add_h3("Membuat Instansi Baru dan Menyalin Kode Lisensi serta Tautan Aktivasi")
    m.add_steps([
        "Pada tab **Instansi**, klik tombol **Buat Baru** di kanan atas tabel.",
        "Isi **Nama Instansi**, **Kuota Acara**, dan **Masa Aktif (hari)**, lalu klik **Buat Instansi**.",
        "Pada jendela **Instansi berhasil dibuat**, klik **Salin Kode** untuk menyalin **Kode "
        "Lisensi** atau klik **Salin Link** untuk menyalin tautan aktivasi langsung "
        "(`/?aktivasi=<KODE-LISENSI>`) yang dapat segera dikirim kepada penyelenggara.",
        "Klik **Selesai**. Kode lisensi dan tautan aktivasi tetap dapat dilihat serta disalin "
        "ulang kapan saja langsung dari kolom **Lisensi & Kode Acara** pada baris instansi terkait.",
    ])

    m.add_h3("Membuat Ulang Kode, Mencabut Lisensi, dan Mengubah Detail Instansi")
    m.add_steps([
        "Apabila instansi membutuhkan kode lisensi baru (atau masih memiliki kode lama yang tidak "
        "tersimpan), klik **Buat Ulang Kode** atau **Buat Lisensi** langsung di baris tabel. "
        "Kode lama yang belum dipakai otomatis dicabut.",
        "Klik **Detail** pada baris instansi untuk meninjau daftar acara dan **Kode Acara** milik "
        "instansi, menerbitkan ulang kode (**Buat Ulang Lisensi**), mencabut kode (**Cabut Kode** "
        "lalu **Yakin Cabut?**), atau menonaktifkan/mengaktifkan kembali akses instansi "
        "(**Nonaktifkan** / **Aktifkan Kembali**).",
        "Klik **Ubah** untuk memperbarui **Nama Instansi**, **Kuota Acara**, tanggal **Aktif Sampai**, "
        "atau **Status Akses Instansi**, lalu klik **Simpan Perubahan**.",
        "Klik **Hapus** untuk menghapus instansi secara permanen (instansi dengan 0 acara memakai "
        "konfirmasi dua ketukan **Yakin Hapus?**; instansi yang sudah memiliki acara mewajibkan "
        "pengetikan ulang nama instansi lalu klik **Hapus Permanen**).",
    ])

    m.add_h3("Mengelola Akun Admin EO dan Mode Dukungan")
    m.add_steps([
        "Buka tab **Akun Admin EO** untuk melihat seluruh akun penyelenggara. Gunakan **Buat Baru** "
        "untuk membuat akun Admin langsung, **Ubah** untuk memperbarui nama atau memindahkan "
        "instansi, **Reset Sandi** (tersedia tombol **Acak** dan **Salin**) untuk mengganti kata "
        "sandi, atau **Hapus** untuk menghapus akun.",
        "Buka tab **Dukungan & Jejak** untuk membuka acara pelanggan dalam **Mode Dukungan**: "
        "pilih **Instansi**, pilih **Acara**, isi **Alasan Dukungan** (minimal 3 karakter), lalu "
        "klik **Masuk Mode Dukungan**.",
        "Selama berada di dalam acara pelanggan, spanduk merah **Mode Dukungan** selalu tampil di "
        "bagian atas layar. Setelah bantuan selesai, klik **Keluar dari Mode Dukungan** pada "
        "spanduk tersebut atau klik **Akhiri Sesi** pada tab **Dukungan & Jejak**.",
    ])
    m.add_callout(
        "PERHATIAN",
        "Setiap sesi dan perubahan selama **Mode Dukungan** dicatat pada riwayat aktivitas "
        "pelanggan beserta alasan dukungan dan identitas operator. Penghapusan instansi yang "
        "memiliki acara bersifat permanen dan turut menghapus seluruh acara, tamu, staf, denah, "
        "dan akun Admin EO di bawah instansi tersebut.",
    )

    if m.toc_entries != PLANNED_TOC:
        raise ValueError(f"Ketidaksesuaian Daftar Isi:\nAktual: {m.toc_entries}\nRencana: {PLANNED_TOC}")

    return m


def main() -> None:
    builder = build_guidebook()
    builder.save(OUTPUT_DOCX)
    print(f"Berhasil membuat dokumen: {OUTPUT_DOCX}")
    print(
        f"Ringkasan gambar: total {builder.figure_count} "
        f"(Landscape: {builder.landscape_figures}, Portrait: {builder.portrait_figures}; "
        f"PNG asli: {builder.real_images_used}, Penanda proporsional: {builder.placeholders_used})"
    )


if __name__ == "__main__":
    main()

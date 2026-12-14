#!/usr/bin/env python3
"""Build a zoomable comparison PDF from rendered Pencil and real browser evidence.

Requires ReportLab, Pillow, and a TrueType font covering Vietnamese.
Exports no application data: input must be screenshots of an isolated demo/fixture.
"""
import argparse
import hashlib
import json
import re
from collections import Counter
from html import escape
from io import BytesIO
from pathlib import Path

from PIL import Image
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[2]
DESIGN = ROOT / "design" / "flash-go.pen"
W, H = 1560, 850
PAD, GAP = 48, 24
PANEL = (W - 2 * PAD - GAP) / 2
IMAGE_HEIGHT = PANEL * 2 / 3
INK, MUTED = HexColor("#182F29"), HexColor("#50685E")
LINE, PAPER = HexColor("#C2D3C5"), HexColor("#FFFEF8")
CATEGORIES = {
    "live": ("LUỒNG APP CỤC BỘ", "#DCEBD7"),
    "fixture": ("CÓ DỮ LIỆU GIẢ LẬP", "#E8E6F5"),
    "missing": ("CHƯA CÓ ĐÚNG TRẠNG THÁI", "#FBE7D1"),
}
WIDTH, HEIGHT = 1440, 960
CJK = re.compile(r"[\u3000-\u30ff\u31f0-\u31ff\u3400-\u9fff\uff66-\uff9f]+")


def normalize_text(value):
    if isinstance(value, list):
        return "; ".join(normalize_text(item).rstrip(".;") for item in value if item)
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(value or "")).strip()


def named_frame_list():
    raw = json.loads(DESIGN.read_text(encoding="utf-8"))
    frames = [(group["name"], child["id"], child["name"].removeprefix("Field Notes — "))
              for group in raw["children"] for child in group["children"]
              if child["type"] == "frame" and child["id"] != "rW7F2"]
    if len(frames) != 82 or len({frame[1] for frame in frames}) != 82:
        raise ValueError("Expected exactly the 82 tracked Flash Go screens.")
    return frames


def load_rows(suites):
    rows = {}
    for directory in suites:
        raw = json.loads((directory / "rows.json").read_text(encoding="utf-8"))
        for row in raw if isinstance(raw, list) else raw["rows"]:
            key = row.get("id", row.get("frameId"))
            if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9]+", key) or key in rows:
                raise ValueError(f"Invalid or duplicate screen ID: {key}")
            label = normalize_text(row.get("status", row.get("kind"))).lower()
            label = {"demo": "live", "local": "live", "mock": "fixture"}.get(label, label)
            if label not in CATEGORIES:
                raise ValueError(f"Unknown evidence category for {key}: {label}")
            description = normalize_text(row.get("assertions", row.get("assertion")))
            difference = normalize_text(row.get("differences", row.get("discrepancies", row.get("gap"))))
            if not description or (label == "missing" and not difference):
                raise ValueError(f"Missing visible assertion or explanation for {key}")
            screenshot = Path(row.get("screenshot") or key + ".png")
            match = next((f for f in (directory / screenshot, directory / screenshot.name,
                                      directory / "screenshots" / screenshot.name)
                          if f.is_file() and f.resolve().is_relative_to(directory.resolve())), None)
            if match is None:
                raise ValueError(f"No local browser screenshot for {key}")
            rows[key] = (label, description, difference, match)
    return rows


def require_png(path):
    with Image.open(path) as image:
        if image.format != "PNG" or image.size != (WIDTH, HEIGHT):
            raise ValueError(f"Expected exactly {WIDTH}×{HEIGHT} PNG: {path.name}")
        image.verify()


def report_image(path, quality):
    if quality == 0:
        return ImageReader(str(path))
    # Keep full pixel dimensions and 4:4:4 chroma so text stays legible when
    # zoomed. Raw PNGs, not these compressed copies, are used for comparison.
    target = BytesIO()
    with Image.open(path) as image:
        image.convert("RGB").save(target, format="JPEG", quality=quality, subsampling=0, optimize=True)
    target.seek(0)
    return ImageReader(target)


def print_block(pdf, text, x, top, width, max_height, initial=16):
    cjk_face = "Flash Japanese" if "Flash Japanese" in pdfmetrics.getRegisteredFontNames() else "HeiseiKakuGo-W5"
    markup = CJK.sub(lambda match: f'<font face="{cjk_face}">{match[0]}</font>', escape(text))
    for size in range(initial, 10, -1):
        style = ParagraphStyle("caption", fontName="Flash Text", textColor=INK,
                               fontSize=size, leading=size * 1.36, splitLongWords=True,
                               spaceBefore=0, spaceAfter=0)
        paragraph = Paragraph(markup, style)
        _, height = paragraph.wrap(width, max_height)
        if height <= max_height:
            paragraph.drawOn(pdf, x, top-height)
            return
    raise ValueError(f"Text block too long. Shorten the captions before generating: {text[:48]}")


def label(pdf, text, x, y, size=14, color=INK, bold=False):
    pdf.setFillColor(color)
    pdf.setFont("Flash Bold" if bold else "Flash Text", size)
    pdf.drawString(x, y, text)


def footer(pdf, n, total, commit, source):
    pdf.setStrokeColor(LINE)
    pdf.line(PAD, 49, W - PAD, 49)
    label(pdf, f"FLASH GO  /  {commit[:8]}  /  {source}", PAD, 29, 13, MUTED)
    pdf.setFillColor(MUTED)
    pdf.setFont("Flash Bold", 13)
    pdf.drawRightString(W - PAD, 29, f"{n} / {total}")


def write_markdown(args, frames, rows, inventory):
    counts = Counter(row[0] for row in rows.values())
    reference = ("Ảnh xuất trực tiếp từ Pencil." if inventory.get("nativePencil") else
                 "Ảnh tham chiếu dựng độc lập từ file .pen; không phải ảnh xuất trực tiếp từ Pencil.")
    caveat = " Đây là bản đo **trước khi sửa**." if args.baseline else ""
    lines = [
        "# Flash Go · Đối chiếu giao diện theo từng màn",
        "",
        f"Ảnh Chromium 1440×960 từ mã nguồn `{args.commit}`.{caveat} {reference}",
        "",
        f"**82 cặp ảnh:** {counts['live']} bằng luồng app cục bộ, "
        f"{counts['fixture']} dùng fixture, {counts['missing']} chưa có đúng trạng thái.",
        "Có ảnh đối chứng trong PDF. Độ phủ trạng thái không đồng nghĩa khớp từng pixel.",
        "",
        "Thanh báo dữ liệu demo là chủ ý. Không đưa thanh kéo đáp án trở lại theo FR-011.",
        "",
    ]
    previous = None
    vietnamese = {"live": "App cục bộ", "fixture": "Fixture", "missing": "Chưa có đúng trạng thái"}
    for group, id_, title in frames:
        if group != previous:
            lines.extend(["", "## " + group, "", "| Khung | Dữ liệu | Đã kiểm tra | Còn lệch hoặc lưu ý |",
                          "| --- | --- | --- | --- |"])
            previous = group
        kind, assertion, difference, _ = rows[id_]
        values = [f"`{id_}` {title}", vietnamese[kind], assertion, difference or "—"]
        lines.append("| " + " | ".join(value.replace("|", r"\|") for value in values) + " |")
    args.markdown.parent.mkdir(parents=True, exist_ok=True)
    args.markdown.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")


def generate(args):
    frames = named_frame_list()
    rows = load_rows(args.suites)
    expected = {frame[1] for frame in frames}
    if set(rows) != expected:
        raise ValueError(f"Coverage must include all 82 screens. Missing: {expected-set(rows)}; extra: {set(rows)-expected}")
    inventory = json.loads((args.references / "inventory.json").read_text(encoding="utf-8"))
    reference_frames = {entry["id"]: entry for entry in inventory["frames"]}
    if len(inventory["frames"]) != len(expected) or set(reference_frames) != expected:
        raise ValueError("Reference inventory does not match actual Flash Go screen inventory.")
    if inventory["sha256"] != hashlib.sha256(DESIGN.read_bytes()).hexdigest():
        raise ValueError("Reference PNGs are not from the current design file.")
    for _, id_, _ in frames:
        design_png = args.references / (id_ + ".png")
        require_png(design_png)
        if hashlib.sha256(design_png.read_bytes()).hexdigest() != reference_frames[id_]["sha256"]:
            raise ValueError(f"Reference image does not match inventory: {id_}")
        require_png(rows[id_][3])
    source = "PENCIL GỐC" if inventory.get("nativePencil") else "DỰNG LẠI TỪ .PEN"
    if not re.fullmatch(r"[a-f0-9]{7,40}", args.commit):
        raise ValueError("Pass a verified Git commit SHA.")
    pdfmetrics.registerFont(TTFont("Flash Text", str(args.font)))
    pdfmetrics.registerFont(TTFont("Flash Bold", str(args.bold)))
    if args.japanese_font:
        pdfmetrics.registerFont(TTFont("Flash Japanese", str(args.japanese_font)))
    else:
        pdfmetrics.registerFont(UnicodeCIDFont("HeiseiKakuGo-W5"))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    output = args.output.with_suffix(".part.pdf")
    pdf = Canvas(str(output), pagesize=(W, H), pageCompression=1, invariant=1)
    pdf.setTitle("Flash Go - Đối chiếu 82 màn hình")
    pdf.setAuthor("Flash Go QA")
    pdf.bookmarkPage("index")
    pdf.addOutlineEntry("Danh mục", "index")
    pdf.setFillColor(PAPER)
    pdf.rect(0, 0, W, H, fill=1, stroke=0)
    label(pdf, "FLASH GO  /  DESIGN REVIEW", PAD, H - 73, 17, MUTED, True)
    label(pdf, "Đối chiếu 82 màn hình", PAD, H - 152, 55, INK, True)
    status = Counter(row[0] for row in rows.values())
    label(pdf, f"{status['live']} luồng cục bộ    ·    {status['fixture']} dùng fixture    ·    {status['missing']} còn thiếu",
          PAD, H - 201, 22, INK, True)
    baseline_note = ("BẢN SO SÁNH TRƯỚC KHI CHỈNH. " if args.baseline else "")
    provenance = (
        "Ảnh gốc xuất từ Pencil." if inventory.get("nativePencil") else
        "Ảnh thiết kế được dựng lại từ file .pen và asset gốc. Không phải ảnh xuất trực tiếp từ Pencil; "
        "font, shader hoặc hiệu ứng có thể khác nhẹ."
    )
    print_block(pdf, baseline_note + "Mỗi trang gồm hai ảnh cùng viewport 1440×960. "
                f"Bên trái: {provenance} Bên phải: ảnh chụp Flash Go đang chạy trên Chromium "
                "với dữ liệu riêng dùng để kiểm tra. Một số trạng thái cần giả lập OTP, AI hoặc media. "
                "Việc mở được một màn không đồng nghĩa với khớp từng pixel.",
                PAD, H - 232, 1415, 128, 23)
    label(pdf, "DANH MỤC  /  BẤM TÊN NHÓM ĐỂ MỞ", PAD, 445, 17, MUTED, True)
    starts = dict()
    for i, (group, id_, _) in enumerate(frames, start=2):
        if group not in starts:
            starts[group] = (i, id_)
    for idx, (group, (page, id_)) in enumerate(starts.items()):
        column, row = divmod(idx, 6)
        x, y = PAD + column * (PANEL + GAP), 396 - row * 48
        pdf.setFillColor(HexColor("#EDF3EA"))
        pdf.roundRect(x, y-12, PANEL, 42, radius=6, fill=1, stroke=0)
        label(pdf, group, x + 12, y + 4, 18, INK)
        pdf.setFillColor(MUTED)
        pdf.setFont("Flash Bold", 16)
        pdf.drawRightString(x + PANEL - 12, y + 4, str(page))
        pdf.linkRect("", id_, Rect=(x, y-12, x+PANEL, y+30), relative=0, thickness=0)
    footer(pdf, 1, 83, args.commit, source)
    pdf.showPage()
    for page, (group, id_, title) in enumerate(frames, start=2):
        kind, checked, differences, actual = rows[id_]
        pdf.bookmarkPage(id_)
        if starts[group][0] == page:
            pdf.addOutlineEntry(group, id_, level=0)
        pdf.addOutlineEntry(f"{id_} · {title}", id_, level=1)
        pdf.setFillColor(PAPER)
        pdf.rect(0, 0, W, H, fill=1, stroke=0)
        label(pdf, f"{group}  /  {id_}", PAD, H - 41, 17, MUTED, True)
        label(pdf, title, PAD, H - 88, 38, INK, True)
        badge, hue = CATEGORIES[kind]
        pdf.setFont("Flash Bold", 14)
        badge_width = pdf.stringWidth(badge, "Flash Bold", 14) + 24
        pdf.setFillColor(HexColor(hue))
        pdf.roundRect(W - PAD - badge_width, H - 95, badge_width, 27, radius=5, fill=1, stroke=0)
        label(pdf, badge, W - PAD - badge_width + 12, H - 87, 14, INK, True)
        top = H - 154
        for x, caption, path in (
            (PAD, f"THIẾT KẾ  /  {source}", args.references / (id_ + ".png")),
            (PAD + PANEL + GAP, "WEB CHẠY THẬT  /  CHROMIUM 1440×960", actual),
        ):
            label(pdf, caption, x, top + 14, 15, MUTED, True)
            pdf.drawImage(report_image(path, args.quality), x, top-IMAGE_HEIGHT, width=PANEL,
                          height=IMAGE_HEIGHT, preserveAspectRatio=True, mask="auto")
            pdf.setStrokeColor(LINE)
            pdf.rect(x, top-IMAGE_HEIGHT, PANEL, IMAGE_HEIGHT, stroke=1, fill=0)
        note_y = top - IMAGE_HEIGHT - 35
        label(pdf, "ĐÃ KIỂM TRA", PAD, note_y, 14, MUTED, True)
        label(pdf, "CÒN LỆCH / LƯU Ý", PAD + PANEL + GAP, note_y, 14, MUTED, True)
        print_block(pdf, checked, PAD, note_y - 15, PANEL, note_y - 73, 18)
        print_block(pdf, differences or "Không ghi nhận chênh lệch đáng kể trong các điểm đã đo.",
                    PAD + PANEL + GAP, note_y - 15, PANEL, note_y - 73, 18)
        footer(pdf, page, 83, args.commit, source)
        pdf.showPage()
    pdf.save()
    output.replace(args.output)
    if args.markdown:
        write_markdown(args, frames, rows, inventory)
    print(f"Saved {args.output.name}: 82 valid image pairs and one contents page.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--references", required=True, type=Path)
    parser.add_argument("--suite", dest="suites", action="append", required=True, type=Path)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--markdown", type=Path, help="Write the per-frame evidence ledger.")
    parser.add_argument("--baseline", action="store_true", help="Label a pre-fix report.")
    parser.add_argument("--quality", default=88, type=int, choices=(0, *range(80, 101)),
                        metavar="0|80..100", help="JPEG quality at full size; 0 keeps PNG lossless.")
    parser.add_argument("--font", type=Path, default=Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))
    parser.add_argument("--bold", type=Path, default=Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"))
    parser.add_argument("--japanese-font", type=Path, help="Embed a static Japanese TrueType font in captions.")
    generate(parser.parse_args())

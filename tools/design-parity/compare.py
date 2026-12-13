#!/usr/bin/env python3
"""Pair .pen reconstruction and browser captures; measure, never certify parity."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from html import escape
from io import BytesIO
import json
import os
from pathlib import Path
import re
from statistics import median
from urllib.parse import quote

import numpy as np
from PIL import Image

VIEWPORT = (1440, 960)
THRESHOLD = 24


def pixels(file, expected_hash=None):
    raw = file.read_bytes()
    digest = sha256(raw).hexdigest()
    if expected_hash and expected_hash != digest:
        raise ValueError(f"{file} does not match the reference manifest")
    with Image.open(BytesIO(raw)) as image:
        if image.format != "PNG" or image.size != VIEWPORT:
            raise ValueError(f"Not a 1440×960 PNG: {file}")
        if image.mode not in ("RGB", "RGBA") or (
            image.mode == "RGBA" and image.getextrema()[3] != (255, 255)
        ):
            raise ValueError(f"Expected opaque RGB screenshot: {file}")
        rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    if np.all(rgb == rgb[0, 0]):
        raise ValueError(f"Blank frame: {file}")
    return rgb, digest


def measure(reference, capture):
    delta = np.abs(reference - capture)
    changed = delta.max(axis=2) > THRESHOLD
    # Fixed 3 × 3 cells help locate a shifted photo, footer or header quickly.
    h, w = changed.shape
    cells = changed.reshape(3, h // 3, 3, w // 3).mean(axis=(1, 3))
    return {
        "maeRGB": round(float(delta.mean()), 4),
        "changedPixels": int(changed.sum()),
        "changedPercent": round(float(changed.mean() * 100), 4),
        "gridChangedPercent": (100 * cells).round(2).tolist(),
    }


def captures(folder, ids):
    files = {}
    for file in sorted(folder.rglob("*.png")):
        if file.stem not in ids:
            continue  # excludes e.g. full-page supplements, never used as viewport frames
        if file.stem in files:
            raise ValueError(f"Ambiguous capture {file.stem}: {files[file.stem]}, {file}")
        files[file.stem] = file
    if missing := sorted(ids - files.keys()):
        raise ValueError(f"Missing browser captures: {missing}")
    return files


def state(file):
    # Capture scripts may write a list beside each group of screenshots.
    rows = file.with_name("rows.json")
    if not rows.exists():
        return "unlabelled"
    rows = json.loads(rows.read_text(encoding="utf-8"))
    matches = [r for r in rows if r["id"] == file.stem]
    if len(matches) != 1:
        raise ValueError(f"Need one state for {file.stem} in {file.parent / 'rows.json'}")
    return str(matches[0].get("status") or matches[0].get("kind") or "unlabelled")


def pair(refs, actual, out):
    manifest = json.loads((refs / "manifest.json").read_text(encoding="utf-8"))
    frames = manifest["frames"]
    ids = {f["id"] for f in frames}
    if len(frames) != 82 or len(ids) != 82 or not all(re.fullmatch(r"[a-zA-Z0-9]+", i) for i in ids):
        raise ValueError("Expected 82 unique design frame IDs")
    if tuple(manifest["viewport"]) != VIEWPORT or manifest["dpr"] != 1:
        raise ValueError("Unexpected reference scale")
    files = captures(actual, ids)
    result = []
    hashes = defaultdict(list)
    for frame in frames:
        key = frame["id"]
        ref = refs / f"{key}.png"
        real = files[key]
        if ref.samefile(real):
            raise ValueError(f"Cannot use a reference as its own capture: {ref}")
        design, _ = pixels(ref, frame["sha256"])
        screen, digest = pixels(real)
        hashes[digest].append(key)
        result.append({
            "id": key,
            "page": frame["page"],
            "title": frame["title"],
            "state": state(real),
            "reference": os.path.relpath(ref, out),
            "actual": os.path.relpath(real, out),
            "actualSHA256": digest,
            "referenceSHA256": frame["sha256"],
            "unsupported": frame["unsupported"],
            "approximations": frame["approximations"],
            **measure(design, screen),
        })
    return {
        "referenceSource": manifest["source"],
        "designSHA256": manifest["sha256"],
        "viewport": VIEWPORT,
        "count": len(result),
        "states": dict(Counter(row["state"] for row in result)),
        "threshold": THRESHOLD,
        "definition": "Changed if any absolute RGB channel difference > threshold. No alignment or masking.",
        "medianChangedPercent": median(row["changedPercent"] for row in result),
        "medianMaeRGB": median(row["maeRGB"] for row in result),
        "duplicateCaptures": [v for v in hashes.values() if len(v) > 1],
        "frames": result,
    }


def gallery(report):
    yield """<!doctype html><html lang="en"><meta charset="UTF-8">
<title>Flash Go · design review</title>
<style>
body{font:16px/1.5 system-ui;margin:1.5vw;color:#182f29;background:#fffef8}
h1,h2,p{margin:.35em 0} section{margin:1.5em 0 3em;break-inside:avoid}
div{display:grid;grid-template-columns:1fr 1fr;gap:1vw}
a{color:inherit}img{width:100%;height:auto;display:block;outline:1px solid #b4c3b6}
</style><h1>Flash Go · desktop review</h1>
<p>Left: independent .pen reconstruction, <b>not a native Pencil export</b>.
Right: browser capture (state label from rows.json, where available).
Click to inspect original sizes. Differences include data, fixtures, scroll,
font rendering and tested flow. Numbers are for triage, not a fidelity score.</p>"""
    for row in report["frames"]:
        name = escape(f'{row["page"]} · {row["title"]}')
        yield f'<section id="{row["id"]}"><h2>{name} ({row["id"]})</h2>'
        yield (
            f'<p>{escape(row["state"])} · {row["changedPercent"]:.2f}% of pixels '
            f'differ by &gt;{THRESHOLD} on ≥1 channel · RGB MAE {row["maeRGB"]:.2f}/255</p>'
        )
        if row["unsupported"]:
            yield f'<p>Reference omissions: {escape(", ".join(row["unsupported"]))}</p>'
        yield "<div>"
        for side, label in (("reference", "Reconstructed design"), ("actual", "Browser")):
            link = quote(Path(row[side]).as_posix())
            yield (
                f'<a href="{link}">{label}<img src="{link}" width="1440" height="960" '
                f'loading="lazy" alt="{label} · {name}"></a>'
            )
        yield "</div></section>"
    yield "</html>"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--references", type=Path, required=True)
    cli.add_argument("--screenshots", type=Path, required=True)
    cli.add_argument("--out", type=Path, required=True)
    args = cli.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    report = pair(args.references, args.screenshots, args.out)
    (args.out / "comparison.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (args.out / "index.html").write_text("\n".join(gallery(report)) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "frames"}, indent=2))


if __name__ == "__main__":
    main()

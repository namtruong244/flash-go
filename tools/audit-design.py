#!/usr/bin/env python3
"""Inventory the Field Notes desktop frames. This does NOT certify UI parity."""

import argparse
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESIGN = ROOT / "design" / "flash-go.pen"
AUDIT = ROOT / "docs" / "ui-review.md"


def descendants(node):
    if node.get("enabled") is False:
        return
    yield node
    for child in node.get("children", ()):
        yield from descendants(child)


def inventory():
    for page in json.loads(DESIGN.read_text(encoding="utf-8"))["children"]:
        for frame in page["children"]:
            if frame["type"] != "frame":
                continue
            if frame["id"] == "rW7F2" and frame["name"] == "Flash Go — Logo":
                continue  # 175 x 56 brand asset, not a user story screen
            yield {
                "id": frame["id"],
                "page": page["name"],
                "title": frame["name"].removeprefix("Field Notes — "),
                "size": [frame["width"], frame["height"]],
                "layers": [
                    (n.get("name"), n.get("x"), n.get("y"), n.get("width"), n.get("height"))
                    for n in frame.get("children", [])
                    if n.get("type") == "frame" and n.get("enabled") is not False
                ],
                "text": [
                    n.get("content")
                    for n in descendants(frame)
                    if n.get("type") == "text"
                ],
            }


def check(frames):
    report = AUDIT.read_text(encoding="utf-8")
    # A single row per frame makes stale IDs and accidental double-counts visible.
    rows = re.findall(r"^\| `([a-zA-Z0-9]+)` \| ([^|]+?) \|", report, re.M)
    expected = Counter((f["id"], f["title"]) for f in frames)
    got = Counter(rows)
    mismatched = [f["id"] for f in frames if f["size"] != [1440, 960]]
    if len(frames) != 82 or len({f["id"] for f in frames}) != 82 or mismatched or got != expected:
        raise SystemExit(
            f"Frames: {len(frames)}. Unexpected size: {mismatched}. "
            f"Missing audit rows: {list((expected - got).elements())}. "
            f"Extra rows: {list((got - expected).elements())}."
        )
    print(f"Mapped {len(frames)} desktop frames from {len({f['page'] for f in frames})} pages; "
          "not a visual or behavioral pass.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="cross-check frame IDs and titles against docs/ui-review.md")
    args = parser.parse_args()
    frames = list(inventory())
    if args.check:
        check(frames)
    else:
        print(json.dumps(frames, ensure_ascii=False, indent=2))

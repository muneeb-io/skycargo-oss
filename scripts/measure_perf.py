#!/usr/bin/env python3
"""Measure initial wire payload of the ACMS production build.
Reads the HTML served by the standalone server, resolves every referenced
_next/static asset, and reports raw + gzip (wire) sizes per file.
"""
import gzip
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path("/home/z/my-project")
STANDALONE = ROOT / ".next/standalone"

html = subprocess.run(
    ["curl", "-s", sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100/"],
    capture_output=True, text=True, check=True,
).stdout

refs = sorted(set(re.findall(r'/_next/static/[^"\']+?\.(?:js|css)', html)))
total_raw = total_gz = 0
print(f"{'raw':>9} {'gzip(wire)':>11}  file")
for ref in refs:
    # .next/standalone/.next/static/...
    f = STANDALONE / ref.lstrip("/") if ref.startswith("/.next") else None
    if f is None or not f.exists():
        f = STANDALONE / ref.lstrip("/").replace("_next/", ".next/") if False else None
    if f is None or not f.exists():
        # standalone keeps assets at .next/standalone/.next/static
        f = STANDALONE / ref.lstrip("/").replace("_next/static", ".next/static")
    if not f.exists():
        cands = list((ROOT / ".next/static").rglob(Path(ref).name))
        if cands:
            f = cands[0]
        else:
            print(f"{'?':>9} {'?':>11}  {ref}  (not found)")
            continue
    data = f.read_bytes()
    gz = len(gzip.compress(data, 9))
    total_raw += len(data)
    total_gz += gz
    print(f"{len(data)/1024:8.1f}K {gz/1024:10.1f}K  {Path(ref).name}")

# fonts referenced in the CSS (woff2)
css_files = [f for f in refs if f.endswith(".css")]
font_total = 0
for cf in css_files:
    f = STANDALONE / cf.lstrip("/").replace("_next/static", ".next/static")
    if not f.exists():
        cands = list((ROOT / ".next/static").rglob(Path(cf).name))
        f = cands[0] if cands else None
    if f:
        txt = f.read_text(errors="ignore")
        fonts = set(re.findall(r"/_next/static/media/[^\"')\s]+\.woff2", txt))
        for m in fonts:
            p = ROOT / ".next" / m.lstrip("/_next/").replace("static/media", "static/media")
            if not p.exists():
                cands = list((ROOT / ".next").rglob(Path(m).name))
                p = cands[0] if cands else None
            if p and p.exists():
                font_total += p.stat().st_size
                print(f"{p.stat().st_size/1024:8.1f}K {'(font)':>11}  {Path(m).name}")

print("-" * 50)
print(f"INITIAL JS+CSS: {total_raw/1024:.0f} KB raw -> {total_gz/1024:.0f} KB gzip on wire")
if font_total:
    print(f"FONTS         : {font_total/1024:.0f} KB (after JS, non-blocking)")
print(f"HTML          : {len(html.encode())/1024:.1f} KB")

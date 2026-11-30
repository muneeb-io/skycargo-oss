#!/usr/bin/env python3
"""Extract ICHM parts 1-7 + TOC text into a structured corpus for alignment.

Outputs:
  download/ichm_extract/ichm_part_N.txt        raw text per part
  download/ichm_extract/ichm_corpus.md         merged corpus with part markers + stats
  download/ichm_extract/ichm_structure.json    per-part page/chapter mapping summary
"""
import json
import os
import re
import subprocess

UPLOAD = "/home/z/my-project/upload"
OUT = "/home/z/my-project/download/ichm_extract"
os.makedirs(OUT, exist_ok=True)

PARTS = [f"ichm-{i}.pdf" for i in range(1, 8)]
TOC = "scribd.pdfdownloaders.com_ichm-toc-1.pdf"

structure = {}
merged = []

for idx, name in enumerate(PARTS, start=1):
    src = os.path.join(UPLOAD, name)
    txt = subprocess.run(["pdftotext", src, "-"], capture_output=True, text=True).stdout
    pages = txt.count("\f") + 1
    # Clean common OCR artifacts lightly: collapse 3+ blank lines
    cleaned = re.sub(r"\n{3,}", "\n\n", txt).strip()
    with open(os.path.join(OUT, f"ichm_part_{idx}.txt"), "w") as f:
        f.write(cleaned)
    # Detect section headings of style "N.N Title" and chapter markers
    headings = re.findall(r"^\s*(\d+(?:\.\d+)*)\s+([A-Z][A-Za-z ,'&/\-()]{3,80})\s*$", cleaned, re.M)
    structure[f"part_{idx}"] = {
        "file": name,
        "pages": pages,
        "chars": len(cleaned),
        "headings_found": len(headings),
        "first_headings": [f"{n} {t.strip()}" for n, t in headings[:15]],
    }
    merged.append(f"\n\n===== ICHM PART {idx} ({name}) =====\n\n{cleaned}")

toc_txt = subprocess.run(["pdftotext", os.path.join(UPLOAD, TOC), "-"], capture_output=True, text=True).stdout
with open(os.path.join(OUT, "ichm_toc.txt"), "w") as f:
    f.write(toc_txt)
structure["toc"] = {"file": TOC, "pages": toc_txt.count("\f") + 1, "chars": len(toc_txt)}

# TOC chapter lines
chapters = re.findall(r"Chapter\s+(\d+)[—–-]\s*([A-Za-z][A-Za-z ,'&/\-()]{3,80})", toc_txt)
structure["toc"]["chapters"] = [f"Ch{num}: {title.strip()}" for num, title in chapters]

with open(os.path.join(OUT, "ichm_corpus.md"), "w") as f:
    f.write(f"# ICHM Edition 8 (Effective 1 Jan - 31 Dec 2024) — merged corpus (parts 1-7 of 13)\n")
    f.write("# NOTE: parts 8-13 not yet uploaded by user; corpus is INCOMPLETE pending re-upload.\n")
    f.write("".join(merged))

with open(os.path.join(OUT, "ichm_structure.json"), "w") as f:
    json.dump(structure, f, indent=2)

# Summary print
for k, v in structure.items():
    if k == "toc":
        print(f"{k}: pages={v['pages']} chars={v['chars']} chapters={len(v.get('chapters', []))}")
        for c in v.get("chapters", []):
            print("   ", c)
    else:
        print(f"{k}: {v['file']} pages={v['pages']} chars={v['chars']} headings={v['headings_found']}")
print("DONE ->", OUT)

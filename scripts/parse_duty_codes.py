#!/usr/bin/env python3
# ============================================================
# Parse "All user duty code user rights.xlsx" (Champ Cargospot
# catalog) into prisma/data/duty-codes.partN.json shards for the ACMS seeder.
#
# Columns: Code | Name | Parent Son | For User | Remarks
# Classification follows the Admin Guide prefix semantics:
#   .x  GROUP   |  _x SCREEN  |  *x CLIENT  |  trailing_ superOnly
# Output: {"codes": [{code,name,kind,clientTag,superOnly,remarks,source}], "groups": [...]}
# ============================================================
import json
import re
import sys
from pathlib import Path

try:
    from openpyxl import load_workbook
except ImportError:
    sys.exit("openpyxl missing: pip install openpyxl")

SRC = Path("./upload/All user duty code user rights.xlsx")
OUT_DIR = Path("./prisma/data")
TARGET = 60_000  # bytes per shard — keeps each file contents-API friendly

CODE_RE = re.compile(r"^[A-Za-z0-9_.*-]{1,40}$")

def classify(code: str):
    kind, super_only, tag = "STANDALONE", False, None
    if code.startswith("."):
        kind = "GROUP"
    elif code.startswith("*"):
        kind = "CLIENT"
        tag = code[1:].split("_")[0] or "*"
        super_only = code.endswith("_")
    elif code.startswith("_"):
        kind = "SCREEN"
    elif code.endswith("_"):
        kind, super_only = "STANDALONE", True
    return kind, super_only, tag

def clean(v):
    if v is None:
        return None
    s = str(v).replace("\n", " ").strip()
    return s[:4000] if s else None

def main():
    wb = load_workbook(SRC, read_only=True, data_only=True)
    codes, seen = [], set()
    for ws in wb.worksheets:
        rows = ws.iter_rows(values_only=True)
        header_skipped = False
        for row in rows:
            cells = [c for c in row if c is not None and str(c).strip()]
            if not cells:
                continue
            if not header_skipped:
                # first non-empty row is the header (Code | Name | ...)
                header_skipped = True
                continue
            code = clean(cells[0])
            if not code or not CODE_RE.match(code):
                continue
            name = clean(cells[1]) if len(cells) > 1 else code
            remarks = clean(cells[4]) if len(cells) > 4 else None
            kind, super_only, tag = classify(code)
            if code in seen:
                continue
            seen.add(code)
            codes.append({
                "code": code,
                "name": name or code,
                "kind": kind,
                "clientTag": tag,
                "superOnly": super_only,
                "remarks": remarks,
                "source": "IMPORT",
            })
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shards, cur, size = [], [], 0
    for entry in codes:
        entry_len = len(json.dumps(entry, ensure_ascii=False, indent=1)) + 2
        if cur and size + entry_len > TARGET:
            shards.append(cur)
            cur, size = [], 0
        cur.append(entry)
        size += entry_len
    if cur:
        shards.append(cur)
    parts = []
    for i, shard in enumerate(shards, 1):
        part = OUT_DIR / f"duty-codes.part{i}.json"
        part.write_text(json.dumps({"codes": shard}, ensure_ascii=False, indent=1) + "\n")
        parts.append(part)
    kinds = {}
    for c in codes:
        kinds[c["kind"]] = kinds.get(c["kind"], 0) + 1
    print(f"imported {len(codes)} duty codes -> {', '.join(p.name for p in parts)}")
    print("by kind:", kinds)
    print("superOnly:", sum(1 for c in codes if c["superOnly"]))

if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Split prisma/data/duty-codes.json into 3 byte-balanced shards.

The duty-code catalog (844 entries) originally shipped as a single ~173 KB
JSON file, which is too large for the contents-API publish path. Each shard
stays well under 64 KB so it can be committed through the API, and seed.ts
reads the shards in order and concatenates `codes`.

Run from the repo root:  python3 scripts/split_duty_codes.py
"""
import json
from pathlib import Path

SRC = Path("prisma/data/duty-codes.json")
OUT_DIR = Path("prisma/data")
TARGET = 60_000  # approximate bytes per shard

data = json.loads(SRC.read_text())
codes = data["codes"]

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

for i, shard in enumerate(shards, 1):
    out = OUT_DIR / f"duty-codes.part{i}.json"
    out.write_text(json.dumps({"codes": shard}, ensure_ascii=False, indent=1) + "\n")
    print(f"{out} — {len(shard)} codes, {out.stat().st_size} bytes")

merged = []
for i in range(1, len(shards) + 1):
    merged.extend(json.loads((OUT_DIR / f"duty-codes.part{i}.json").read_text())["codes"])
assert merged == codes, "MISMATCH: merged shards differ from source"
print(f"OK: {len(merged)} codes roundtrip-identical to source ({len(shards)} shards)")

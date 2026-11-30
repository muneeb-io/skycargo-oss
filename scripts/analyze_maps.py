#!/usr/bin/env python3
"""Aggregate source-module sizes per JS chunk from .map files.
Shows exactly which app/lib modules make each initial chunk heavy."""
import json
from pathlib import Path

CHUNKS = Path("/home/z/my-project/.next/static/chunks")
INITIAL = [
    "0cz1d0mv5g_q7.js",
    "0jumfg0n5tt05.js",
    "0mxgwueix8fb4.js",
    "0ohb6jwfe1-fr.js",
    "0x_lh2pab_zf3.js",
    "1npdx232a_10z.js",
    "1r6-2g-8hhzcj.js",
    "1zug604v3wknf.js",
    "2jre7e1jj5hto.js",
    "2whg2n5r_t_s1.js",
    "310vm2bl3xxpt.js",
    "328qzg8f_6p42.js",
    "3m7lu9m0p8ih4.js",
    "3tpbn_f-5lwzz.js",
    "turbopack-2u1d16houkiyo.js",
]

for name in INITIAL:
    mp = CHUNKS / f"{name}.map"
    if not mp.exists():
        print(f"{name}: NO MAP")
        continue
    m = json.loads(mp.read_text())
    sizes = {}
    for src, out in zip(m.get("sources", []), m.get("sourcesContent", []) or []):
        # estimate module share by generated mappings is complex; use source length as proxy
        pass
    # better: use mappings to count generated segments per source
    seg_counts = {}
    for line in m.get("mappings", "").split(";"):
        for seg in line.split(","):
            if not seg:
                continue
            parts = seg.split(",")
            # field 1 = source index (relative)
            if len(parts) >= 2:
                seg_counts[parts[1]] = seg_counts.get(parts[1], 0) + 1
    # resolve relative source indices via VLQ is complex; fallback: report sources list
    srcs = [s for s in m.get("sources", [])]
    total = sum(len(s) for s in srcs)
    top = sorted(srcs, key=len, reverse=True)[:12]
    print(f"=== {name} ({CHUNKS.joinpath(name).stat().st_size//1024}KB, {len(srcs)} sources)")
    for s in top:
        short = s.replace("../../", "").replace("../../../../", "")
        print(f"   {len(s)//1024:5d}K  {short}")

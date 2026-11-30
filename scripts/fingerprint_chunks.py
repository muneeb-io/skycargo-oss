#!/usr/bin/env python3
"""Fingerprint minified chunks: which libraries they contain."""
import re
from pathlib import Path

CHUNKS = Path("/home/z/my-project/.next/static/chunks")
SIGS = [
    "lucide-react", "react-dom", "recharts", "radix-ui", "socket.io",
    "d3-shape", "d3-scale", "zustand", "date-fns", "sonner", "cmdk",
    "vaul", "embla", "react-hook-form", "react-table", "react-query",
    "scheduler", "jsx-runtime", "TanStack", "use-sync-external-store",
    "getUserSubscriptions", "theme", "next-themes", "zod", "uuid",
    "Intl.DateTimeFormat", "setCookie", "NavigationContext",
]

files = [
    "0cz1d0mv5g_q7.js", "0ohb6jwfe1-fr.js", "1zug604v3wknf.js",
    "1r6-2g-8hhzcj.js", "3tpbn_f-5lwzz.js", "3m7lu9m0p8ih4.js",
    "0jumfg0n5tt05.js", "2jre7e1jj5hto.js", "2whg2n5r_t_s1.js",
    "0mxgwueix8fb4.js", "1npdx232a_10z.js", "0x_lh2pab_zf3.js",
    "310vm2bl3xxpt.js", "328qzg8f_6p42.js", "turbopack-2u1d16houkiyo.js",
]
for name in files:
    p = CHUNKS / name
    if not p.exists():
        continue
    data = p.read_text(errors="ignore")
    hits = [s for s in SIGS if s in data]
    print(f"{p.stat().st_size/1024:7.1f}K  {name:28s} -> {', '.join(hits[:8]) or '(no sigs)'}")

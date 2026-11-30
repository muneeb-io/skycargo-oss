#!/usr/bin/env python3
"""Extract SSIM 2011 Appendix A aircraft type encoding list -> JSON.
Pattern in layout text:  <manufacturer/model> <TYPE> <GROUP> <CATEGORY> <ICAO>
Group code may be blank (rare), ICAO may be '*' or 'ZZZZ'.
Appendix A spans lines ~19935..21600 of /tmp/extract/ssim2011.txt (printed pages 387-419).
"""
import re, json

SRC = '/tmp/extract/ssim2011.txt'
OUT = '/tmp/extract/appendix_a.json'

start = 19935
end = 21600
lines = open(SRC, encoding='utf-8', errors='replace').read().splitlines()[start-1:end]

# group codes are 2-3 alnum; type codes 1-4 alnum; category like 2J/H/4T/P/S/T
pat = re.compile(
    r'^\s{2,}(.+?)\s{2,}([0-9A-Z]{1,4})\s+(?:([0-9A-Z]{1,4})\s+)?([1-4][JPT]|H|S|T|P)\s+([A-Z0-9*]{3,4}|ZZZZ)\s*$'
)

entries = []
skip_words = ('ISSUE DATE', 'APPENDIX A', 'Encoding List', 'Decoding', 'Aircraft Aircraft', 'Manufacturer')
for ln in lines:
    if any(w in ln for w in skip_words):
        continue
    m = pat.match(ln)
    if m:
        name, typ, grp, cat, icao = m.groups()
        entries.append({
            'name': name.strip(),
            'type': typ,
            'group': (grp or typ),
            'category': cat,
            'icao': icao,
        })

# de-dup by type code keeping first
seen = set()
uniq = []
for e in entries:
    if e['type'] in seen:
        continue
    seen.add(e['type'])
    uniq.append(e)

json.dump(uniq, open(OUT, 'w'), indent=1)
print(f"parsed {len(uniq)} unique type codes out of {len(entries)} rows")
# sanity: show the cargo-critical families
for fam in ('77', '74', '76', 'A33', 'A35', 'A38', 'B78', '32', '332', '77W', '77L', '77F'):
    hits = [e for e in uniq if e['type'].startswith(fam) or e['type'] == fam]
    if hits:
        print(f"--- {fam}: {len(hits)} codes ->", ', '.join(h['type'] for h in hits[:14]))

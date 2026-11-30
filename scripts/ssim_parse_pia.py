"""
PIA SSIM 'LOCAL FOR CARGO' file — full structure analysis + parser.
Derives field boundaries empirically, validates, emits JSON + CSV + console report.
"""
import re
import json
import csv
from collections import Counter, defaultdict
from datetime import date, timedelta

PATH = "/home/z/my-project/upload/SSIM PIA WINTER SCHEDULE 2026 LOCAL FOR CARGO Eff 06NOV26 till 27mar27 02NOV26.txt"
OUT_JSON = "/home/z/my-project/download/ssim_pia_w26_parsed.json"
OUT_CSV = "/home/z/my-project/download/ssim_pia_w26_legs.csv"

MONTHS = {m: i + 1 for i, m in enumerate(
    ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"])}

STATION_NAMES = {
    "MUX": "Multan", "DMM": "Dammam", "KHI": "Karachi", "SUL": "Sui",
    "IPO": "Sibi/Ipo", "LHE": "Lahore", "GYD": "Baku", "ISB": "Islamabad",
    "ELQ": "Al-Qassim (Gassim)", "SHJ": "Sharjah", "MCT": "Muscat",
    "DXB": "Dubai", "SKT": "Sialkot", "PEW": "Peshawar", "UET": "Quetta",
    "FSD": "Faisalabad", "MHD": "Mashhad", "AUH": "Abu Dhabi", "DOH": "Doha",
    "KWI": "Kuwait", "JED": "Jeddah", "MED": "Madinah", "RUH": "Riyadh",
    "TLV": "Tel Aviv", "DHA": "Dhaka", "IST": "Istanbul", "BHX": "Birmingham?",
}


def ddmmmyy(s):
    """DDMMMYY -> date. Returns None if invalid."""
    m = re.match(r"^(\d{2})([A-Z]{3})(\d{2})$", s)
    if not m:
        return None
    d, mon, yr = int(m.group(1)), m.group(2), int(m.group(3))
    if mon not in MONTHS:
        return None
    try:
        return date(2000 + yr, MONTHS[mon], d)
    except ValueError:
        return None


def hhmm(s):
    if not re.match(r"^\d{4}$", s):
        return None
    h, mi = int(s[:2]), int(s[2:])
    if h > 47 or mi > 59:
        return None
    return h * 60 + mi


def dur_str(mins):
    return f"{mins // 60}h{mins % 60:02d}"


def main():
    text = open(PATH, "rb").read().decode("utf-8", errors="replace")
    lines = [l.rstrip("\r") for l in text.split("\n")]
    while lines and lines[-1].strip(" ") == "":
        lines.pop()

    # ---------- 1. record census ----------
    types = Counter(l[0] for l in lines)
    zero_fill = [i for i, l in enumerate(lines) if l and set(l.strip(" ")) <= {"0"}]
    print("=" * 78)
    print("RECORD CENSUS")
    print("=" * 78)
    print("lines:", len(lines), "| length histogram:", dict(Counter(len(l) for l in lines)))
    print("record types:", dict(types))
    print("all-zero filler lines at:", zero_fill)
    for t in "125":
        for i, l in enumerate(lines):
            if l[0] == t:
                print(f"\n-- type {t} @ L{i} (full 200 cols, right end shown) --")
                print(repr(l[:100]))
                print("   tail:", repr(l[100:]))
                break

    # ---------- 2. parse header records ----------
    hdr1 = next(l for l in lines if l[0] == "1")
    hdr2 = next(l for l in lines if l[0] == "2")
    trailer = next(l for l in lines if l[0] == "5")
    # header tokens  (empirical: '2'+'L'(local marker)+'PK'+pad+'W26'+' '+DDMMMYY x3+...)
    h2 = hdr2
    season = h2[10:13].strip()
    p_from = ddmmmyy(h2[14:21])
    p_to = ddmmmyy(h2[21:28])
    file_date = ddmmmyy(h2[28:35])
    print("\nHEADER-2 decode attempt:")
    print("  raw:", repr(h2[:80]))
    print("  [1]=", repr(h2[1]), " [2:5]=", repr(h2[2:5]), " season:", repr(season),
          " period:", p_from, "->", p_to, " fileDate:", file_date)
    # find tokens
    toks = [t for t in re.split(r"\s{2,}", h2.strip()) if t]
    print("  tokens:", toks)

    season_start, season_end = p_from, p_to

    # ---------- 3. parse every type-3 leg ----------
    legs, bad = [], []
    for i, l in enumerate(lines):
        if l[0] != "3":
            continue
        w = []  # warnings
        g = lambda a, b: l[a:b]
        airline = g(2, 5).strip()
        flight = g(5, 9).strip()          # right-justified 4-char
        rotation = g(9, 11)
        leg = g(11, 13)
        svc = g(13, 14)
        d_from = ddmmmyy(g(14, 21))
        d_to = ddmmmyy(g(21, 28))
        days_raw = g(28, 35)
        dep = g(36, 39)
        std = hhmm(g(39, 43))
        t2d = g(43, 47)
        off_d = g(47, 52)
        arr = g(54, 57)
        sta = hhmm(g(57, 61))
        t2a = g(61, 65)
        off_a = g(65, 70)
        ac = g(72, 75)
        mcap = re.search(r"F(\d{3})C(\d{3})Y(\d{3})", l)
        mseq = re.search(r"(\d{6})$", l.rstrip(" "))

        # --- structural validation ---
        # flight block [5:9] right-justified, rotation [9:11], leg [11:13], flag [13]
        if not re.match(r"^[ 0-9A-Z]{4}$", g(5, 9)):
            w.append(f"bad flight number {g(5,9)!r}")
        if not re.match(r"^[A-Z]$", svc):
            w.append(f"bad service flag {svc!r}")
        if d_from is None: w.append(f"bad from-date {g(14,21)!r}")
        if d_to is None: w.append(f"bad to-date {g(21,28)!r}")
        if not re.match(r"^[A-Z]{3}$", dep): w.append(f"bad dep station {dep!r}")
        if not re.match(r"^[A-Z]{3}$", arr): w.append(f"bad arr station {arr!r}")
        if std is None: w.append(f"bad STD {g(39,43)!r}")
        if sta is None: w.append(f"bad STA {g(57,61)!r}")
        for off, tag in ((off_d, "dep"), (off_a, "arr")):
            if not re.match(r"^[+-]\d{4}$", off):
                w.append(f"bad UTC offset({tag}) {off!r}")
        if not re.match(r"^[0-9A-Z]{3}$", ac):
            w.append(f"bad aircraft {ac!r}")
        if not re.match(r"^\d{2}$", rotation): w.append(f"bad rotation {rotation!r}")
        if d_from and d_to and d_from > d_to:
            w.append(f"from>to ({d_from}>{d_to})")
        if d_from and season_start and d_from < season_start:
            w.append(f"from before season start ({d_from} < {season_start})")
        if d_to and season_end and d_to > season_end:
            w.append(f"to after season end ({d_to} > {season_end})")

        # days of operation
        days = [pos + 1 for pos, ch in enumerate(days_raw) if ch != " "]
        if not re.match(r"^[ 1-7]{7}$", days_raw):
            w.append(f"bad days field {days_raw!r}")
        elif d_from and d_to:
            # every marked day must fall inside [from..to]
            marked = set(days)
            occur = set()
            t = d_from
            while t <= d_to:
                occur.add(t.weekday() + 1)  # Monday=1
                t += timedelta(days=1)
            miss = marked - occur
            if miss:
                w.append(f"marked day(s) {sorted(miss)} not present in {d_from}..{d_to}")

        # duration: raw clock diff, then subtract UTC offset change to get elapsed
        duration = None
        elapsed = None
        if std is not None and sta is not None:
            duration = sta - std
            if duration <= 0:
                duration += 1440
            if arr == dep:
                w.append("same-station flight (dep==arr)")
            try:
                od = int(off_d[1:3]) * 60 + int(off_d[3:5])
                oa = int(off_a[1:3]) * 60 + int(off_a[3:5])
                if off_d[0] == "-":
                    od = -od
                if off_a[0] == "-":
                    oa = -oa
                elapsed = duration - (oa - od)
                if elapsed <= 0:
                    w.append(f"non-positive elapsed {dur_str(elapsed)} ({dep}{g(39,43)}->{arr}{g(57,61)})")
                elif elapsed > 14 * 60:
                    w.append(f"elapsed {dur_str(elapsed)} exceeds 14h for {dep}-{arr}")
            except (ValueError, IndexError):
                pass

        legs.append({
            "line": i + 1,
            "airline": airline,
            "flight": flight,
            "rotation": rotation,
            "leg": leg,
            "serviceFlag": svc,
            "periodFrom": d_from.isoformat() if d_from else None,
            "periodTo": d_to.isoformat() if d_to else None,
            "days": days,
            "dep": dep, "std": g(39, 43), "depOffset": off_d,
            "arr": arr, "sta": g(57, 61), "arrOffset": off_a,
            "dupDepTime": t2d, "dupArrTime": t2a,
            "durationMin": duration,
            "elapsedMin": elapsed,
            "aircraft": ac,
            "capacity": {"F": int(mcap.group(1)), "C": int(mcap.group(2)),
                         "Y": int(mcap.group(3))} if mcap else None,
            "seq": int(mseq.group(1)) if mseq else None,
            "warnings": w,
        })
        if any("bad" in x or "unexpected" in x for x in w):
            bad.append((i + 1, w))

    # ---------- 4. stats ----------
    print("\n" + "=" * 78)
    print(f"PARSED {len(legs)} type-3 legs | {len(bad)} structurally bad lines")
    for ln, ws in bad[:15]:
        print(f"  L{ln}: {ws}")
    if len(bad) > 15:
        print(f"  ... +{len(bad)-15} more")

    flights = sorted({f"{x['airline']}{x['flight']}" for x in legs})
    stations = Counter()
    routes = Counter()
    for x in legs:
        stations[x["dep"]] += 1
        stations[x["arr"]] += 1
        routes[(x["dep"], x["arr"])] += 1
    acs = Counter(x["aircraft"] for x in legs)
    svc = Counter((x["serviceFlag"], x["aircraft"][:2]) for x in legs)
    svcflag = Counter(x["serviceFlag"] for x in legs)
    rot = Counter(x["rotation"] for x in legs)
    legids = Counter(x["leg"] for x in legs)
    warns = Counter(wn for x in legs for wn in x["warnings"])

    print("\nUNIQUE FLIGHTS:", len(flights), "->", ", ".join(flights))
    print("\nSTATIONS (count):", ", ".join(f"{s}({n})" for s, n in stations.most_common()))
    print("\nROUTES (records):")
    for (d, a), n in routes.most_common():
        print(f"  {d} ({STATION_NAMES.get(d,'?'):18s}) -> {a} ({STATION_NAMES.get(a,'?'):18s}) : {n}")
    print("\nAIRCRAFT:", dict(acs.most_common()))
    print("SERVICE FLAGS:", dict(svcflag))
    print("FLAG x AIRCRAFT-TYPE:", {f"{k[0]}|{k[1]}": v for k, v in svc.most_common()})
    print("ROTATION values:", dict(sorted(rot.items())))
    print("LEG values:", dict(sorted(legids.items())))
    print("WARNINGS SUMMARY:", dict(warns.most_common()))

    # capacity per aircraft
    capmap = defaultdict(Counter)
    for x in legs:
        if x["capacity"]:
            capmap[x["aircraft"]][f'F{x["capacity"]["F"]:03d}C{x["capacity"]["C"]:03d}Y{x["capacity"]["Y"]:03d}'] += 1
    print("\nCAPACITY CONFIGS PER AIRCRAFT:")
    for a in sorted(capmap):
        print(f"  {a}: {dict(capmap[a])}")

    # date span
    dmin = min(x["periodFrom"] for x in legs if x["periodFrom"])
    dmax = max(x["periodTo"] for x in legs if x["periodTo"])
    print("\nDATE SPAN:", dmin, "->", dmax, "| season:", season_start, "->", season_end)

    # sample rows table
    print("\nSAMPLE DECODE (first 8 + 777 tail):")
    sel = legs[:8] + [x for x in legs if x["aircraft"].startswith("77")][:4]
    for x in sel:
        days_s = "".join(str(d) if d in x["days"] else "." for d in range(1, 8))
        print(f"  PK{x['flight']:>4s} rot{x['rotation']} leg{x['leg']} {x['serviceFlag']} "
              f"{x['periodFrom']}..{x['periodTo']} dow[{days_s}] {x['dep']}{x['std']} -> "
              f"{x['arr']}{x['sta']} {dur_str(x['durationMin']) if x['durationMin'] else '?':>5s} "
              f"{x['aircraft']} cap={x['capacity']} warn={x['warnings']}")

    # ---------- 5. outputs ----------
    out = {
        "file": {"name": PATH.split("/")[-1], "lines": len(lines), "recordTypes": dict(types)},
        "header": {"raw": hdr2, "season": season, "periodFrom": str(p_from),
                   "periodTo": str(p_to), "fileDate": str(file_date),
                   "tokens": toks, "trailerRaw": trailer},
        "layout": {
            "note": "PIA LOCAL variant (0-based slices on 200-char CRLF lines); "
                    "deviates from canonical SSIM7 - see spec doc",
            "airline": "[2:5]", "flightRightJustified": "[5:9]", "rotation": "[9:11]",
            "leg": "[11:13]", "serviceFlag": "[13]", "periodFrom": "[14:21]",
            "periodTo": "[21:28]", "days": "[28:35]", "depStation": "[36:39]",
            "std": "[39:43]", "dupTimeDep": "[43:47]", "depOffset": "[47:52]",
            "arrStation": "[54:57]", "sta": "[57:61]", "dupTimeArr": "[61:65]",
            "arrOffset": "[65:70]", "aircraft": "[72:75]",
            "capacity": "regex FdddCdddYddd", "seq": "last 6 digits",
        },
        "legs": legs,
    }
    with open(OUT_JSON, "w") as f:
        json.dump(out, f, indent=1, default=str)
    with open(OUT_CSV, "w", newline="") as f:
        wcsv = csv.writer(f)
        wcsv.writerow(["line", "flight", "rotation", "leg", "service", "from", "to",
                       "days", "dep", "std", "arr", "sta", "durationMin", "aircraft",
                       "F", "C", "Y", "warnings"])
        for x in legs:
            c = x["capacity"] or {}
            wcsv.writerow([x["line"], x["airline"] + x["flight"], x["rotation"], x["leg"],
                           x["serviceFlag"], x["periodFrom"], x["periodTo"],
                           "".join(str(d) if d in x["days"] else "." for d in range(1, 8)),
                           x["dep"], x["std"], x["arr"], x["sta"], x["durationMin"],
                           x["aircraft"], c.get("F", ""), c.get("C", ""), c.get("Y", ""),
                           "; ".join(x["warnings"])])
    print("\nWROTE:", OUT_JSON, "|", OUT_CSV)


if __name__ == "__main__":
    main()

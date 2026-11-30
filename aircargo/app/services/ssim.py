"""SSIM schedule ingestion service (backend-only).

Profiles:
  * PIA-LOCAL ("LOCAL FOR CARGO") — per-rotation records, empirically reversed
    from the operator's real W26 file (see download/SSIM_PIA_Local_Format_Spec.md);
  * STANDARD SSIM7 — best-effort fallback with the classic field positions.

Requirement compliance: there is NO date-range restriction — any season, any
period length (1 day to multiple years) parses identically. The 14-day cap
that existed in an earlier draft was removed by explicit user instruction
("limitation nai honi chiay").
"""
import re
from datetime import date

MONTHS = {m: i + 1 for i, m in enumerate(
    ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"])}

MAX_BYTES = 10 * 1024 * 1024  # 10 MB upload cap

# PIA-LOCAL type-3 slices (0-based, verified against 2,668 real legs)
PIA = dict(airline=(2, 5), flight=(5, 9), rotation=(9, 11), leg=(11, 13),
           service=(13, 14), period_from=(14, 21), period_to=(21, 28),
           days=(28, 35), dep=(36, 39), std=(39, 43), dep_off=(47, 52),
           arr=(54, 57), sta=(57, 61), arr_off=(65, 70), aircraft=(72, 75))
# STANDARD SSIM7 type-3 slices (classic layout)
SSIM7 = dict(airline=(2, 5), flight=(5, 9), rotation=None, leg=(9, 11),
             service=(13, 14), period_from=(14, 21), period_to=(21, 28),
             days=(28, 35), dep=(33, 36), std=(36, 40), dep_off=None,
             arr=(48, 51), sta=(51, 55), arr_off=None, aircraft=(56, 59))


class SsimError(ValueError):
    pass


def _ddmmmyy(s: str):
    m = re.match(r"^(\d{2})([A-Z]{3})(\d{2})$", (s or "").strip())
    if not m or m.group(2) not in MONTHS:
        return None
    try:
        return date(2000 + int(m.group(3)), MONTHS[m.group(2)], int(m.group(1)))
    except ValueError:
        return None


def _hhmm(s: str):
    if not re.match(r"^\d{4}$", (s or "").strip()):
        return None
    h, mi = int(s[:2]), int(s[2:])
    if h > 47 or mi > 59:
        return None
    return h * 60 + mi


def _slice(line, spec: dict, key: str) -> str:
    rng = spec.get(key)
    if not rng:
        return ""
    a, b = rng
    return line[a:b].strip() if len(line) >= a else ""


def detect_profile(lines) -> str:
    for l in lines:
        if l[:1] == "2":
            return "PIA-LOCAL" if len(l) > 1 and l[1] == "L" else "SSIM7"
    return "SSIM7"


def parse(text: str) -> dict:
    """Parses an SSIM file into structured legs. Raises SsimError only on
    structural nonsense — never on date ranges (no restriction by design)."""
    if len(text.encode("utf-8", "ignore")) > MAX_BYTES:
        raise SsimError("file exceeds 10 MB limit")
    lines = [l.rstrip("\r") for l in text.replace("\r\n", "\n").split("\n")]
    lines = [l for l in lines if l.strip()]
    if not lines:
        raise SsimError("empty file")
    types = {}
    for l in lines:
        t = l[:1]
        if t not in "01235":
            raise SsimError(f"unknown record type {t!r} at start of line")
        types[t] = types.get(t, 0) + 1
    if "3" not in types:
        raise SsimError("no flight-leg (type 3) records found")

    profile = detect_profile(lines)
    spec = PIA if profile == "PIA-LOCAL" else SSIM7
    header = {"season": None, "period_from": None, "period_to": None, "file_date": None}
    for l in lines:
        if l[:1] == "2":
            header["season"] = _slice(l, {"s": (10, 13)}, "s") or l[10:13].strip()
            d1, d2, fd = _ddmmmyy(l[14:21]), _ddmmmyy(l[21:28]), _ddmmmyy(l[28:35])
            header.update(period_from=d1.isoformat() if d1 else None,
                          period_to=d2.isoformat() if d2 else None,
                          file_date=fd.isoformat() if fd else None)
            break

    legs, warnings = [], []
    for idx, l in enumerate(lines):
        if l[:1] != "3":
            continue
        try:
            dep = _slice(l, spec, "dep")
            arr = _slice(l, spec, "arr")
            std = _hhmm(_slice(l, spec, "std"))
            sta = _hhmm(_slice(l, spec, "sta"))
            pf, pt = _ddmmmyy(_slice(l, spec, "period_from")), _ddmmmyy(_slice(l, spec, "period_to"))
            if not dep or not arr:
                raise SsimError("missing station codes")
            leg = {
                "airline": _slice(l, spec, "airline"),
                "flight_no": _slice(l, spec, "flight"),
                "rotation": _slice(l, spec, "rotation") or None,
                "leg": _slice(l, spec, "leg"),
                "service": _slice(l, spec, "service") or "J",
                "period_from": pf.isoformat() if pf else None,
                "period_to": pt.isoformat() if pt else None,
                "days": _slice(l, spec, "days"),
                "origin": dep, "destination": arr,
                "std_minutes": std, "sta_minutes": sta,
                "dep_offset": _slice(l, spec, "dep_off") or None,
                "arr_offset": _slice(l, spec, "arr_off") or None,
                "aircraft_type": _slice(l, spec, "aircraft") or None,
                "availability_block": dep == arr,  # same-station pseudo leg
                "source_line": idx + 1,
            }
            legs.append(leg)
            if pf is None or pt is None:
                warnings.append(f"line {idx + 1}: unparseable period")
        except SsimError as e:
            warnings.append(f"line {idx + 1}: {e}")
    return {"profile": profile, "header": header, "legs": legs,
            "warnings": warnings[:50], "counts": dict(types),
            "restriction": "NONE — any date range accepted (14-day cap removed)"}


def upsert(db, parsed: dict, actor: str) -> dict:
    """Upserts parsed legs into the flights table (SSIM-sourced)."""
    from sqlalchemy.orm import Session

    from app.models import Flight
    from app.services import audit

    created = updated = skipped = 0
    for leg in parsed["legs"]:
        status = "AVAILABILITY" if leg["availability_block"] else "SCHEDULED"
        if not leg.get("period_from") or not leg["flight_no"]:
            skipped += 1
            continue
        q = (db.query(Flight)
             .filter(Flight.flight_no == leg["flight_no"],
                     Flight.origin == leg["origin"],
                     Flight.destination == leg["destination"]))
        if leg["rotation"]:
            q = q.filter(Flight.rotation == leg["rotation"])
        row = q.first()
        if row:
            row.aircraft_type = leg["aircraft_type"] or row.aircraft_type
            row.status = status
            updated += 1
        else:
            day0 = date.fromisoformat(leg["period_from"])
            from datetime import datetime, timedelta, timezone

            std = datetime(day0.year, day0.month, day0.day, tzinfo=timezone.utc) \
                + timedelta(minutes=leg["std_minutes"] or 0)
            sta = datetime(day0.year, day0.month, day0.day, tzinfo=timezone.utc) \
                + timedelta(minutes=leg["sta_minutes"] or leg["std_minutes"] or 0)
            if (leg["sta_minutes"] or 0) < (leg["std_minutes"] or 0):  # next-day arrival
                sta += timedelta(days=1)
            db.add(Flight(flight_no=leg["flight_no"], carrier_code=leg["airline"][:2],
                          origin=leg["origin"], destination=leg["destination"],
                          std=std, sta=sta, aircraft_type=leg["aircraft_type"],
                          rotation=leg["rotation"], source="SSIM", status=status))
            created += 1
    audit.record(db, actor, "SYSTEM", "SSIM.IMPORT", "FLIGHT", parsed["profile"],
                 after={"created": created, "updated": updated, "skipped": skipped})
    db.commit()
    return {"created": created, "updated": updated, "skipped": skipped,
            "profile": parsed["profile"], "availability_blocks":
                sum(1 for l in parsed["legs"] if l["availability_block"])}

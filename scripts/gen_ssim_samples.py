#!/usr/bin/env python3
"""
Generate SSIM sample files for docs/ssim-samples/ (fictional demo carrier).

Two formats:
  1. LOCAL_CARGO ("AIRLINE STANDARD SCHEDULE DATA SET", LOCAL FOR CARGO variant)
     - column layout matches src/lib/cargo/ssim-parser.ts parseLocalCargoSsim()
       exactly, so the file imports through Flights -> SSIM Import:
         type-2 header : season slice(10,13), from (14,21), to (21,28), file (28,35)
         type-3 record : airline(2,5) flight(5,9) rotation(9,11) legNo(11,13)
                         svc(13,14) period(14,21)/(21,28) days(28,35)
                         dep(36,39) std(39,43) offD(47,52) arr(54,57) sta(57,61)
                         offA(65,70) ac(72,75)
  2. Standard SSM (SSIM Appendix A simplified) for parseSsim().

The schedule content is an ILLUSTRATIVE demo (fictional timings on real
geography, fictional carrier SQX); not an official file of any airline.
"""
import datetime as dt

def ssm_date(d: dt.date) -> str:
    return d.strftime("%d%b%y").upper()

W26_FROM = dt.date(2026, 10, 25)   # W26 season start (last Sun Oct)
W26_TO = dt.date(2027, 3, 27)      # W26 season end (last Sun Mar)
FILE_DATE = dt.date(2026, 11, 2)

# (flight, rotation, leg, svc, from, to, days(7), dep, std, arr, sta, ac, offD, offA, note)
LEGS = [
    ("301", "01", "01", "J", "LHE", "JED", "1234567", "0830", "1135", "77W", "+0500", "+0300", "Widebody lift"),
    ("302", "01", "02", "J", "JED", "LHE", "1234567", "1310", "1920", "77W", "+0300", "+0500", "Return rotation"),
    ("311", "02", "01", "J", "KHI", "RUH", "135",     "0915", "1210", "77E", "+0500", "+0300", "777-200ER"),
    ("312", "02", "02", "J", "RUH", "KHI", "135",     "1345", "1935", "77E", "+0300", "+0500", "Return rotation"),
    ("601", "03", "01", "J", "LHE", "DXB", "1234567", "0230", "0520", "A320", "+0500", "+0400", "Belly cargo to Gulf"),
    ("602", "03", "02", "J", "DXB", "LHE", "1234567", "0645", "1115", "A320", "+0400", "+0500", "Return rotation"),
    ("621", "04", "01", "J", "KHI", "DXB", "246",     "0315", "0500", "A320", "+0500", "+0400", ""),
    ("622", "04", "02", "J", "DXB", "KHI", "246",     "0630", "1030", "A320", "+0400", "+0500", ""),
    ("701", "05", "01", "J", "ISB", "DXB", "12345",   "0400", "0640", "A320", "+0500", "+0400", ""),
    ("702", "05", "02", "J", "DXB", "ISB", "12345",   "0800", "1215", "A320", "+0400", "+0500", ""),
    ("720", "06", "01", "F", "LHE", "BKK", "246",     "2200", "0230", "77F", "+0500", "+0700", "Freighter · perishables + textiles"),
    ("721", "06", "02", "F", "BKK", "LHE", "246",     "0400", "0830", "77F", "+0700", "+0500", "Freighter return · electronics"),
    ("731", "07", "01", "F", "KHI", "FRA", "15",      "0330", "0905", "77F", "+0500", "+0100", "Freighter · EU gateway"),
    ("732", "07", "02", "F", "FRA", "KHI", "15",      "1130", "2245", "77F", "+0100", "+0500", "Freighter return"),
    ("401", "08", "01", "J", "LHE", "LHR", "12345",   "0930", "1430", "77W", "+0500", "+0000", "UK corridor"),
    ("402", "08", "02", "J", "LHR", "LHE", "12345",   "1700", "0630", "77W", "+0000", "+0500", "Next-day arrival (STA +1)"),
    ("501", "09", "01", "J", "KHI", "BKK", "246",     "2300", "0455", "A320", "+0500", "+0700", "Far-East feeder"),
    ("502", "09", "02", "J", "BKK", "KHI", "246",     "0630", "0955", "A320", "+0700", "+0500", ""),
    ("801", "10", "01", "J", "LHE", "KHI", "1234567", "0645", "0755", "A320", "+0500", "+0500", "Domestic shuttle"),
    ("802", "10", "02", "J", "KHI", "LHE", "1234567", "0845", "0955", "A320", "+0500", "+0500", "Domestic shuttle"),
    ("805", "11", "01", "J", "ISB", "GIL", "25",      "0900", "1000", "AT7",  "+0500", "+0500", "ATR 72 · northern ops"),
    ("806", "11", "02", "J", "GIL", "ISB", "25",      "1100", "1200", "AT7",  "+0500", "+0500", "ATR 72 return"),
]

def line2() -> str:
    return "2LSQX     " + "W26" + " " + ssm_date(W26_FROM) + ssm_date(W26_TO) + ssm_date(FILE_DATE) + "SSIM"

def line3(leg) -> str:
    (flt, rot, legno, svc, dep, arr, days, std, sta, ac, offd, offa, _note) = leg
    days_field = "".join(ch if ch in days else " " for ch in "1234567")
    s = (
        "3 "                      # (0,2)  record type + filler
        + "SQX".ljust(3)         # (2,5)  airline (fictional designator)
        + flt.ljust(4)           # (5,9)  flight number
        + rot.ljust(2)           # (9,11) rotation
        + legno.ljust(2)         # (11,13) leg number
        + svc                    # (13,14) service type
        + ssm_date(W26_FROM)     # (14,21) period from
        + ssm_date(W26_TO)       # (21,28) period to
        + days_field             # (28,35) days of operation
        + " "                    # (35) filler
        + dep                    # (36,39) departure station
        + std                    # (39,43) STD local
        + "    "                 # (43,47) filler
        + offd                   # (47,52) UTC offset departure
        + "  "                   # (52,54) filler
        + arr                    # (54,57) arrival station
        + sta                    # (57,61) STA local
        + "    "                 # (61,65) filler
        + offa                   # (65,70) UTC offset arrival
        + "  "                   # (70,72) filler
        + ac.ljust(3)            # (72,75) aircraft type
        + "                                        "  # tail padding (>=100 chars)
    )
    return s

def build_local_cargo() -> str:
    out = []
    out.append("1AIRLINE STANDARD SCHEDULE DATA SET")
    out.append(line2())
    for leg in LEGS:
        out.append(line3(leg))
    # aircraft availability / grounding window (dep == arr) · one per type
    out.append(line3(("990", "  ", "  ", "J", "LHE", "LHE", "1234567", "0000", "2359", "A320", "+0500", "+0500", "")))
    out.append("5" + "0007" + "E" + "08")
    return "\n".join(out) + "\n"

def build_ssm() -> str:
    out = [
        "SSM",
        "1SSIM",
    ]
    ssm_legs = [
        ("301", "LHEJED", "77W", "1234567", "0830", "1135", "/WIDEBODY LIFT"),
        ("302", "JEDLHE", "77W", "1234567", "1310", "1920", "/RETURN ROTATION"),
        ("601", "LHEDXB", "A320", "1234567", "0230", "0520", "/BELLY CARGO"),
        ("602", "DXBLHE", "A320", "1234567", "0645", "1115", "/RETURN ROTATION"),
        ("720", "LHEBKK", "77F", "246", "2200", "0230", "/FREIGHTER PRIORITY"),
        ("721", "BKKLHE", "77F", "246", "0400", "0830", "/FREIGHTER RETURN"),
        ("731", "KHIFRA", "77F", "15", "0330", "0905", "/FREIGHTER EU GATEWAY"),
        ("732", "FRAKHI", "77F", "15", "1130", "2245", "/FREIGHTER RETURN"),
    ]
    for flt, route, ac, days, std, sta, remark in ssm_legs:
        out.append(f"2SSM F {ssm_date(W26_FROM)}{ssm_date(W26_TO)} {days} SQX{flt} {route} {ac} Y {std} {sta}")
        if remark:
            out.append(remark)
    out.append("")
    return "\n".join(out) + "\n"

if __name__ == "__main__":
    import pathlib
    here = pathlib.Path(__file__).resolve().parent.parent / "docs" / "ssim-samples"
    here.mkdir(parents=True, exist_ok=True)
    (here / "SSIM-SAMPLE-W26-LOCAL-FOR-CARGO.txt").write_text(build_local_cargo(), encoding="utf-8")
    (here / "SSIM-SAMPLE-W26-SSM.txt").write_text(build_ssm(), encoding="utf-8")
    print("written:", here)
    # sanity: verify against the project parser via bun
    print("local-cargo lines:", len(build_local_cargo().splitlines()), "| ssm lines:", len(build_ssm().splitlines()))

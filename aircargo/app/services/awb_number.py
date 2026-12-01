"""AWB number per IATA Resolution 600a: 3-digit airline prefix + 7-digit serial
+ Mod-7 check digit (e.g. 176-12345675)."""
import re

KNOWN_AIRLINE_PREFIXES = {
    "176": ("EK", "Emirates"),
    "020": ("LH", "Lufthansa"),
    "618": ("SQ", "Singapore Airlines"),
    "125": ("BA", "British Airways"),
    "160": ("CX", "Cathay Pacific"),
    "157": ("QF", "Qantas"),
    "555": ("SQX", "SkyCargo Express (fictional demo)"),
}

_RE = re.compile(r"^(\d{3})-(\d{7})(\d)$")


def check_digit(serial: int) -> int:
    """IATA Mod-7: remainder of the 7-digit serial divided by 7."""
    return int(serial) % 7


def build_awb_no(prefix: str, serial: int) -> str:
    if prefix not in KNOWN_AIRLINE_PREFIXES:
        raise ValueError(f"Unknown IATA airline prefix {prefix!r}")
    serial = int(serial)
    if not 1_000_000 <= serial <= 9_999_999:
        raise ValueError("Serial number must be 7 digits")
    return f"{prefix}-{serial:07d}{check_digit(serial)}"


def parse_awb_no(no: str):
    m = _RE.match(no or "")
    if not m:
        return None
    return {"prefix": m.group(1), "serial": int(m.group(2)), "check_digit": int(m.group(3))}


def is_valid_awb_no(no: str) -> bool:
    p = parse_awb_no(no)
    return bool(p) and p["check_digit"] == check_digit(p["serial"])

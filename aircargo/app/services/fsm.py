"""Shipment state machine: BKD -> FOH? -> RCS -> MAN -> DEP -> ARR -> RCF -> NFD -> DLV.
Every transition emits a Cargo-IMP style FSU message."""
STATUSES = ["BKD", "FOH", "RCS", "MAN", "DEP", "ARR", "RCF", "NFD", "DLV"]

TRANSITIONS = {
    "BKD": {"FOH", "RCS"},
    "FOH": {"RCS"},
    "RCS": {"MAN"},
    "MAN": {"DEP"},
    "DEP": {"ARR"},
    "ARR": {"RCF"},
    "RCF": {"NFD"},
    "NFD": {"DLV"},
    "DLV": set(),
}


class InvalidTransition(Exception):
    pass


def can_transition(cur: str, nxt: str) -> bool:
    return nxt in TRANSITIONS.get(cur, set())


def fsu_message(awb_no: str, status: str, station: str, when) -> str:
    """Cargo-IMP style FSU status line, e.g. 176-12345675RCS DXB 031126."""
    return f"{awb_no}{status} {station} {when:%d%m%y}"

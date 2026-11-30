"""Cargo-IMP messaging engine (IATA Cargo-IMP, Type B transport envelope).

Implements the 8 core message types — FWB, FHL, FFM, FSU, FAD, FBL, FMA, FNA —
with a strict segment framework:
  * every element is length-limited and charset-whitelisted (injection guard:
    segment terminators, envelope braces, separators and control chars can
    never be smuggled into field values);
  * mandatory segments/elements are enforced in a fixed order;
  * versions are gated (Cargo-IMP 1..15 per the ACMS canonical subset — the
    structure is identical across these versions here; exact per-version
    deltas of the licensed IATA manual are a documented swap-in point).

Canonical segment layout (documented in README):
  FWB/12' 1/074-12345675/LHE/EK/C' 2/<shipper>' 3/<consignee>' ... 12/NVD'
  FSU/12' 7/RCS/07412345675/LHE/0411260620/EK611'
"""
import re

SEGMENT_TERM = "'"
# Injection guard: whitelist charset for every field value. Rejects segment
# terminators ('), envelope braces ({ }), separators (/ + :), backslash and
# control characters — a field value can never break the message structure.
VALUE_RE = re.compile(r"^[A-Za-z0-9 .#&()_\-]*$")
AWB_ID_RE = re.compile(r"^\d{3}-?\d{8}$")
STATUS_CODES = ["BKD", "FOH", "RCS", "MAN", "DEP", "ARR", "RCF", "NFD", "DLV",
                "CCD", "CRC", "DDL", "DIS", "DOC", "DPU", "FIW", "FOW", "PRE",
                "RCT", "TFD", "TRM", "AWD", "AWR", "OSI", "OCI", "TGC"]
STATUS_RE = re.compile(r"^[A-Z]{3}$")

SUPPORTED_VERSIONS = (1, 15)  # Cargo-IMP version gate (inclusive range)
MESSAGE_TYPES = ("FWB", "FHL", "FFM", "FSU", "FAD", "FBL", "FMA", "FNA")
TYPE_RE = re.compile(r"^(" + "|".join(MESSAGE_TYPES) + r")/(\d{1,2})'$")


class IMPError(ValueError):
    """Raised for any Cargo-IMP structural or field-level violation."""


# ---------------------------------------------------------------- envelope

def build_envelope(dest: str, origin: str, body: str, sync: str = "",
                   priority: str = "Q", channel: str = "S") -> str:
    """Wraps a message body in the Type B envelope: {FQS<dest><origin> <sync>...}"""
    for addr, what in ((dest, "destination"), (origin, "origin")):
        if not re.match(r"^[A-Z][A-Z0-9]{6,7}$", addr or ""):
            raise IMPError(f"invalid SITA {what} address: {addr!r}")
    if not body.endswith(SEGMENT_TERM):
        body = body.rstrip("\n") + SEGMENT_TERM
    head = f"{{F{priority}{channel}{dest}{origin}"
    if sync:
        head += f" {sync}"
    return f"{head}\n{body}\n}}"


ENVELOPE_RE = re.compile(r"^\{F([A-Z])([A-Z])([A-Z][A-Z0-9]{6,7})([A-Z][A-Z0-9]{6,7})[ \t]?(.*)$",
                         re.DOTALL)


def parse_envelope(text: str) -> dict:
    """Parses a Type B envelope; raises IMPError on any structural deviation."""
    text = text.strip()
    if not text.startswith("{") or not text.endswith("}"):
        raise IMPError("envelope must start with '{' and end with '}'")
    m = ENVELOPE_RE.match(text)
    if not m:
        raise IMPError("malformed Type B header")
    priority, channel, dest, origin, rest = m.groups()
    # first line carries the optional sync info; the body follows
    sync, _, remainder = rest.partition("\n")
    body = remainder if remainder else sync if sync.endswith(SEGMENT_TERM) else rest
    if remainder:
        sync = sync.strip()
    else:  # single-line message without sync
        sync = ""
    if body.endswith("}"):
        body = body[:-1]
    body = body.strip("\n")
    if not body.endswith(SEGMENT_TERM):
        raise IMPError("message body must terminate with '")
    return {"priority": priority, "channel": channel, "destination": dest,
            "origin": origin, "sync": sync.strip(), "body": body}


def message_type_of(body: str) -> tuple:
    """Returns (type, version) from the body header line, e.g. ('FWB', 12)."""
    first = body.split("\n", 1)[0].strip()
    if not first.endswith(SEGMENT_TERM):
        first += SEGMENT_TERM
    m = TYPE_RE.match(first)
    if not m:
        raise IMPError("unknown message type line")
    version = int(m.group(2))
    if not (SUPPORTED_VERSIONS[0] <= version <= SUPPORTED_VERSIONS[1]):
        raise IMPError(f"unsupported Cargo-IMP version {version} (1..15)")
    return m.group(1), version


# ------------------------------------------------------- segment framework

class El:
    """One element inside a segment: (name, max_len, mandatory, pattern).
    `pattern` overrides the global whitelist for composite fields that
    legitimately contain the '/' separator (e.g. T4 250K/P pieces-weight)."""
    __slots__ = ("name", "max_len", "mandatory", "pattern")

    def __init__(self, name: str, max_len: int, mandatory: bool = True, pattern: str = None):
        self.name, self.max_len, self.mandatory = name, max_len, mandatory
        self.pattern = pattern


PW = r"^T\d{1,5} \d{1,8}(\.\d{1,3})?K(/[A-Z])?$"  # composite: T4 250K/P

SEGMENTS = {
    "FWB": [
        ("1", [El("awb_id", 14), El("dest_station", 3), El("carrier", 8), El("charges_code", 1)]),
        ("2", [El("shipper_name", 35), El("shipper_city", 17), El("shipper_country", 2)]),
        ("3", [El("consignee_name", 35), El("consignee_city", 17), El("consignee_country", 2)]),
        ("4", [El("agent_code", 16)], False),
        ("6", [El("origin_station", 3), El("dest_station", 3), El("currency", 3), El("wt_val", 2)]),
        ("7", [El("handling_info", 80)], False),
        ("8", [El("pieces_weight", 30, pattern=PW)]),
        ("9", [El("rating_line", 60)], False),
        ("11", [El("declared_value_carriage", 12)], False),
        ("12", [El("declared_value_customs", 12)], False),
    ],
    "FHL": [
        ("11", [El("awb_id", 14), El("stations", 8)]),
        ("13", [El("house_awb", 16), El("pieces_weight", 30, pattern=PW)]),
    ],
    "FFM": [
        ("1", [El("flight_no", 8), El("date", 7), El("stations", 8), El("aircraft_type", 5)]),
        ("7", [El("awb_id", 14), El("pieces_weight", 30, pattern=PW), El("uld_tag", 16)]),
    ],
    "FSU": [
        ("7", [El("status", 3), El("awb_id", 14), El("station", 3), El("timestamp", 10),
               El("flight_no", 8)]),
    ],
    "FAD": [
        ("1", [El("awb_id", 14)]),
        ("2", [El("instructions", 120)]),
        ("3", [El("originator", 30)], False),
    ],
    "FBL": [
        ("1", [El("awb_id", 14), El("stations", 8), El("pieces_weight", 30, pattern=PW)]),
        ("2", [El("flight_no", 8), El("date", 7), El("station", 3)]),
    ],
    "FMA": [
        ("1", [El("awb_id", 14)]),
        ("2", [El("text", 120)]),
        ("3", [El("originator", 30)], False),
    ],
    "FNA": [
        ("1", [El("awb_id", 14), El("station", 3)]),
        ("2", [El("reason_code", 3), El("text", 117)]),
    ],
}


def _check_value(name: str, value, el: El):
    v = "" if value is None else str(value)
    if el.pattern:
        if not re.match(el.pattern, v):
            raise IMPError(f"illegal format in {name}: {v[:40]!r}")
    elif not VALUE_RE.match(v):
        raise IMPError(f"illegal characters in {name}: {v[:40]!r}")
    if len(v) > el.max_len:
        raise IMPError(f"{name} exceeds max length {el.max_len} (got {len(v)})")
    if el.mandatory and not v.strip():
        raise IMPError(f"mandatory element {name} is empty")
    return v


def validate_segment(msg_type: str, tag: str, elements: list):
    """Validates one segment against SEGMENTS[msg_type]; raises IMPError."""
    spec = next((s for s in SEGMENTS[msg_type] if s[0] == tag), None)
    if spec is None:
        raise IMPError(f"segment {tag}/ is not valid for {msg_type}")
    _, els = spec[0], spec[1]
    optional = len(spec) > 2 and spec[2] is False
    if not optional and not elements:
        raise IMPError(f"mandatory segment {tag}/ missing in {msg_type}")
    out = []
    for i, el in enumerate(els):
        v = _check_value(f"{tag}/{el.name}", elements[i] if i < len(elements) else None, el)
        out.append(v)
    if len(elements) > len(els):
        raise IMPError(f"too many elements in segment {tag}/ of {msg_type}")
    return out


def build_message(msg_type: str, version: int, segments: list) -> str:
    """Builds + validates a full message body: [('<tag>', [values...]), ...]."""
    if msg_type not in MESSAGE_TYPES:
        raise IMPError(f"unknown message type {msg_type}")
    if not (1 <= int(version) <= 15):
        raise IMPError(f"unsupported Cargo-IMP version {version}")
    seen = set()
    lines = [f"{msg_type}/{version}{SEGMENT_TERM}"]
    for tag, elements in segments:
        if tag in seen:
            raise IMPError(f"duplicate segment {tag}/")
        seen.add(tag)
        vals = validate_segment(msg_type, tag, [str(e) for e in elements])
        lines.append(f"{tag}/" + "/".join(vals) + SEGMENT_TERM)
    for tag, els, *opt in SEGMENTS[msg_type]:
        if (not opt or opt[0] is not False) and tag not in seen:
            raise IMPError(f"mandatory segment {tag}/ missing in {msg_type}")
    return "\n".join(lines)


# ------------------------------------------------------------- generators

def _awb_line_id(prefix: str, serial, check_digit=None) -> str:
    awb_id = f"{int(prefix):03d}-{int(serial):08d}"
    if not AWB_ID_RE.match(awb_id):
        raise IMPError(f"invalid AWB identification {awb_id!r}")
    return awb_id


def _pieces_weight(pieces, weight_kg, code="P") -> str:
    return f"T{int(pieces)} {round(float(weight_kg), 1)}K/{code}"


def fwb(version: int, *, prefix, serial, origin, destination, carrier,
        shipper_name, shipper_city, shipper_country,
        consignee_name, consignee_city, consignee_country,
        pieces, weight_kg, currency="USD", wt_val="PP",
        handling_info="", agent_code="", rating_lines=None,
        declared_value_carriage="NVD", declared_value_customs="NVD",
        charges_code="C") -> str:
    """FWB — complete Air Waybill data (Resolution 600a payload)."""
    segs = [("1", [_awb_line_id(prefix, serial), destination, carrier, charges_code]),
            ("2", [shipper_name, shipper_city, shipper_country]),
            ("3", [consignee_name, consignee_city, consignee_country])]
    if agent_code:
        segs.append(("4", [agent_code]))
    segs += [("6", [origin, destination, currency, wt_val])]
    if handling_info:
        segs.append(("7", [handling_info]))
    segs.append(("8", [_pieces_weight(pieces, weight_kg)]))
    for r in (rating_lines or []):
        segs.append(("9", [r]))
    segs += [("11", [declared_value_carriage]), ("12", [declared_value_customs])]
    return build_message("FWB", version, segs)


def fhl(version: int, *, prefix, serial, origin, destination, houses: list) -> str:
    """FHL — house waybill manifest (consolidation). houses=[(hawb, pieces, kg), ...]"""
    segs = [("11", [_awb_line_id(prefix, serial), f"{origin}{destination}"])]
    for hawb, p, kg in houses:
        segs.append(("13", [hawb, _pieces_weight(p, kg)]))
    return build_message("FHL", version, segs)


def ffm(version: int, *, flight_no, date_str, origin, destination,
        aircraft_type, consignments: list) -> str:
    """FFM — flight manifest. consignments=[(awb_id, pieces, kg, uld_tag|''), ...]"""
    segs = [("1", [flight_no, date_str, f"{origin}{destination}", aircraft_type])]
    for awb_id, p, kg, uld in consignments:
        segs.append(("7", [awb_id, _pieces_weight(p, kg), uld or "-"]))
    return build_message("FFM", version, segs)


def fsu(version: int, *, status, prefix, serial, station, timestamp, flight_no) -> str:
    """FSU — single status update; status must be a known Cargo-IMP code."""
    status = str(status).upper()
    if not STATUS_RE.match(status) or status not in STATUS_CODES:
        raise IMPError(f"unknown FSU status code {status!r}")
    return build_message("FSU", version, [
        ("7", [status, _awb_line_id(prefix, serial), station, timestamp, flight_no])])


def fad(version: int, *, prefix, serial, instructions, originator="") -> str:
    """FAD — freight attention dictation (handling instructions to downline)."""
    segs = [("1", [_awb_line_id(prefix, serial)]), ("2", [instructions])]
    if originator:
        segs.append(("3", [originator]))
    return build_message("FAD", version, segs)


def fbl(version: int, *, prefix, serial, origin, destination, pieces, weight_kg,
        flight_no, date_str, station) -> str:
    """FBL — cargo booking request."""
    return build_message("FBL", version, [
        ("1", [_awb_line_id(prefix, serial), f"{origin}{destination}",
               _pieces_weight(pieces, weight_kg)]),
        ("2", [flight_no, date_str, station])])


def fma(version: int, *, prefix, serial, text, originator="") -> str:
    """FMA — further meaning / alert (free-text status advice)."""
    segs = [("1", [_awb_line_id(prefix, serial)]), ("2", [text])]
    if originator:
        segs.append(("3", [originator]))
    return build_message("FMA", version, segs)


def fna(version: int, *, prefix, serial, station, reason_code, text) -> str:
    """FNA — notify (advise / non-delivery notification with reason code)."""
    return build_message("FNA", version, [
        ("1", [_awb_line_id(prefix, serial), station]),
        ("2", [reason_code, text])])


# ---------------------------------------------------------------- parsers

def parse_body(body: str) -> dict:
    """Parses a validated body into {type, version, segments: {tag: [values]}}."""
    msg_type, version = message_type_of(body)
    out = {"type": msg_type, "version": version, "segments": []}
    for raw in body.split("\n")[1:]:
        raw = raw.strip()
        if not raw:
            continue
        if not raw.endswith(SEGMENT_TERM):
            raise IMPError(f"segment does not terminate with ': {raw[:30]!r}")
        line = raw[:-1]
        if "/" not in line:
            raise IMPError(f"malformed segment line: {line[:30]!r}")
        tag, _, rest = line.partition("/")
        vals = rest.split("/")
        out["segments"].append((tag, vals))
    return out


def parse_fsu_segments(body: str) -> list:
    """Extracts FSU status entries: [{status, awb, station, timestamp, flight}]."""
    parsed = parse_body(body)
    if parsed["type"] != "FSU":
        raise IMPError("not an FSU message")
    out = []
    for tag, vals in parsed["segments"]:
        if tag == "7":
            out.append({"status": vals[0], "awb": vals[1], "station": vals[2],
                        "timestamp": vals[3], "flight": vals[4] if len(vals) > 4 else ""})
    return out

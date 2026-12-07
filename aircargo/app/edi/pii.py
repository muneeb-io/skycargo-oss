"""PII-safe logging (pentest point: shipper/consignee data must not leak into logs).

Everything that reaches the application log passes through sanitize():
  * structured dicts/lists: PII-named keys are masked;
  * free text: e-mail addresses and long digit runs (phones/CC) are masked.
"""
import logging
import re

PII_KEYS = {
    "shipper_name", "shipper_address", "shipper_account", "consignee_name",
    "consignee_address", "consignee_phone", "consignee_country", "consignee_account",
    "pod_name", "email", "contact", "account", "password", "password_hash",
    "authorization", "token", "jwt",
}

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+")
_DIGITS_RE = re.compile(r"\d{7,}")
MASK = "***PII***"


def _mask_text(v: str) -> str:
    v = _EMAIL_RE.sub(MASK, v)
    v = _DIGITS_RE.sub(lambda m: m.group(0)[:2] + "…", v)
    return v


def sanitize(value):
    """Recursively masks PII in dicts/lists/strings; other types pass through."""
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if str(k).lower() in PII_KEYS:
                out[k] = MASK
            else:
                out[k] = sanitize(v)
        return out
    if isinstance(value, (list, tuple)):
        return [sanitize(v) for v in value]
    if isinstance(value, str):
        return _mask_text(value)
    return value


class PIIFilter(logging.Filter):
    """Logging filter that masks PII in the message and structured args."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            record.msg = _mask_text(record.getMessage())
            record.args = tuple()
        except Exception:
            pass
        return True


_LOGGER = logging.getLogger("acms")
if not any(isinstance(f, PIIFilter) for f in _LOGGER.filters):
    _LOGGER.addFilter(PIIFilter())
_LOGGER.addHandler(logging.NullHandler())


def log_event(event: str, **fields):
    """Structured, PII-sanitized application log line."""
    _LOGGER.info("%s %s", event.replace("\r", "_").replace("\n", "_"), sanitize(fields))


def safe_log_exception(request, exc: Exception):
    """Logs the exception class + path only — no bodies, no query strings,
    no stack traces — so internal detail can never reach disk or responses."""
    _LOGGER.error("unhandled %s on %s", type(exc).__name__,
                  getattr(request.url, "path", "?"))

"""SITA Type B gateway connector.

Responsibilities (user spec point 3):
  * resolve SITA addresses (7-8 char, e.g. DXBFFEY) via a database routing
    table with graceful fallbacks: (type+carrier+station) -> (type+carrier)
    -> (type) -> error;
  * route messages over pluggable transports: CONSOLE (test mode), SMTP
    (SITA mail), MQ-over-TCP (framed socket — swap-in point for IBM MQ);
  * persistent outbox queue with once-and-only-once intent: idempotency keys,
    exponential-backoff retries, quarantine of poison messages;
  * test-mode fail-safe: real sending requires BOTH AIRCARGO_TEST_MODE=false
    AND AIRCARGO_REAL_SEND=true. These flags are environment-only — there is
    deliberately NO API endpoint that can flip them (pentest: test-mode bypass).
"""
import hashlib
import os
import re
import socket
import smtplib
import threading
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.edi import imp
from app.edi.pii import log_event

MAX_ATTEMPTS = 5
BASE_BACKOFF_S = 5
CLAIM_BATCH = 16
_worker_lock = threading.Lock()
_worker_started = False


class GatewayError(Exception):
    pass


class TransportError(Exception):
    pass


# ------------------------------------------------------------------ config

def _flag(name: str, default: str) -> bool:
    return os.environ.get(name, default).strip().lower() in ("1", "true", "yes", "on")


def test_mode() -> bool:
    """True unless explicitly disabled. Default = TEST (nothing leaves the box)."""
    return _flag("AIRCARGO_TEST_MODE", "true")


def real_send_enabled() -> bool:
    """Live sending additionally needs the explicit real-send switch."""
    return _flag("AIRCARGO_REAL_SEND", "false")


def send_mode() -> str:
    return "LIVE" if (not test_mode() and real_send_enabled()) else "TEST"


def _config(db: Session, key: str, env_key: str = None, default: str = "") -> str:
    row = None
    try:
        from app.models import SitaConfig
        row = db.query(SitaConfig).filter_by(key=key).first()
    except Exception:
        pass
    if row and row.value:
        return row.value
    return os.environ.get(env_key or ("AIRCARGO_" + key.upper()), default)


# ------------------------------------------------------------- protocol mode
# Outbound protocol selection (Admin → Protocol in the UI; /sita/protocol API).
# Open-source deployments differ: some partners still live on SITA Type B
# (Cargo-IMP), others use IATA ONE Record. This is a BACKEND setting by design
# — the operator's choice, runtime-changeable, audit-logged; never a menu
# toggle. Precedence: SitaConfig DB row > AIRCARGO_PROTOCOL_MODE env > CIMP.

PROTOCOL_MODES = ("CIMP", "ONE_RECORD", "BOTH")


def protocol_mode(db: Session) -> str:
    raw = str(_config(db, "protocol_mode", "AIRCARGO_PROTOCOL_MODE", "CIMP") or "CIMP").upper()
    return raw if raw in PROTOCOL_MODES else "CIMP"


def wants_cimp(mode: str) -> bool:
    """Should outbound messages flow over SITA Type B (Cargo-IMP)?"""
    return mode in ("CIMP", "BOTH")


def wants_one_record(mode: str) -> bool:
    """Should business events be served/published via ONE Record?"""
    return mode in ("ONE_RECORD", "BOTH")


# -------------------------------------------------------------- transports

class ConsoleTransport:
    """Test-mode transport: the message never leaves the process; it is
    written to the structured (PII-safe) application log only."""
    name = "CONSOLE"

    def send(self, envelope: str, meta: dict):
        log_event("sita.test_send", destination=meta.get("destination"),
                  origin=meta.get("origin"), mode="TEST", type=meta.get("message_type"),
                  msg_type=meta.get("message_type"), bytes=len(envelope))
        return "logged"


class SMTPTransport:
    """SITA mail transport (SMTP)."""
    name = "SMTP"

    def __init__(self, host: str, port: int, username: str = "", password: str = ""):
        self.host, self.port, self.username, self.password = host, int(port), username, password

    def send(self, envelope: str, meta: dict):
        try:
            with smtplib.SMTP(self.host, self.port, timeout=15) as s:
                s.ehlo()
                if self.username:
                    s.starttls()
                    s.login(self.username, self.password)
                s.sendmail(self.username or "acms@localhost", [meta["destination"]],
                           f"Subject: TYPEB {meta.get('message_type','')}\n\n{envelope}".encode())
        except (smtplib.SMTPException, OSError) as e:
            raise TransportError(f"smtp: {type(e).__name__}")


class MQTCPTransport:
    """MQ-over-TCP transport: 4-byte big-endian length frame + payload, waits
    for an ACK line. Production swap-in point for IBM MQ (pymqi) with the
    same once-and-only-once semantics via persistent queues."""
    name = "MQ"

    def __init__(self, host: str, port: int, timeout: float = 15.0):
        self.host, self.port, self.timeout = host, int(port), timeout

    def send(self, envelope: str, meta: dict):
        payload = envelope.encode()
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout) as s:
                s.sendall(len(payload).to_bytes(4, "big") + payload)
                ack = s.recv(3)
                if ack != b"ACK":
                    raise TransportError("mq: no ACK from gateway")
        except OSError as e:
            raise TransportError(f"mq: {type(e).__name__}")


def transport_for(db: Session, name: str):
    """Builds the transport by name; enforces the test-mode fail-safe."""
    if test_mode() or not real_send_enabled():
        return ConsoleTransport()  # FAIL-SAFE: default is log-only
    if name == "SMTP":
        host = _config(db, "smtp_host", "AIRCARGO_SMTP_HOST")
        if not host:
            raise GatewayError("SMTP transport configured but smtp_host missing")
        return SMTPTransport(host, _config(db, "smtp_port", "AIRCARGO_SMTP_PORT", "587"),
                             _config(db, "smtp_user", "AIRCARGO_SMTP_USER"),
                             _config(db, "smtp_password", "AIRCARGO_SMTP_PASSWORD"))
    if name == "MQ":
        host = _config(db, "mq_host", "AIRCARGO_MQ_HOST")
        if not host:
            raise GatewayError("MQ transport configured but mq_host missing")
        return MQTCPTransport(host, _config(db, "mq_port", "AIRCARGO_MQ_PORT", "1414"))
    return ConsoleTransport()


# ---------------------------------------------------------------- routing

def valid_address(addr: str) -> bool:
    """SITA address: 7-8 chars, starting with a letter (e.g. DXBFFEY, KHIPKYH)."""
    return bool(re.match(r"^[A-Z][A-Z0-9]{6,7}$", addr or ""))


def resolve_destination(db: Session, message_type: str, carrier: str, station: str):
    """Routing table lookup with fallbacks; raises GatewayError when no route."""
    from app.models import RoutingRule

    q = db.query(RoutingRule).filter(RoutingRule.active == True,  # noqa: E712
                                     RoutingRule.message_type == message_type)
    for carrier_f, station_f in ((carrier, station), (carrier, None), (None, None)):
        row = (q.filter(RoutingRule.carrier_code == (carrier_f or ""))
                .filter(RoutingRule.station == (station_f or "")).first())
        if row:
            return row.destination_sita, row.transport
    raise GatewayError(f"no SITA route for {message_type}/{carrier}/{station}")


# --------------------------------------------------------------- dispatch

def content_hash(raw: str) -> str:
    return hashlib.sha256(
        "\n".join(l.rstrip() for l in raw.strip().splitlines()).encode()).hexdigest()


def enqueue(db: Session, log_row) -> str:
    """Creates the outbox job; idempotency key = hash(type|awb|status|content)."""
    from app.models import OutboxMessage

    key_src = f"{log_row.message_type}|{log_row.awb_id}|{log_row.status_code or ''}|{log_row.content_hash}"
    idem = hashlib.sha256(key_src.encode()).hexdigest()[:48]
    existing = db.query(OutboxMessage).filter_by(idempotency_key=idem).first()
    if existing:
        return existing.idempotency_key
    db.add(OutboxMessage(message_log_id=log_row.id, idempotency_key=idem,
                         status="PENDING",
                         next_attempt_at=datetime.now(timezone.utc)))
    db.flush()  # visible to same-session queries (autoflush is off)
    return idem


def process_due(db: Session, limit: int = CLAIM_BATCH) -> dict:
    """One worker pass: claim due jobs, revalidate, send, retry with backoff."""
    from app.models import MessageLog, OutboxMessage

    now = datetime.now(timezone.utc)
    stats = {"sent": 0, "failed": 0, "quarantined": 0, "pending": 0}
    due = (db.query(OutboxMessage).filter(OutboxMessage.status == "PENDING",
                                          OutboxMessage.next_attempt_at <= now)
           .limit(limit).all())
    for job in due:
        log_row = db.get(MessageLog, job.message_log_id)
        try:
            # queue-poisoning defense: revalidate the stored body before send
            imp.message_type_of(log_row.raw_text)
            dest, tname = log_row.destination_sita, log_row.transport or "CONSOLE"
            envelope = imp.build_envelope(dest, log_row.origin_sita, log_row.raw_text)
            transport_for(db, tname).send(envelope, {
                "destination": dest, "origin": log_row.origin_sita,
                "message_type": log_row.message_type})
            job.status, job.sent_at = "SENT", now
            stats["sent"] += 1
            log_event("sita.sent", message_id=log_row.id, type=log_row.message_type,
                      transport=tname, mode=log_row.mode, destination=dest)
        except (imp.IMPError, GatewayError, TransportError) as e:
            reason = str(e)
            if job.attempts + 1 >= MAX_ATTEMPTS or isinstance(e, imp.IMPError):
                # poison message: quarantine so it can never block the queue
                job.status = "QUARANTINED"
                job.last_error = reason[:200]
                stats["quarantined"] += 1
                log_event("sita.quarantined", message_id=log_row.id, reason=reason)
            else:
                job.status = "PENDING"
                job.attempts += 1
                job.next_attempt_at = now + timedelta(
                    seconds=min(BASE_BACKOFF_S * (2 ** job.attempts), 300))
                job.last_error = reason[:200]
                stats["failed"] += 1
                log_event("sita.retry", message_id=log_row.id, attempt=job.attempts,
                          reason=reason)
        db.commit()
    stats["pending"] = db.query(OutboxMessage).filter_by(status="PENDING").count()
    return stats


def start_worker(interval: float = None):
    """Starts the background outbox worker (idempotent)."""
    global _worker_started
    with _worker_lock:
        if _worker_started:
            return
        _worker_started = True
    interval = interval or float(os.environ.get("AIRCARGO_WORKER_INTERVAL", "1.0"))

    def loop():
        from app.db import SessionLocal

        while True:
            db = SessionLocal()
            try:
                process_due(db)
            except Exception as e:  # never let the worker die
                log_event("worker.error", err=type(e).__name__)
            finally:
                db.close()
            time.sleep(interval)

    threading.Thread(target=loop, name="sita-outbox-worker", daemon=True).start()


# ---------------------------------------------------------------- inbound

def receive(db: Session, raw_text: str, *, via: str = "API") -> dict:
    """Inbound Type B processing: envelope check, origin validation
    (anti-spoofing), replay dedupe, structural revalidation, dispatch."""
    from app.models import MessageLog, Partner
    from app.edi.pii import sanitize

    try:
        env = imp.parse_envelope(raw_text)
        body_type, version = imp.message_type_of(env["body"])
        imp.parse_body(env["body"])  # full structural validation
    except imp.IMPError as e:
        log_event("sita.inbound_rejected", reason=str(e))
        return {"state": "REJECTED", "reason": f"STRUCTURE: {e}"}

    # anti-spoofing: the claimed origin must be a registered partner address
    partner = db.query(Partner).filter_by(sita_address=env["origin"], active=True).first()
    if not partner:
        from app.services import audit
        audit.record(db, "system", "SYSTEM", "SITA.SPOOF_BLOCKED", "MESSAGE",
                     env["origin"], after={"via": via})
        db.commit()
        return {"state": "REJECTED", "reason": "UNKNOWN_ORIGIN"}

    ch = content_hash(raw_text)
    dup = db.query(MessageLog).filter_by(direction="IN", content_hash=ch).first()
    if dup:
        return {"state": "DUPLICATE", "message_id": dup.id}

    row = MessageLog(direction="IN", message_type=body_type, version=version,
                     origin_sita=env["origin"], destination_sita=env["destination"],
                     transport=via, mode=send_mode(), raw_text=raw_text[:20000],
                     content_hash=ch, state="ACCEPTED", stage=None)
    db.add(row)
    db.flush()
    result = {"state": "ACCEPTED", "message_id": row.id, "type": body_type}
    if body_type == "FSU":
        result["applied"] = _apply_inbound_fsu(db, row, env["body"])
    log_event("sita.inbound", message_id=row.id, type=body_type,
              origin=env["origin"], via=via)
    db.commit()
    return result


def _apply_inbound_fsu(db: Session, log_row, body: str) -> str:
    """Applies an inbound FSU to the shipment (status machine + audit)."""
    from app.edi.lifecycle import fsu_sequence_ok, LifecycleError
    from app.models import Awb, Shipment, ShipmentEvent
    from app.services import audit

    entries = imp.parse_fsu_segments(body)
    for e in entries:
        prefix, _, serial = e["awb"].partition("-")
        serial = serial or e["awb"]
        a = db.query(Awb).filter_by(prefix=prefix.zfill(3), serial=int(serial or 0)).first()
        if not a:
            return "AWB_NOT_FOUND"
        ship = db.query(Shipment).filter_by(awb_id=a.id).first()
        if not ship:
            return "SHIPMENT_NOT_FOUND"
        try:
            fsu_sequence_ok(ship.status, e["status"])
        except LifecycleError as err:
            return f"SEQUENCE_REJECTED: {err.detail}"
        ship.status = e["status"]
        ship.current_station = e["station"]
        ship.last_event_at = datetime.now(timezone.utc)
        db.add(ShipmentEvent(shipment_id=ship.id, status=e["status"],
                             station=e["station"], actor=f"sita:{log_row.origin_sita}",
                             fsu_message=e["status"]))
        audit.record(db, f"sita:{log_row.origin_sita}", "PARTNER", "SHIPMENT.FSU_IN",
                     "SHIPMENT", a.awb_no, before={"status": ship.status},
                     after={"status": e["status"]})
    return "APPLIED"

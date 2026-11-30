"""Message dispatch service (user spec point 6 — auto/manual triggers).

Every outbound message flows through ONE pipeline:
  1. lifecycle gate   — stage + allowed message types (stage skipping dies here);
  2. duplicate guard  — one (type, status_code) per AWB; FSU monotonic order;
  3. build + validate — Cargo-IMP or Cargo-XML engine, version-gated;
  4. persist          — immutable MessageLog row (hash-deduplicated);
  5. queue            — SITA outbox with idempotency + retry + test-mode fail-safe;
  6. audit            — hash-chained audit event.
"""
import datetime as _dt

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.edi import imp, lifecycle, xmlmsg
from app.edi.gateway import (GatewayError, enqueue, protocol_mode, resolve_destination,
                             send_mode, wants_cimp)
from app.edi.pii import log_event, sanitize
from app.models import Awb, Flight, FlightBooking, MessageLog, Shipment


class DuplicateSendError(lifecycle.LifecycleError):
    """Raised when a concurrent request inserted the same (AWB, type, status)
    first — the unique index ix_msg_awb_once is the final authority. Callers
    map this to HTTP 409 like any other LifecycleError (load-sim finding:
    the pre-insert duplicate check is TOCTOU-racy under 200+ parallel sends;
    the DB constraint is the true once-and-only-once guarantee)."""

    def __init__(self, detail="duplicate message (concurrent send lost the race)"):
        super().__init__("DUPLICATE_MESSAGE", detail)


def _awb_totals(awb: Awb):
    pieces = sum(l.pieces for l in awb.lines) or 0
    weight = sum(l.gross_weight for l in awb.lines) or 0.0
    return pieces, weight


def _existing_keys(db: Session, awb_id: int) -> set:
    rows = (db.query(MessageLog.message_type, MessageLog.status_code)
            .filter(MessageLog.awb_id == awb_id, MessageLog.direction == "OUT",
                    MessageLog.state == "ACCEPTED").all())
    return {(t, (s or "").upper()) for t, s in rows}


def _resolve(db: Session, msg_type: str, carrier: str, station: str):
    try:
        return resolve_destination(db, msg_type, carrier, station)
    except GatewayError:
        # never crash a business transaction on routing gaps: fall back to
        # CONSOLE transport with the station's own address
        return f"{station or 'XXX'}CARGO", "CONSOLE"


def send_imp(db: Session, *, msg_type: str, user, awb: Awb = None, flight: Flight = None,
             shipment: Shipment = None, status_code: str = None, version: int = 12,
             houses=None, consignments=None, text: str = "", reason_code: str = "",
             instructions: str = "", originator: str = "") -> dict:
    """Builds + validates + logs + queues a Cargo-IMP message."""
    existing = _existing_keys(db, awb.id) if awb else set()
    if awb and shipment:
        if msg_type == "FSU":
            # FSU carries the transition itself; when the status was already
            # applied (auto-trigger) the operational machine validated the
            # move — for manual sends the monotonic sequence still applies.
            if (status_code or "").upper() != (shipment.status or "").upper():
                lifecycle.fsu_sequence_ok(shipment.status, status_code)
        else:
            lifecycle.message_allowed(shipment.status, msg_type)
        lifecycle.already_sent(existing, msg_type, status_code)

    carrier = awb.carrier_code if awb else (flight.carrier_code if flight else "EK")
    station = (user.station if user else "") or (awb.station if awb else "DXB")
    dest_addr, transport = _resolve(db, msg_type, carrier, station)

    # protocol_mode (Admin → Protocol; open-source operator choice) decides
    # whether this message is handed to the SITA Type B outbox at all. When
    # CIMP is switched off the immutable MessageLog row is still written
    # (full audit trail, duplicate guard intact) but transport becomes
    # ONERECORD and the outbox is bypassed — partners moved to ONE Record.
    pmode = protocol_mode(db)
    sita_suppressed = not wants_cimp(pmode)
    if sita_suppressed:
        transport = "ONERECORD"

    if msg_type == "FWB":
        pieces, weight = _awb_totals(awb)
        first = awb.lines[0] if awb.lines else None
        body = imp.fwb(version, prefix=awb.prefix, serial=awb.serial,
                       origin=awb.origin, destination=awb.destination,
                       carrier=awb.carrier_code,
                       shipper_name=awb.shipper_name, shipper_city="-",
                       shipper_country="-",
                       consignee_name=awb.consignee_name, consignee_city="-",
                       consignee_country=awb.consignee_country or "-",
                       pieces=pieces, weight_kg=weight, currency=awb.currency,
                       wt_val=awb.wt_val, handling_info=awb.handling_information or "NONE",
                       agent_code=awb.agent_iata_code or "",
                       declared_value_carriage=awb.declared_value_carriage or "NVD",
                       declared_value_customs=awb.declared_value_customs or "NVD",
                       charges_code=(awb.charges_code or "C")[:1])
    elif msg_type == "FHL":
        body = imp.fhl(version, prefix=awb.prefix, serial=awb.serial,
                       origin=awb.origin, destination=awb.destination,
                       houses=houses or [])
    elif msg_type == "FFM":
        body = imp.ffm(version, flight_no=flight.flight_no,
                       date_str=flight.std.strftime("%d%b%y").upper(),
                       origin=flight.origin, destination=flight.destination,
                       aircraft_type=flight.aircraft_type or "77F",
                       consignments=consignments or [])
    elif msg_type == "FSU":
        body = imp.fsu(version, status=status_code, prefix=awb.prefix, serial=awb.serial,
                       station=station,
                       timestamp=_dt.datetime.now(_dt.timezone.utc).strftime("%d%m%y%H%M"),
                       flight_no=flight.flight_no if flight else "-")
    elif msg_type == "FBL":
        pieces, weight = _awb_totals(awb)
        body = imp.fbl(version, prefix=awb.prefix, serial=awb.serial,
                       origin=awb.origin, destination=awb.destination,
                       pieces=pieces, weight_kg=weight,
                       flight_no=flight.flight_no if flight else "-",
                       date_str=flight.std.strftime("%d%b%y").upper() if flight else "-",
                       station=station)
    elif msg_type == "FAD":
        body = imp.fad(version, prefix=awb.prefix, serial=awb.serial,
                       instructions=instructions or text, originator=originator)
    elif msg_type == "FMA":
        body = imp.fma(version, prefix=awb.prefix, serial=awb.serial,
                       text=text, originator=originator or user.username)
    elif msg_type == "FNA":
        body = imp.fna(version, prefix=awb.prefix, serial=awb.serial,
                       station=station, reason_code=reason_code or "GEN",
                       text=text or "NOTIFICATION")
    else:
        raise GatewayError(f"unknown message type {msg_type}")

    from app.edi.gateway import content_hash
    row = MessageLog(direction="OUT", message_type=msg_type, version=version,
                     standard="IMP", stage=lifecycle.stage_of(shipment.status) if shipment else None,
                     status_code=status_code, awb_id=awb.id if awb else None,
                     flight_id=flight.id if flight else None,
                     origin_sita=f"{station}CARGO", destination_sita=dest_addr,
                     transport=transport, mode=send_mode(), raw_text=body,
                     content_hash=content_hash(body), state="ACCEPTED",
                     validation={"validated": True,
                                 **({"sita_suppressed": f"protocol_mode={pmode}"} if sita_suppressed else {})})
    db.add(row)
    try:
        db.flush()
        # ONE Record mode: the outbox (SITA Type B) is bypassed — the message
        # lives on in the immutable log and via the ONE Record REST API.
        idem = None if sita_suppressed else enqueue(db, row)
    except IntegrityError as e:
        # TOCTOU-safe duplicate rejection: another concurrent request inserted
        # the same (AWB, type, status) first. Roll back our partial txn and
        # return the same 409 the duplicate guard would have produced.
        db.rollback()
        log_event("edi.duplicate_raced", type=msg_type, awb=awb.awb_no if awb else None)
        raise DuplicateSendError() from e
    from app.services import audit
    audit.record(db, user.username if user else "system", user.role if user else "SYSTEM",
                 f"EDI.SEND.{msg_type}", "MESSAGE", str(row.id),
                 after=sanitize({"type": msg_type, "awb": awb.awb_no if awb else None,
                                 "status": status_code, "mode": row.mode,
                                 "destination": dest_addr}))
    db.commit()
    log_event("edi.dispatched", message_id=row.id, type=msg_type, mode=row.mode)
    return {"message_id": row.id, "idempotency_key": idem, "type": msg_type,
            "version": version, "mode": row.mode, "transport": transport,
            "destination": dest_addr, "body": body,
            "sita_suppressed": sita_suppressed, "protocol_mode": pmode}


def send_xml(db: Session, *, msg_type: str, version: str, payload: dict, user,
             awb: Awb = None, flight: Flight = None) -> dict:
    """Builds + XSD-validates + logs + queues a Cargo-XML message."""
    xml_text = xmlmsg.build(msg_type, version, payload)
    xmlmsg.validate_xsd(xml_text)  # belt & braces: outbound is XSD-valid too
    station = (user.station if user else "") or (awb.station if awb else "DXB")
    carrier = awb.carrier_code if awb else "EK"
    dest_addr, transport = _resolve(db, msg_type, carrier, station)
    pmode = protocol_mode(db)
    sita_suppressed = not wants_cimp(pmode)
    if sita_suppressed:
        transport = "ONERECORD"
    from app.edi.gateway import content_hash
    row = MessageLog(direction="OUT", message_type=msg_type,
                     version=int(version.split(".")[0]), standard="XML",
                     awb_id=awb.id if awb else None,
                     flight_id=flight.id if flight else None,
                     origin_sita=f"{station}CARGO", destination_sita=dest_addr,
                     transport=transport, mode=send_mode(), raw_text=xml_text[:20000],
                     content_hash=content_hash(xml_text), state="ACCEPTED",
                     validation={"xsd": "valid",
                                 **({"sita_suppressed": f"protocol_mode={pmode}"} if sita_suppressed else {})})
    db.add(row)
    try:
        db.flush()
        idem = None if sita_suppressed else enqueue(db, row)
    except IntegrityError as e:
        db.rollback()
        log_event("edi.duplicate_raced", type=msg_type)
        raise DuplicateSendError(f"duplicate Cargo-XML message {msg_type}") from e
    from app.services import audit
    audit.record(db, user.username if user else "system", user.role if user else "SYSTEM",
                 f"EDI.SEND.{msg_type}", "MESSAGE", str(row.id),
                 after={"type": msg_type, "version": version, "mode": row.mode})
    db.commit()
    return {"message_id": row.id, "idempotency_key": idem, "type": msg_type,
            "version": version, "mode": row.mode, "transport": transport,
            "sita_suppressed": sita_suppressed, "protocol_mode": pmode}


def auto_fsu_for_transition(db: Session, awb: Awb, shipment: Shipment, flight: Flight,
                            user, station: str):
    """Auto-trigger: every lifecycle transition emits its FSU automatically
    (manual triggering stays available via /edi/send)."""
    try:
        return send_imp(db, msg_type="FSU", user=user, awb=awb, flight=flight,
                        shipment=shipment, status_code=shipment.status)
    except (GatewayError, imp.IMPError) as e:
        log_event("edi.auto_fsu_failed", awb=awb.awb_no, err=str(e))
        return {"auto_fsu": "deferred", "reason": str(e)[:100]}

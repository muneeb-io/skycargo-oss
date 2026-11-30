"""Domain models — AWB per IATA Resolution 600a, stock, flights, FSM, locks,
filings (PLACI/ACI), CASS/ICH billing, audit chain, ONE Record, help, idempotency."""
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    role: Mapped[str] = mapped_column(String(16))  # ADMIN | OPS | AGENT | FINANCE
    station: Mapped[str] = mapped_column(String(3))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AwbStockRange(Base):
    __tablename__ = "awb_stock_ranges"
    id: Mapped[int] = mapped_column(primary_key=True)
    prefix: Mapped[str] = mapped_column(String(3), index=True)
    start_serial: Mapped[int] = mapped_column(Integer)
    end_serial: Mapped[int] = mapped_column(Integer)
    next_serial: Mapped[int] = mapped_column(Integer)
    station: Mapped[str] = mapped_column(String(3), index=True)
    agent_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="AVAILABLE")  # AVAILABLE|QUARANTINED|EXHAUSTED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (UniqueConstraint("prefix", "start_serial", "end_serial", name="uq_stock_range"),)


class AwbIssued(Base):
    __tablename__ = "awb_issued"
    id: Mapped[int] = mapped_column(primary_key=True)
    prefix: Mapped[str] = mapped_column(String(3))
    serial: Mapped[int] = mapped_column(Integer)
    awb_no: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    station: Mapped[str] = mapped_column(String(3))
    stock_range_id: Mapped[Optional[int]] = mapped_column(ForeignKey("awb_stock_ranges.id"), nullable=True)
    issued_by: Mapped[str] = mapped_column(String(64))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (UniqueConstraint("prefix", "serial", name="uq_prefix_serial"),)


class Awb(Base):
    """Air Waybill modeled on IATA Resolution 600a numbered boxes."""
    __tablename__ = "awbs"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_no: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    prefix: Mapped[str] = mapped_column(String(3))
    serial: Mapped[int] = mapped_column(Integer)
    check_digit: Mapped[int] = mapped_column(Integer)
    # Box 1: airport of departure / Box 1A: airline prefix / Box 1C: issuing carrier
    origin: Mapped[str] = mapped_column(String(3))
    destination: Mapped[str] = mapped_column(String(3), index=True)
    carrier_code: Mapped[str] = mapped_column(String(2), default="EK")
    # Box 2 Shipper / Box 4 Consignee / Box 6 Agent
    shipper_name: Mapped[str] = mapped_column(String(120))
    shipper_address: Mapped[str] = mapped_column(Text)
    shipper_account: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    consignee_name: Mapped[str] = mapped_column(String(120))
    consignee_address: Mapped[str] = mapped_column(Text)
    consignee_country: Mapped[Optional[str]] = mapped_column(String(2), nullable=True)
    consignee_phone: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    consignee_account: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    agent_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    agent_city: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    agent_iata_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    agent_account: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # Box 9 requested routing / Box 10 accounting information
    requested_routing: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    accounting_information: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Box 12 currency / Box 13 charges code / Box 14-18 WT VAL + other charges PP/CC
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    charges_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    wt_val: Mapped[str] = mapped_column(String(2), default="PP")  # PP | CC
    other_charges_pp: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    other_charges_cc: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    declared_value_carriage: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)  # NVD or amount
    declared_value_customs: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    handling_information: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    execution_date: Mapped[Optional[str]] = mapped_column(String(10), nullable=True)  # Box 30
    station: Mapped[str] = mapped_column(String(3), index=True)
    issued_by: Mapped[str] = mapped_column(String(64))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    status: Mapped[str] = mapped_column(String(16), default="ISSUED", index=True)
    gross_weight: Mapped[float] = mapped_column(Float, default=0.0)
    volume_cm3: Mapped[float] = mapped_column(Float, default=0.0)
    chargeable_weight: Mapped[float] = mapped_column(Float, default=0.0)
    total_amount: Mapped[float] = mapped_column(Float, default=0.0)
    version: Mapped[int] = mapped_column(Integer, default=1)
    lines: Mapped[list["AwbLine"]] = relationship(cascade="all, delete-orphan")
    routing: Mapped[list["AwbRouting"]] = relationship(cascade="all, delete-orphan")


class AwbLine(Base):
    """Box 22: Nature and Quantity of Goods (pieces, weight code K/L, gross weight, HS)."""
    __tablename__ = "awb_lines"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_id: Mapped[int] = mapped_column(ForeignKey("awbs.id"), index=True)
    pieces: Mapped[int] = mapped_column(Integer)
    weight_code: Mapped[str] = mapped_column(String(1), default="K")  # K=kg, L=lb
    gross_weight: Mapped[float] = mapped_column(Float)
    description: Mapped[str] = mapped_column(Text)
    hs_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    length_cm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    width_cm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    height_cm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)


class AwbRouting(Base):
    """Box 11A-11F: Routing and Destination (To/By first carrier obligatory)."""
    __tablename__ = "awb_routing"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_id: Mapped[int] = mapped_column(ForeignKey("awbs.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer)
    to_airport: Mapped[str] = mapped_column(String(3))
    by_carrier: Mapped[str] = mapped_column(String(2))


class Flight(Base):
    __tablename__ = "flights"
    id: Mapped[int] = mapped_column(primary_key=True)
    flight_no: Mapped[str] = mapped_column(String(10), index=True)
    carrier_code: Mapped[str] = mapped_column(String(2), default="EK")
    origin: Mapped[str] = mapped_column(String(3), index=True)
    destination: Mapped[str] = mapped_column(String(3), index=True)
    std: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    sta: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    aircraft_type: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    rotation: Mapped[Optional[str]] = mapped_column(String(2), nullable=True)  # SSIM rotation id
    source: Mapped[str] = mapped_column(String(8), default="MANUAL")  # MANUAL | SSIM
    capacity_kg: Mapped[float] = mapped_column(Float, default=150000.0)
    capacity_vol: Mapped[float] = mapped_column(Float, default=900000000.0)
    status: Mapped[str] = mapped_column(String(16), default="SCHEDULED")


class FlightBooking(Base):
    __tablename__ = "flight_bookings"
    id: Mapped[int] = mapped_column(primary_key=True)
    flight_id: Mapped[int] = mapped_column(ForeignKey("flights.id"), index=True)
    awb_id: Mapped[int] = mapped_column(ForeignKey("awbs.id"), unique=True)
    pieces: Mapped[int] = mapped_column(Integer)
    weight: Mapped[float] = mapped_column(Float)
    volume: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(8), default="BKD")


class Shipment(Base):
    __tablename__ = "shipments"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_id: Mapped[int] = mapped_column(ForeignKey("awbs.id"), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(4), default="BKD", index=True)
    current_station: Mapped[Optional[str]] = mapped_column(String(3), nullable=True)
    pod_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    pod_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_event_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class ShipmentEvent(Base):
    __tablename__ = "shipment_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    shipment_id: Mapped[int] = mapped_column(ForeignKey("shipments.id"), index=True)
    status: Mapped[str] = mapped_column(String(4))
    station: Mapped[str] = mapped_column(String(3))
    actor: Mapped[str] = mapped_column(String(64))
    fsu_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Uld(Base):
    __tablename__ = "ulds"
    id: Mapped[int] = mapped_column(primary_key=True)
    tag: Mapped[str] = mapped_column(String(16), unique=True)  # e.g. AKE12345EK
    uld_type: Mapped[str] = mapped_column(String(4), default="AKE")
    owner_carrier: Mapped[str] = mapped_column(String(2), default="EK")
    tare_weight: Mapped[float] = mapped_column(Float, default=0.0)
    station: Mapped[str] = mapped_column(String(3))
    flight_id: Mapped[Optional[int]] = mapped_column(ForeignKey("flights.id"), nullable=True)


class NotocEntry(Base):
    __tablename__ = "notoc_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    flight_id: Mapped[int] = mapped_column(ForeignKey("flights.id"), index=True)
    uld_tag: Mapped[str] = mapped_column(String(16))
    un_no: Mapped[str] = mapped_column(String(8))
    proper_shipping_name: Mapped[str] = mapped_column(String(160))
    hazard_class: Mapped[str] = mapped_column(String(8))
    packaging_group: Mapped[Optional[str]] = mapped_column(String(4), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer)
    packing_instruction: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    attn: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class EditLock(Base):
    __tablename__ = "edit_locks"
    id: Mapped[int] = mapped_column(primary_key=True)
    resource_type: Mapped[str] = mapped_column(String(16))  # AWB | FLIGHT
    resource_id: Mapped[str] = mapped_column(String(32))
    holder: Mapped[str] = mapped_column(String(64))
    station: Mapped[Optional[str]] = mapped_column(String(3), nullable=True)
    lock_token: Mapped[str] = mapped_column(String(64), unique=True)
    acquired_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    __table_args__ = (UniqueConstraint("resource_type", "resource_id", name="uq_edit_lock"),)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    actor: Mapped[str] = mapped_column(String(64), index=True)
    role: Mapped[str] = mapped_column(String(16))
    action: Mapped[str] = mapped_column(String(48), index=True)
    entity_type: Mapped[str] = mapped_column(String(24))
    entity_id: Mapped[str] = mapped_column(String(64), index=True)
    before_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    after_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ip: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))


class SecurityFiling(Base):
    """PLACI / ACI filings: ICS2-EU (ENS/MRN), PACT-CA, PLACI-UAE, PRE-DICT-UK."""
    __tablename__ = "security_filings"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_id: Mapped[int] = mapped_column(ForeignKey("awbs.id"), index=True)
    regime: Mapped[str] = mapped_column(String(16), index=True)
    status: Mapped[str] = mapped_column(String(16), default="PENDING")  # PENDING|SUBMITTED|QUERY|HOLD|CLEARED
    mrn: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    ucr: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    control_no: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    elements: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    response: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    submitted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    cleared_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class CassAgent(Base):
    __tablename__ = "cass_agents"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    cass_code: Mapped[str] = mapped_column(String(8))
    iata_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    station: Mapped[str] = mapped_column(String(3), index=True)


class CassInvoice(Base):
    __tablename__ = "cass_invoices"
    id: Mapped[int] = mapped_column(primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("cass_agents.id"), index=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    awb_count: Mapped[int] = mapped_column(Integer)
    weight_total: Mapped[float] = mapped_column(Float)
    amount_total: Mapped[float] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class IchStatement(Base):
    __tablename__ = "ich_statements"
    id: Mapped[int] = mapped_column(primary_key=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    lines: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    net_total: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Invoice(Base):
    __tablename__ = "invoices"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(8), default="NON_CASS")  # CASS | NON_CASS
    customer: Mapped[str] = mapped_column(String(120), index=True)
    awb_no: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    amount: Mapped[float] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    period: Mapped[str] = mapped_column(String(7), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class OneRecordObject(Base):
    __tablename__ = "one_record_objects"
    id: Mapped[int] = mapped_column(primary_key=True)
    awb_id: Mapped[Optional[int]] = mapped_column(ForeignKey("awbs.id"), nullable=True, index=True)
    otype: Mapped[str] = mapped_column(String(32))
    jsonld: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HelpContent(Base):
    __tablename__ = "help_contents"
    id: Mapped[int] = mapped_column(primary_key=True)
    screen_key: Mapped[str] = mapped_column(String(32), unique=True)
    title: Mapped[str] = mapped_column(String(120))
    body_md: Mapped[str] = mapped_column(Text)
    steps: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    endpoint: Mapped[str] = mapped_column(String(64))
    request_hash: Mapped[str] = mapped_column(String(64))
    response_status: Mapped[int] = mapped_column(Integer)
    response_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class RatingRule(Base):
    __tablename__ = "rating_rules"
    id: Mapped[int] = mapped_column(primary_key=True)
    origin: Mapped[str] = mapped_column(String(3))
    destination: Mapped[str] = mapped_column(String(3))
    rate_type: Mapped[str] = mapped_column(String(2))  # M | N | Q
    breakpoint: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rate: Mapped[float] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    carrier: Mapped[str] = mapped_column(String(3), default="176")
    __table_args__ = (Index("ix_rate_lane", "origin", "destination"),)


# --------------------------------------------------------------- EDI / SITA

class Partner(Base):
    """EDI counterparties — the only origins accepted on the SITA gateway."""
    __tablename__ = "partners"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(16), default="AIRLINE")  # AIRLINE|GHA|AGENT|AUTHORITY
    carrier_code: Mapped[Optional[str]] = mapped_column(String(3), nullable=True)
    sita_address: Mapped[str] = mapped_column(String(8), unique=True, index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class RoutingRule(Base):
    """SITA routing table: message type + carrier + station -> destination."""
    __tablename__ = "sita_routing"
    id: Mapped[int] = mapped_column(primary_key=True)
    message_type: Mapped[str] = mapped_column(String(8), index=True)
    carrier_code: Mapped[Optional[str]] = mapped_column(String(3), nullable=True, default="")
    station: Mapped[Optional[str]] = mapped_column(String(3), nullable=True, default="")
    destination_sita: Mapped[str] = mapped_column(String(8))
    transport: Mapped[str] = mapped_column(String(8), default="CONSOLE")  # CONSOLE|SMTP|MQ|SFTP
    priority: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class SitaConfig(Base):
    """Gateway configuration (env override wins). Secrets are never returned
    by any API — the admin config endpoint redacts secret rows."""
    __tablename__ = "sita_config"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(48), unique=True, index=True)
    value: Mapped[str] = mapped_column(Text)
    secret: Mapped[bool] = mapped_column(Boolean, default=False)


class MessageLog(Base):
    """Immutable EDI message log — append-only, hash-deduplicated.
    SQLite triggers (db.init_db) block UPDATE/DELETE at the engine level."""
    __tablename__ = "message_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    direction: Mapped[str] = mapped_column(String(4))  # IN | OUT
    message_type: Mapped[str] = mapped_column(String(8), index=True)
    version: Mapped[int] = mapped_column(Integer, default=0)
    standard: Mapped[str] = mapped_column(String(4), default="IMP")  # IMP | XML | ONR
    stage: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    status_code: Mapped[Optional[str]] = mapped_column(String(3), nullable=True)
    awb_id: Mapped[Optional[int]] = mapped_column(ForeignKey("awbs.id"), nullable=True, index=True)
    flight_id: Mapped[Optional[int]] = mapped_column(ForeignKey("flights.id"), nullable=True, index=True)
    origin_sita: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    destination_sita: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    transport: Mapped[str] = mapped_column(String(8), default="CONSOLE")
    mode: Mapped[str] = mapped_column(String(4), default="TEST")  # TEST | LIVE
    raw_text: Mapped[str] = mapped_column(Text)
    content_hash: Mapped[str] = mapped_column(String(64), index=True)
    validation: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    state: Mapped[str] = mapped_column(String(12), default="ACCEPTED")  # ACCEPTED|REJECTED
    reject_reason: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (
        UniqueConstraint("direction", "content_hash", name="uq_msg_content"),
        # duplicate protection: one outbound (type, status_code) per AWB —
        # coalesce so NULL status_code (e.g. FWB) still collides
        Index("ix_msg_awb_once", "awb_id", "message_type",
              func.coalesce(status_code, ""), "direction", unique=True,
              sqlite_where=(direction.in_(["OUT"]))),
    )


class OutboxMessage(Base):
    """Persistent outbox queue: once-and-only-once intent, backoff, quarantine."""
    __tablename__ = "outbox_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    message_log_id: Mapped[int] = mapped_column(ForeignKey("message_log.id"), index=True)
    idempotency_key: Mapped[str] = mapped_column(String(48), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(12), default="PENDING", index=True)  # PENDING|SENDING|SENT|FAILED|QUARANTINED
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_error: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

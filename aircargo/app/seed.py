"""Demo seeder: users (RBAC + stations), stock ranges, rating lanes, flights,
CASS agents, help content. Credentials written to a 0600 file for tests/load."""
import json
import os
import secrets
import stat
from datetime import datetime, timedelta, timezone

from app.auth import hash_password
from app.db import SessionLocal
from app.models import AwbStockRange, CassAgent, Flight, HelpContent, RatingRule, User

STATIONS = ["DXB", "LHE", "KHI", "ISB", "SIN", "FRA", "LHR", "BOM"]

# FIX A14 (CWE-798): credentials are generated at seed time (12 chars of
# CSPRNG entropy per user) and written ONLY to the 0600 credentials file.
# The source code contains no predictable passwords any more.
USER_SPECS = {"admin": ("ADMIN", "DXB"), "finance": ("FINANCE", "DXB"), "agent.cass": ("AGENT", "DXB")}
for _st in STATIONS:
    USER_SPECS[f"ops.{_st.lower()}"] = ("OPS", _st)

FLIGHTS = [
    ("EK611", "DXB", "LHE", 2, 0), ("EK612", "LHE", "DXB", 9, 30),
    ("EK653", "DXB", "KHI", 4, 15), ("EK654", "KHI", "DXB", 12, 0),
    ("EK021", "DXB", "FRA", 8, 40), ("EK022", "FRA", "DXB", 22, 50),
    ("EK001", "DXB", "LHR", 10, 0), ("EK354", "DXB", "SIN", 3, 30),
    ("EK356", "DXB", "BOM", 6, 20), ("EK203", "DXB", "ISB", 1, 45),
]

HELP = [
    ("overview", "Dashboard Overview", "KPIs across your station: AWBs issued today, shipments in the air, deliveries, stock remaining, pending security filings and revenue.", ["Read KPI cards", "Click any card to open the related screen"]),
    ("awb", "AWB (IATA 600a)", "Create Air Waybills with all IATA Resolution 600a data elements. The Mod-7 check digit is computed automatically from station stock.", ["Open Stock first if no range is allocated", "Fill shipper / consignee / agent boxes", "Add cargo lines with pieces and weights", "Issue — the system claims the next serial"]),
    ("shipments", "Shipment Tracking", "Full status machine BKD → FOH → RCS → MAN → DEP → ARR → RCF → NFD → DLV. Every step emits a Cargo-IMP FSU message.", ["Search AWB", "Advance status step by step", "DEP is blocked until PLACI/ACI filings are cleared"]),
    ("stock", "Stock Management", "AWB stock ranges per station/agent (CASS style). Allocate, quarantine and watch utilization.", ["Admin creates a range", "Allocate to station", "Issue AWBs — serials decrement atomically"]),
    ("flights", "Flights & ULD", "Flight schedule, bookings, capacity checks and NOTOC for dangerous goods.", ["Pick a flight", "Book AWBs (capacity is enforced)", "Register DGR ULDs for NOTOC"]),
    ("filings", "Security Filings (PLACI/ACI)", "Four regimes modeled: ICS2-EU (ENS/MRN), PACT-CA (CBSA), PLACI-UAE (GCAA), PRE-DICT-UK. Departure is blocked until the regime for the destination is CLEARED.", ["Open AWB detail", "Submit filing with required elements", "Await CLEAR response"]),
    ("billing", "CASS / ICH Billing", "Generate CASS billing files per agent, ICH netting statements and non-CASS invoices.", ["Choose period", "Generate CASS", "Download the CASS file"]),
    ("reports", "Reports", "Bookings, revenue by station, stock utilization, shipment pipeline, delivery performance and filing compliance. CSV export available.", ["Open a report", "Adjust limit/sort", "Export CSV"]),
    ("audit", "Audit Trail", "Every mutation is chained with SHA-256. Verify endpoint proves no historical record was tampered with.", ["Open Audit", "Click Verify"]),
]


def seed_demo() -> bool:
    db = SessionLocal()
    try:
        if db.query(User).count() > 0:
            return False
        creds = {}
        for uname, (role, st) in USER_SPECS.items():
            pw = "Ac1-" + secrets.token_urlsafe(9)
            db.add(User(username=uname, password_hash=hash_password(pw), role=role, station=st))
            creds[uname] = pw

        base = 3100001
        for i, st in enumerate(STATIONS):
            db.add(AwbStockRange(prefix="176", start_serial=base + i * 500,
                                 end_serial=base + i * 500 + 499, next_serial=base + i * 500,
                                 station=st, agent_name=None))

        lanes = [("DXB", "LHE"), ("LHE", "DXB"), ("DXB", "KHI"), ("KHI", "DXB"),
                 ("DXB", "FRA"), ("FRA", "DXB"), ("DXB", "LHR"), ("DXB", "SIN"),
                 ("DXB", "BOM"), ("DXB", "ISB")]
        for o, d in lanes:
            db.add(RatingRule(origin=o, destination=d, rate_type="M", breakpoint=None, rate=120.0))
            db.add(RatingRule(origin=o, destination=d, rate_type="N", breakpoint=None, rate=3.50))
            for bp, r in [(45, 3.20), (100, 2.90), (300, 2.60), (500, 2.40)]:
                db.add(RatingRule(origin=o, destination=d, rate_type="Q", breakpoint=float(bp), rate=r))

        day = datetime(2026, 11, 4, tzinfo=timezone.utc)
        for no, o, d, hh, mm in FLIGHTS:
            db.add(Flight(flight_no=no, origin=o, destination=d,
                          std=day + timedelta(hours=hh, minutes=mm),
                          sta=day + timedelta(hours=hh + 3, minutes=mm),
                          aircraft_type="B77F", capacity_kg=150000.0, capacity_vol=900000000.0))

        db.add(CassAgent(name="Al Rayan Cargo", cass_code="4521", iata_code="12345678", station="DXB"))
        db.add(CassAgent(name="SkyBridge Logistics", cass_code="4522", iata_code="12345679", station="LHE"))

        # ---- EDI / SITA seeds: registered partners (anti-spoofing allowlist)
        # + catch-all routing rules so every message type has a destination.
        from app.edi.imp import MESSAGE_TYPES
        from app.models import Partner, RoutingRule
        db.add(Partner(name="EK Cargo Reservations", kind="AIRLINE", carrier_code="EK",
                       sita_address="DXBEKEK"))
        db.add(Partner(name="SQX Cargo Control", kind="AIRLINE", carrier_code="SQX",
                       sita_address="KHIPKPX"))
        db.add(Partner(name="LHE GHA Handling", kind="GHA", carrier_code=None,
                       sita_address="LHEPKGH"))
        for mt in sorted(MESSAGE_TYPES) + ["XFWB", "XFZB", "XFFM", "XFHL", "XFNM", "XCSN", "XSDG"]:
            db.add(RoutingRule(message_type=mt, carrier_code="", station="",
                               destination_sita="DXBEKEK", transport="CONSOLE"))
        db.add(RoutingRule(message_type="FSU", carrier_code="SQX", station="LHE",
                           destination_sita="KHIPKPX", transport="CONSOLE"))

        for key, title, body, steps in HELP:
            db.add(HelpContent(screen_key=key, title=title, body_md=body, steps=steps))

        db.commit()

        creds_path = os.environ.get("AIRCARGO_SEED_CREDS") or os.path.join(
            os.path.dirname(__file__), "..", "data", "seed_credentials.json")
        os.makedirs(os.path.dirname(os.path.abspath(creds_path)), exist_ok=True)
        with open(creds_path, "w") as f:
            json.dump(creds, f, indent=1)
        os.chmod(creds_path, stat.S_IRUSR | stat.S_IWUSR)
        return True
    finally:
        db.close()

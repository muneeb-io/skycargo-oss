"""AWB stock management: station ranges, allocation, serial claiming."""
from sqlalchemy import text

from app.models import AwbStockRange
from app.services.awb_number import KNOWN_AIRLINE_PREFIXES, check_digit


class StockError(Exception):
    pass


def create_range(db, prefix, start_serial, end_serial, station, agent_name=None):
    if prefix not in KNOWN_AIRLINE_PREFIXES:
        raise ValueError(f"Unknown airline prefix {prefix!r}")
    start_serial, end_serial = int(start_serial), int(end_serial)
    if end_serial < start_serial:
        raise ValueError("end_serial < start_serial")
    overlap = (
        db.query(AwbStockRange)
        .filter(
            AwbStockRange.prefix == prefix,
            AwbStockRange.start_serial <= end_serial,
            AwbStockRange.end_serial >= start_serial,
        )
        .first()
    )
    if overlap:
        raise StockError(f"Range overlaps existing range id={overlap.id}")
    r = AwbStockRange(
        prefix=prefix, start_serial=start_serial, end_serial=end_serial,
        next_serial=start_serial, station=station, agent_name=agent_name,
    )
    db.add(r)
    db.commit()
    return r


def allocate_range(db, range_id, station, agent_name=None):
    r = db.query(AwbStockRange).get(range_id)
    if not r:
        raise StockError("range not found")
    r.station = station
    r.agent_name = agent_name
    db.commit()
    return r


def quarantine(db, range_id):
    r = db.query(AwbStockRange).get(range_id)
    if not r:
        raise StockError("range not found")
    r.status = "QUARANTINED"
    db.commit()
    return r


def pick_range(db, station):
    return (
        db.query(AwbStockRange)
        .filter_by(station=station, status="AVAILABLE")
        .order_by(AwbStockRange.id)
        .first()
    )


def claim_serial(db, station):
    """v1 claim: read next_serial then increment (two separate statements —
    pentest found duplicate issuance under concurrency; the hardening pass
    replaces this with a single atomic UPDATE ... RETURNING)."""
    r = pick_range(db, station)
    if not r:
        raise StockError(f"no stock range allocated to station {station}")
    if r.next_serial > r.end_serial:
        r.status = "EXHAUSTED"
        db.commit()
        raise StockError(f"stock range {r.id} exhausted")
    serial = r.next_serial
    r.next_serial = serial + 1
    db.flush()
    return r, serial


def atomic_claim_serial(db, station):
    """Hardened claim: one atomic UPDATE ... RETURNING so two writers can never
    read the same serial (SQLite + WAL serializes the row write)."""
    res = db.execute(
        text(
            "UPDATE awb_stock_ranges SET next_serial = next_serial + 1 "
            "WHERE id = (SELECT id FROM awb_stock_ranges "
            "  WHERE station = :st AND status = 'AVAILABLE' AND next_serial <= end_serial "
            "  ORDER BY id LIMIT 1) "
            "RETURNING id, prefix, next_serial - 1 AS serial"
        ),
        {"st": station},
    ).first()
    if not res:
        raise StockError(f"no available stock serial for station {station}")
    return {"range_id": res[0], "prefix": res[1], "serial": int(res[2])}


def peek_next(db, station):
    r = pick_range(db, station)
    if not r:
        raise StockError(f"no stock range allocated to station {station}")
    return {"range_id": r.id, "prefix": r.prefix, "next_serial": r.next_serial,
            "check_digit": check_digit(r.next_serial), "remaining": r.end_serial - r.next_serial + 1}

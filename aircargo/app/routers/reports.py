"""Reports router — bookings, revenue, stock utilization, pipeline, DLV, compliance.
v1 note: bookings report interpolates `sort`/`station` straight into SQL and the
CSV export serves files by path join — both pentest findings, hardened later."""
import csv
import io
import os

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, AwbStockRange, FlightBooking, SecurityFiling, Shipment

router = APIRouter(tags=["reports"])

CACHE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "reports", "cache"))

# FIX A1 (CWE-89): the sort column is whitelisted and the station filter is a
# bound parameter — user input can never become SQL syntax.
SORT_COLUMNS = {"id", "awb_no", "station", "origin", "destination", "status",
                "gross_weight", "chargeable_weight", "total_amount"}


def _rows_bookings(db, station, sort, limit, offset):
    sort = sort if sort in SORT_COLUMNS else "id"
    where = ""
    params = {"l": limit, "o": offset}
    if station:
        where = "WHERE station = :st"
        params["st"] = station
    sql = text(f"SELECT awb_no, origin, destination, station, status, gross_weight, "
               f"chargeable_weight, total_amount, currency FROM awbs {where} "
               f"ORDER BY {sort} LIMIT :l OFFSET :o")
    return [dict(r._mapping) for r in db.execute(sql, params)]


def _build(db, name):
    if name == "bookings":
        return [{"awb_no": a.awb_no, "origin": a.origin, "destination": a.destination,
                 "station": a.station, "status": a.status, "gross_weight": a.gross_weight,
                 "chargeable_weight": a.chargeable_weight, "total_amount": a.total_amount,
                 "currency": a.currency} for a in db.query(Awb).order_by(Awb.id).limit(500)]
    if name == "revenue":
        rows = {}
        for a in db.query(Awb).all():
            r = rows.setdefault(a.station, {"station": a.station, "awbs": 0, "revenue": 0.0,
                                            "currency": a.currency})
            r["awbs"] += 1
            r["revenue"] = round(r["revenue"] + a.total_amount, 2)
        return list(rows.values())
    if name == "stock_utilization":
        return [{"id": r.id, "prefix": r.prefix, "station": r.station, "status": r.status,
                 "used": r.next_serial - r.start_serial,
                 "remaining": max(r.end_serial - r.next_serial + 1, 0),
                 "utilization": round((r.next_serial - r.start_serial) /
                                      max(r.end_serial - r.start_serial + 1, 1) * 100, 1)}
                for r in db.query(AwbStockRange).all()]
    if name == "pipeline":
        rows = {}
        for s in db.query(Shipment).all():
            rows[s.status] = rows.get(s.status, 0) + 1
        return [{"status": k, "count": v} for k, v in sorted(rows.items())]
    if name == "dlv_performance":
        total = db.query(Shipment).count()
        dlv = db.query(Shipment).filter_by(status="DLV").count()
        return [{"metric": "deliveries", "value": dlv}, {"metric": "in_pipeline", "value": total - dlv},
                {"metric": "delivery_rate_pct", "value": round(dlv / max(total, 1) * 100, 1)}]
    if name == "compliance":
        rows = {}
        for f in db.query(SecurityFiling).all():
            k = (f.regime, f.status)
            rows[k] = rows.get(k, 0) + 1
        return [{"regime": k[0], "status": k[1], "count": v} for k, v in sorted(rows.items())]
    return None


@router.get("/reports/export")
def export(file: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    """FIX A8 (CWE-22): only `[a-z_]+.csv` names are accepted, must resolve
    inside CACHE_DIR — traversal is impossible."""
    import re

    if not re.fullmatch(r"[a-z_]+\.csv", file or ""):
        raise HTTPException(status_code=400, detail="invalid file name")
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.abspath(os.path.join(CACHE_DIR, file))
    if os.path.dirname(path) != CACHE_DIR:
        raise HTTPException(status_code=400, detail="invalid path")
    if not os.path.exists(path):
        name = file.replace(".csv", "")
        rows = _build(db, name)
        if rows is None:
            raise HTTPException(status_code=404, detail=f"unknown report {name}")
        buf = io.StringIO()
        if rows:
            w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
        else:
            buf.write("message\nno data in period\n")
        with open(path, "w") as f:
            f.write(buf.getvalue())
    return FileResponse(path, media_type="text/csv", filename=os.path.basename(file))


@router.get("/reports/{name}")
def report(name: str, station: str = None, sort: str = "id", limit: int = 50, offset: int = 0,
           user=Depends(get_current_user), db: Session = Depends(get_db)):
    if name == "bookings":
        return {"name": name, "rows": _rows_bookings(db, station, sort, min(limit, 500), offset)}
    rows = _build(db, name)
    if rows is None:
        raise HTTPException(status_code=404, detail=f"unknown report {name}")
    return {"name": name, "rows": rows[: min(limit, 500)]}

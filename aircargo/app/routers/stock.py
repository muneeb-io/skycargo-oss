"""Stock router — ranges, allocation, quarantine, peek next serial."""
"""Stock router — ranges, allocation, quarantine, peek next serial."""
from fastapi import APIRouter, Body, Depends, HTTPException, Header
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import AwbStockRange
from app.services import audit, stock
from app.services.awb_number import check_digit

router = APIRouter(tags=["stock"])


def _r(r: AwbStockRange):
    return {"id": r.id, "prefix": r.prefix, "start_serial": r.start_serial, "end_serial": r.end_serial,
            "next_serial": r.next_serial, "station": r.station, "agent_name": r.agent_name,
            "status": r.status, "used": r.next_serial - r.start_serial,
            "remaining": max(r.end_serial - r.next_serial + 1, 0)}


@router.post("/stock/ranges", status_code=201)
def create_range(payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
                 db: Session = Depends(get_db)):
    try:
        r = stock.create_range(db, str(payload.get("prefix", "176")), payload.get("start_serial"),
                               payload.get("end_serial"), str(payload.get("station", "")).upper()[:3],
                               payload.get("agent_name"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except stock.StockError as e:
        raise HTTPException(status_code=409, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.RANGE.CREATE", "STOCK_RANGE", str(r.id),
                 after={"prefix": r.prefix, "start": r.start_serial, "end": r.end_serial, "station": r.station})
    db.commit()
    return _r(r)


@router.get("/stock/ranges")
def list_ranges(station: str = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.query(AwbStockRange).order_by(AwbStockRange.id)
    if station:
        q = q.filter_by(station=station.upper()[:3])
    return [_r(r) for r in q.all()]


@router.post("/stock/allocate")
def allocate(payload: dict = Body(...), idempotency_key: str = Header(default=None, alias="Idempotency-Key"),
             user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    # FIX A9 (CWE-406): allocation is idempotent — replays return the stored
    # response instead of re-assigning the range.
    from app.services import idempotency

    row, rh = idempotency.replay_or_begin(db, idempotency_key, "POST /stock/allocate", payload)
    if row:
        return JSONResponse(status_code=row.response_status, content=row.response_json,
                            headers={"Idempotent-Replay": "true"})
    try:
        r = stock.allocate_range(db, payload.get("range_id"), str(payload.get("station", "")).upper()[:3],
                                 payload.get("agent_name"))
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.ALLOCATE", "STOCK_RANGE", str(r.id),
                 after={"station": r.station, "agent": r.agent_name})
    db.commit()
    body = _r(r)
    idempotency.store(db, idempotency_key, "POST /stock/allocate", rh, 200, body)
    return body


@router.post("/stock/{range_id}/quarantine")
def quarantine(range_id: int, user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    try:
        r = stock.quarantine(db, range_id)
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.QUARANTINE", "STOCK_RANGE", str(range_id))
    db.commit()
    return _r(r)


@router.get("/stock/next")
def peek(station: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return stock.peek_next(db, station.upper()[:3])
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))

from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import AwbStockRange
from app.services import audit, stock
from app.services.awb_number import check_digit

router = APIRouter(tags=["stock"])


def _r(r: AwbStockRange):
    return {"id": r.id, "prefix": r.prefix, "start_serial": r.start_serial, "end_serial": r.end_serial,
            "next_serial": r.next_serial, "station": r.station, "agent_name": r.agent_name,
            "status": r.status, "used": r.next_serial - r.start_serial,
            "remaining": max(r.end_serial - r.next_serial + 1, 0)}


@router.post("/stock/ranges", status_code=201)
def create_range(payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
                 db: Session = Depends(get_db)):
    try:
        r = stock.create_range(db, str(payload.get("prefix", "176")), payload.get("start_serial"),
                               payload.get("end_serial"), str(payload.get("station", "")).upper()[:3],
                               payload.get("agent_name"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except stock.StockError as e:
        raise HTTPException(status_code=409, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.RANGE.CREATE", "STOCK_RANGE", str(r.id),
                 after={"prefix": r.prefix, "start": r.start_serial, "end": r.end_serial, "station": r.station})
    db.commit()
    return _r(r)


@router.get("/stock/ranges")
def list_ranges(station: str = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.query(AwbStockRange).order_by(AwbStockRange.id)
    if station:
        q = q.filter_by(station=station.upper()[:3])
    return [_r(r) for r in q.all()]


@router.post("/stock/allocate")
def allocate(payload: dict = Body(...), idempotency_key: str = Header(default=None, alias="Idempotency-Key"),
             user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    # FIX A9 (CWE-406): allocation is idempotent — replays return the stored
    # response instead of re-assigning the range.
    from app.services import idempotency

    row, rh = idempotency.replay_or_begin(db, idempotency_key, "POST /stock/allocate", payload)
    if row:
        return JSONResponse(status_code=row.response_status, content=row.response_json,
                            headers={"Idempotent-Replay": "true"})
    try:
        r = stock.allocate_range(db, payload.get("range_id"), str(payload.get("station", "")).upper()[:3],
                                 payload.get("agent_name"))
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.ALLOCATE", "STOCK_RANGE", str(r.id),
                 after={"station": r.station, "agent": r.agent_name})
    db.commit()
    body = _r(r)
    idempotency.store(db, idempotency_key, "POST /stock/allocate", rh, 200, body)
    return body


@router.post("/stock/{range_id}/quarantine")
def quarantine(range_id: int, user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    try:
        r = stock.quarantine(db, range_id)
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audit.record(db, user.username, user.role, "STOCK.QUARANTINE", "STOCK_RANGE", str(range_id))
    db.commit()
    return _r(r)


@router.get("/stock/next")
def peek(station: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return stock.peek_next(db, station.upper()[:3])
    except stock.StockError as e:
        raise HTTPException(status_code=404, detail=str(e))

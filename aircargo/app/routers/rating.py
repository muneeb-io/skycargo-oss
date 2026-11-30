"""Rating router — quotes, lane rules management."""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import RatingRule
from app.services import audit
from app.services.rating import quote

router = APIRouter(tags=["rating"])


def _rules(db, origin, dest):
    rows = db.query(RatingRule).filter_by(origin=origin, destination=dest).all()
    out = {"M": None, "N": None, "Q": []}
    for r in rows:
        if r.rate_type == "M":
            out["M"] = r.rate
        elif r.rate_type == "N":
            out["N"] = r.rate
        elif r.rate_type == "Q":
            out["Q"].append((r.breakpoint, r.rate))
    return out


@router.post("/rating/quote")
def rate_quote(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    origin = str(payload.get("origin", "")).upper()[:3]
    dest = str(payload.get("destination", "")).upper()[:3]
    lines = payload.get("lines") or []
    if not lines:
        raise HTTPException(status_code=422, detail="lines required")
    rules = _rules(db, origin, dest)
    if rules["M"] is None:
        rules = {"M": 150.0, "N": 4.0, "Q": [(45, 3.7), (100, 3.35), (300, 3.0), (500, 2.8)]}
    return quote(lines, rules)


@router.get("/rating/rules")
def get_rules(origin: str, destination: str, user=Depends(get_current_user),
              db: Session = Depends(get_db)):
    rows = db.query(RatingRule).filter_by(origin=origin.upper()[:3],
                                          destination=destination.upper()[:3]).all()
    return [{"rate_type": r.rate_type, "breakpoint": r.breakpoint, "rate": r.rate,
             "currency": r.currency} for r in rows]


@router.post("/rating/rules", status_code=201)
def add_rule(payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
             db: Session = Depends(get_db)):
    r = RatingRule(origin=str(payload["origin"]).upper()[:3],
                   destination=str(payload["destination"]).upper()[:3],
                   rate_type=str(payload["rate_type"])[:2].upper(),
                   breakpoint=payload.get("breakpoint"), rate=float(payload["rate"]),
                   currency=str(payload.get("currency", "USD"))[:3].upper())
    db.add(r)
    audit.record(db, user.username, user.role, "RATING.RULE.ADD", "LANE",
                 f"{r.origin}-{r.destination}", after=payload)
    db.commit()
    return {"id": r.id}

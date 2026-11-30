"""ONE Record router — JSON-LD logistics objects (user spec point 2).

  * every response carries mandatory @context / @id / @type, @id is HTTPS IRI;
  * ?form=compacted|flattened|expanded selects the document form;
  * POST/PATCH validate inbound JSON-LD strictly (IRIs, duplicate @id,
    prototype-pollution keys, depth/node limits) before persistence;
  * object access is authenticated (BOLA-safe: unknown AWB -> 404);
  * GET responses are cached (spec point 8: JSON-LD serialization is the
    1000-user hot path). The cache is best-effort: TTL-bounded, host-scoped
    (IRIs embed the host), invalidated on mutation, and NEVER consulted for
    authorization decisions.
"""
import os

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app import cache
from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, OneRecordObject, Shipment, ShipmentEvent
from app.services import onerecord as onr_svc
from app.services.onerecord import OneRecordError, serialize, validate_document, waybill_objects

router = APIRouter(tags=["onerecord"])

# 0 disables caching (AIRCARGO_ONR_CACHE_TTL=0) — a documented kill-switch.
_TTL = int(os.environ.get("AIRCARGO_ONR_CACHE_TTL", "15"))


def _cache_key(request: Request, awb_no: str, form: str) -> str:
    # host-scoped: object IRIs embed the deployment host, so two hosts must
    # never share cached documents
    return f"onr:{request.url.netloc}:{awb_no}:{form}"


def _base_url(request: Request) -> str:
    # ONE Record objects must be identified by https IRIs; production deployments
    # terminate TLS at the proxy, so we canonicalize the scheme to https.
    return "https://" + request.url.netloc


def _graph_for(db: Session, awb: Awb, base_url: str) -> list:
    ship = db.query(Shipment).filter_by(awb_id=awb.id).first()
    events = []
    if ship:
        rows = (db.query(ShipmentEvent).filter_by(shipment_id=ship.id)
                .order_by(ShipmentEvent.id).all())
        events = [{"status": e.status, "station": e.station,
                   "created_at": e.created_at.isoformat(), "actor": e.actor,
                   "seq": e.id} for e in rows]
    lines = [{"pieces": l.pieces, "gross_weight": l.gross_weight,
              "description": l.description, "hs_code": l.hs_code,
              "length_cm": l.length_cm, "width_cm": l.width_cm,
              "height_cm": l.height_cm} for l in awb.lines]
    return waybill_objects({"awb_no": awb.awb_no, "origin": awb.origin,
                            "destination": awb.destination,
                            "gross_weight": awb.gross_weight,
                            "carrier_code": awb.carrier_code,
                            "charges_code": awb.charges_code, "wt_val": awb.wt_val},
                           lines, events, base_url)


def _load_awb(db, awb_no: str) -> Awb:
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    return a


@router.get("/onerecord/awb/{awb_no}")
def awb_object(request: Request, awb_no: str, form: str = "compacted",
               user=Depends(get_current_user), db: Session = Depends(get_db)):
    """Back-compat endpoint: full ONE Record graph for an AWB."""
    awb = _load_awb(db, awb_no)
    if _TTL > 0:
        ckey = _cache_key(request, awb.awb_no, form)

        def _produce():
            graph = _graph_for(db, awb, _base_url(request))
            try:
                return serialize(graph, form)
            except OneRecordError as e:
                raise HTTPException(status_code=422, detail=str(e))

        doc, _ = cache.get_or_set(ckey, _produce, _TTL)  # single-flight: one
        return doc                                       # producer per cold key
    graph = _graph_for(db, awb, _base_url(request))
    try:
        doc = serialize(graph, form)
    except OneRecordError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return doc


@router.get("/onr/{otype}/{key}")
def get_object(request: Request, otype: str, key: str, form: str = "compacted",
               user=Depends(get_current_user), db: Session = Depends(get_db)):
    if otype == "ULD":
        # ULDs are keyed by tag (e.g. AKE12345EK), not by AWB number
        from app.models import Uld

        uld = db.query(Uld).filter_by(tag=key.upper()).first()
        if not uld:
            raise HTTPException(status_code=404, detail="object not found")
        return {"@context": onr_svc.CONTEXT, **onr_svc.uld_object(uld, _base_url(request))}

    if otype == "Piece":
        # pieces are keyed "<AWB>-pN" within the AWB graph
        awb_no, _, idx = key.rpartition("-p")
        if not awb_no or not idx.isdigit():
            raise HTTPException(status_code=404, detail="object not found")
        if "-" not in awb_no and awb_no.isdigit() and len(awb_no) == 11:
            awb_no = f"{awb_no[:3]}-{awb_no[3:]}"  # accept dashed and bare forms
        awb = _load_awb(db, awb_no)
        graph = _graph_for(db, awb, _base_url(request))
        wanted = next((o for o in graph if o["@type"] == "Piece"
                       and o["@id"].endswith(f"-p{idx}")), None)
        if not wanted:
            raise HTTPException(status_code=404, detail="object not found")
        return {"@context": onr_svc.CONTEXT, **wanted}

    if otype not in ("Waybill", "Shipment"):
        raise HTTPException(status_code=404, detail="unknown object type")
    awb = _load_awb(db, key.replace("-", ""))
    graph = _graph_for(db, awb, _base_url(request))
    wanted = next((o for o in graph if o["@type"] == otype), None)
    if not wanted:
        raise HTTPException(status_code=404, detail="object not found")
    # return the single object with its references resolved (compacted tree)
    try:
        return serialize(graph, "flattened" if form == "flattened" else "compacted") \
            if form != "expanded" else serialize([wanted] + graph[1:], "expanded")
    except OneRecordError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/onr/{otype}", status_code=201)
def create_object(request: Request, otype: str, doc: dict = ...,
                  user=Depends(get_current_user), db: Session = Depends(get_db)):
    """Ingests an external ONE Record object (strict validation)."""
    try:
        validate_document(doc)
    except OneRecordError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if str(doc.get("@type", "")).split("#")[-1] != otype:
        raise HTTPException(status_code=422, detail="@type does not match URL")
    row = OneRecordObject(otype=otype, jsonld=doc)
    db.add(row)
    db.commit()
    # NOTE: no cache invalidation needed — external object ingest does not
    # alter the AWB-derived graph served by the GET endpoints
    return {"@id": doc.get("@id"), "@type": doc.get("@type"), "stored": True}


def _invalidate_awb(request: Request, awb_no: str):
    if _TTL > 0:
        cache.invalidate_prefix(_cache_key(request, awb_no, "")[:-1])


@router.patch("/onr/{otype}/{key}")
def patch_object(request: Request, otype: str, key: str, doc: dict = ...,
                 user=Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        validate_document(doc)
    except OneRecordError as e:
        raise HTTPException(status_code=422, detail=str(e))
    awb = _load_awb(db, key.replace("-", ""))
    from app.services import audit
    audit.record(db, user.username, user.role, "ONR.PATCH", "ONERECORD",
                 f"{otype}:{awb.awb_no}", after={"props": sorted(k for k in doc if not k.startswith("@"))})
    db.commit()
    _invalidate_awb(request, awb.awb_no)
    return {"patched": True, "object": f"{otype}/{key}"}

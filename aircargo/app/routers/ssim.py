"""SSIM schedule endpoints — real file upload (multipart), ftp:// fetch,
export. NO date-range restriction: any season/period length is accepted
(the earlier 14-day cap was removed by explicit user instruction).

SSRF guard on the ftp fetch: only the ftp:// scheme, private/loopback
networks blocked, 10 MB size cap, 20 s timeout.
"""
import csv
import io
import ipaddress
import json
import socket
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import Flight
from app.services import audit, ssim

router = APIRouter(prefix="/flights/ssim", tags=["ssim"])


def _parse_upload(text: str, user, db: Session):
    try:
        parsed = ssim.parse(text)
    except ssim.SsimError as e:
        raise HTTPException(status_code=422, detail=f"SSIM parse failed: {e}")
    result = ssim.upsert(db, parsed, actor=user.username)
    return {"profile": parsed["profile"], "header": parsed["header"],
            "counts": parsed["counts"], "warnings": parsed["warnings"],
            "restriction": parsed["restriction"], **result}


@router.post("/upload")
async def upload_ssim(file: UploadFile, user=Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """TRUE file upload (multipart/form-data) — not copy-paste.
    Accepts .txt/.dat SSIM files up to 10 MB; profile auto-detected."""
    raw = await file.read()
    if len(raw) > ssim.MAX_BYTES:
        raise HTTPException(status_code=413, detail="file exceeds 10 MB limit")
    if not raw:
        raise HTTPException(status_code=422, detail="empty file")
    try:
        text = raw.decode("utf-8", "replace")
    except Exception:
        raise HTTPException(status_code=422, detail="undecodable file")
    return _parse_upload(text, user, db)


@router.post("/fetch")
def fetch_ssim(payload: dict = ..., user=Depends(get_current_user),
               db: Session = Depends(get_db)):
    """Pulls an SSIM file from an ftp:// URL (server-side fetch).
    Only ftp:// is allowed — http/https/file are rejected."""
    url = str(payload.get("url", "")).strip()
    if not url.lower().startswith("ftp://"):
        raise HTTPException(status_code=422, detail="only ftp:// URLs are accepted")
    u = urlparse(url)
    host = u.hostname or ""
    try:  # SSRF guard: resolve and reject private/loopback ranges
        infos = socket.getaddrinfo(host, u.port or 21, proto=socket.IPPROTO_TCP)
    except OSError as e:
        raise HTTPException(status_code=422, detail=f"cannot resolve host: {type(e).__name__}")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise HTTPException(status_code=422, detail="private network hosts are not allowed")
    # CodeQL #11 fix: DNS-rebinding TOCTOU — we validated the resolved IPs but
    # then connected by hostname, so a second DNS answer could point at
    # 127.0.0.1 / 169.254.169.254 (cloud metadata). Pin the FIRST validated
    # address and connect to it directly; also block multicast/unspecified.
    safe_ip = str(ipaddress.ip_address(infos[0][4][0]))
    for info in infos:
        ip2 = ipaddress.ip_address(info[4][0])
        if ip2.is_multicast or ip2 == ipaddress.ip_address("0.0.0.0"):
            raise HTTPException(status_code=422, detail="private network hosts are not allowed")
    pinned = url.replace(f"//{u.netloc}", f"//{safe_ip}", 1)
    try:
        import urllib.request

        req = urllib.request.Request(pinned, headers={"User-Agent": "ACMS-SSIM/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read(ssim.MAX_BYTES + 1)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"ftp fetch failed: {type(e).__name__}")
    if len(raw) > ssim.MAX_BYTES:
        raise HTTPException(status_code=413, detail="file exceeds 10 MB limit")
    return _parse_upload(raw.decode("utf-8", "replace"), user, db)


@router.get("/export")
def export_ssim(format: str = "csv", user=Depends(get_current_user),
                db: Session = Depends(get_db)):
    """Exports all SSIM-sourced flights (incl. availability blocks)."""
    rows = (db.query(Flight).filter(Flight.source == "SSIM")
            .order_by(Flight.flight_no).all())
    if format == "json":
        return {"count": len(rows), "flights": [
            {"flight_no": f.flight_no, "carrier_code": f.carrier_code,
             "origin": f.origin, "destination": f.destination,
             "std": f.std.isoformat(), "sta": f.sta.isoformat(),
             "aircraft_type": f.aircraft_type, "rotation": f.rotation,
             "status": f.status} for f in rows]}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["flight_no", "carrier", "origin", "destination", "std", "sta",
                "aircraft", "rotation", "status"])
    for f in rows:
        w.writerow([f.flight_no, f.carrier_code, f.origin, f.destination,
                    f.std.isoformat(), f.sta.isoformat(), f.aircraft_type or "",
                    f.rotation or "", f.status])
    return Response(content=buf.getvalue(), media_type="text/csv")

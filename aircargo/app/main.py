"""AirCargo One SaaS — BACKEND-ONLY API application factory (production build).

Backend-only guarantee:
  * no HTML/CSS/JS anywhere in this codebase — the former static frontend
    (app/static) and the HTML print router/services were removed by design;
  * no StaticFiles mount, no templates, no HTMLResponse;
  * this service now exposes pure JSON APIs + EDI messaging (Cargo-IMP /
    Cargo-XML / SITA Type B / ONE Record JSON-LD) only.

Hardening carried from the pentest rounds:
  FIX A10: docs/openapi only when AIRCARGO_EXPOSE_DOCS=1 (default off).
  FIX A11: global per-IP sliding-window rate limit (AIRCARGO_RATE_LIMIT_RPM).
  FIX A15: catch-all handler returns a clean 500 — no stack traces, no internals.
  RE-01:   Server header stripped (no framework fingerprinting).
"""
import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.db import init_db
from app.ratelimit import SlidingWindow

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
}


def create_app() -> FastAPI:
    expose_docs = os.environ.get("AIRCARGO_EXPOSE_DOCS") == "1"
    rpm = int(os.environ.get("AIRCARGO_RATE_LIMIT_RPM", "600"))
    app = FastAPI(
        title="AirCargo One SaaS — Backend API",
        description="Backend-only air cargo management: AWB 600a, stock, rating, FSM, "
                    "PLACI/ACI filings, ONE Record JSON-LD, Cargo-IMP/Cargo-XML EDI engine, "
                    "SITA Type B gateway, CASS/ICH, locks, immutable audit.",
        version="2.0.0",
        docs_url="/docs" if expose_docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if expose_docs else None,
    )
    limiter = SlidingWindow(limit=rpm, window_seconds=60)

    @app.middleware("http")
    async def harden(request: Request, call_next):
        ip = request.client.host if request.client else "unknown"
        if not limiter.hit(f"global|{ip}"):
            return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded"},
                                headers={"Retry-After": "30"})
        response = await call_next(request)
        for k, v in SECURITY_HEADERS.items():
            response.headers.setdefault(k, v)
        response.headers.setdefault("X-Request-ID", os.urandom(8).hex())
        # RE-01: no framework fingerprint
        if "server" in response.headers:
            del response.headers["server"]
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError):
        return JSONResponse(status_code=422, content={"detail": "Validation error",
                                                      "errors": str(exc.errors()[:3])})

    @app.exception_handler(StarletteHTTPException)
    async def http_handler(request: Request, exc: StarletteHTTPException):
        return JSONResponse(status_code=exc.status_code,
                            content={"detail": exc.detail if isinstance(exc.detail, (str, dict)) else "error"})

    @app.exception_handler(Exception)
    async def crash_handler(request: Request, exc: Exception):
        # never leak stack traces or SQL to the client; details go to sanitized server log only
        from app.edi.pii import safe_log_exception
        # DB write-lock contention (SQLite dev mode, load-sim finding): surface
        # as a retryable 503 instead of a generic 500 — the outbox queue means
        # no data is lost, clients just back off.
        if exc.__class__.__name__ == "OperationalError":
            safe_log_exception(request, exc)
            return JSONResponse(status_code=503,
                                content={"detail": "Temporary database contention, retry"},
                                headers={"Retry-After": "2"})
        safe_log_exception(request, exc)
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

    from app.seed import seed_demo

    @app.on_event("startup")
    def _startup():
        init_db()
        seed_demo()
        if os.environ.get("AIRCARGO_DISABLE_WORKER") != "1":
            from app.edi.gateway import start_worker
            start_worker()

    @app.get("/healthz", include_in_schema=False)
    def healthz():
        # deliberately minimal: no version, no stack info (error-leakage pentest A-err)
        return {"status": "ok"}

    from app.routers import (admin, awb, auth_router, billing, edi, filings, flights, locks,
                             onerecord, rating, reports, shipments, sita, ssim, stock)

    for r in (auth_router, awb, stock, rating, flights, shipments, locks, filings,
              onerecord, billing, reports, admin, edi, sita, ssim):
        app.include_router(r.router)

    return app


app = create_app()

import logging
import time
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router as api_router
from app.api.hms_routes import hms_router
from app.api.maintenance_routes import maintenance_router
from app.api.gmail_routes import gmail_router
from app.core.config import get_settings

logger = logging.getLogger("wardrelay.api")
if not logger.handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

settings = get_settings()

app = FastAPI(
    title="WardRelay AI API",
    version="1.0.0",
    description="Administrative discharge-readiness and task-coordination API.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list or ["http://localhost:3000"],
    allow_origin_regex=r"^https://wardrelay(-[a-z0-9-]+)?\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID"],
)


@app.middleware("http")
async def request_logging_middleware(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
    request.state.request_id = request_id
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        duration_ms = int((time.perf_counter() - started) * 1000)
        logger.exception("request_id=%s method=%s path=%s status=500 duration_ms=%d", request_id, request.method, request.url.path, duration_ms)
        raise
    duration_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Request-ID"] = request_id
    logger.info(
        "request_id=%s method=%s path=%s status=%d duration_ms=%d",
        request_id,
        request.method,
        request.url.path,
        response.status_code,
        duration_ms,
    )
    return response


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "request_id": request_id},
        headers={"X-Request-ID": request_id},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    logger.exception("Unhandled error request_id=%s path=%s", request_id, request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "detail": f"Internal server error (reference {request_id}).",
            "request_id": request_id,
        },
        headers={"X-Request-ID": request_id},
    )


@app.api_route("/", methods=["GET", "HEAD"])
def root():
    return {"status": "ok", "service": "wardrelay-api", "health": "/health/ready"}


@app.get("/health/live")
def health_live(request: Request):
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    return JSONResponse(
        status_code=200,
        content={"status": "live", "service": "wardrelay-api", "request_id": request_id},
        headers={"Cache-Control": "no-store", "X-Request-ID": request_id},
    )


@app.get("/health/ready")
def health_ready(request: Request):
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    if not settings.supabase_configured:
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "dependencies": {"supabase": "unconfigured"},
                "request_id": request_id,
            },
            headers={"Cache-Control": "no-store", "X-Request-ID": request_id},
        )
    try:
        from app.core.auth import get_supabase_admin

        sb = get_supabase_admin()
        sb.table("hospitals").select("id").limit(1).execute()
    except Exception:
        logger.warning("Readiness check failed request_id=%s dependency=supabase", request_id)
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "dependencies": {"supabase": "unavailable"},
                "request_id": request_id,
            },
            headers={"Cache-Control": "no-store", "X-Request-ID": request_id},
        )

    return JSONResponse(
        status_code=200,
        content={
            "status": "ready",
            "dependencies": {
                "supabase": "ok",
                "gemini": "configured" if settings.gemini_configured else "unconfigured",
            },
            "request_id": request_id,
        },
        headers={"Cache-Control": "no-store", "X-Request-ID": request_id},
    )


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "gemini_configured": settings.gemini_configured,
        "supabase_configured": settings.supabase_configured,
    }


app.include_router(api_router, prefix="/api/v1")
app.include_router(hms_router, prefix="/api/v1/hms", tags=["HMS Multi-Role"])
app.include_router(maintenance_router, prefix="/api/v1/admin/maintenance", tags=["Admin Maintenance"])
app.include_router(gmail_router, prefix="/api/v1/integrations/gmail", tags=["Gmail Integration"])

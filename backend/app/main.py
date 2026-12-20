from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api.routes import router as api_router
from app.core.config import get_settings

settings = get_settings()

app = FastAPI(
    title="WardRelay AI API",
    version="0.1.0",
    description="Administrative discharge-readiness and task-coordination API (synthetic demo data only).",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list or ["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.api_route("/", methods=["GET", "HEAD"])
def root():
    return {"status": "ok", "service": "wardrelay-api", "health": "/health"}


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "demo_mode": settings.demo_mode,
        "mock_ai": settings.mock_ai or not settings.gemini_configured,
        "gemini_configured": settings.gemini_configured,
        "supabase_configured": settings.supabase_configured,
    }


app.include_router(api_router, prefix="/api/v1")

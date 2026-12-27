"""Health check endpoint — verifies connectivity to all dependencies."""

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import PlainTextResponse
from redis.asyncio import Redis
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db, get_storage
from app.core.config import settings
from app.core.storage import StorageService
from app.models.plan import Plan

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check(
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> dict[str, Any]:
    """Check health of all service dependencies.

    Verifies connectivity to:
    - PostgreSQL database
    - MinIO object storage
    - Redis cache/broker
    """
    checks: dict[str, str] = {}

    # Check database
    try:
        await db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as e:
        checks["database"] = f"error: {e}"

    # Check MinIO
    try:
        storage_service.ensure_bucket()
        checks["minio"] = "ok"
    except Exception as e:
        checks["minio"] = f"error: {e}"

    # Check Redis
    redis_client: Redis | None = None
    try:
        redis_client = Redis.from_url(settings.redis_url)
        await redis_client.ping()
        checks["redis"] = "ok"
    except Exception as e:
        checks["redis"] = f"error: {e}"
    finally:
        if redis_client is not None:
            try:
                await redis_client.close()
            except Exception:
                pass

    status = "ok" if all(v == "ok" for v in checks.values()) else "degraded"

    return {"status": status, "checks": checks}


@router.get("/metrics", response_class=PlainTextResponse)
async def metrics(db: AsyncSession = Depends(get_db)) -> str:
    """Plans by status, for Prometheus. Only counts: nothing about anyone's plans."""
    status_column = Plan.processing_status
    rows = await db.execute(select(status_column, func.count()).group_by(status_column))
    counts = dict.fromkeys(("pending", "processing", "completed", "failed"), 0)
    counts.update({status: count for status, count in rows.all()})
    lines = ["# HELP plans Plans by processing status", "# TYPE plans gauge"]
    lines += [f'plans{{status="{status}"}} {count}' for status, count in counts.items()]
    return "\n".join(lines) + "\n"


@router.get("/health/ai")
async def ai_health_check() -> dict[str, Any]:
    """Whether the reading of dimensions with a vision model can be used."""
    configured = bool(settings.openai_api_key) and settings.vision_enabled
    return {
        "status": "ok" if configured else "not_configured",
        "stats": {
            "model": settings.vision_model,
            "daily_budget_usd": settings.vision_daily_budget_usd,
        },
    }

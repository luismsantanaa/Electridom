"""Dependency injection for API routes."""

import secrets
import uuid
from collections.abc import AsyncGenerator

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_session
from app.core.storage import StorageService, storage
from app.models.plan import Plan


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield an async database session."""
    async for session in get_session():
        yield session


def get_storage() -> StorageService:
    """Return the MinIO storage service singleton."""
    return storage


def visible_to(user_id: uuid.UUID) -> ColumnElement[bool]:
    """Plans of the user, and the ones uploaded before plans had an owner."""
    return or_(Plan.owner_id == user_id, Plan.owner_id.is_(None))


def current_user_id(
    x_internal_key: str = Header(default=""),
    x_user_id: str = Header(default=""),
) -> uuid.UUID:
    """User who makes the request, as told by the backend. No one else is trusted."""
    if not secrets.compare_digest(x_internal_key.encode(), settings.plan_service_key.encode()):
        raise HTTPException(status_code=401, detail="Only the backend can call this service")
    try:
        return uuid.UUID(x_user_id)
    except ValueError:
        raise HTTPException(status_code=401, detail="The request does not say its user") from None


async def require_plan_access(
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    db: AsyncSession = Depends(get_db),
) -> None:
    """A plan of someone else answers the same as one that does not exist."""
    raw_id = request.path_params.get("plan_id")
    if raw_id is None:
        return
    try:
        plan_id = uuid.UUID(str(raw_id))
    except ValueError:
        return  # the route itself rejects it
    found = await db.scalar(select(Plan.id).where(Plan.id == plan_id, visible_to(user_id)))
    if found is None:
        raise HTTPException(status_code=404, detail="Plan not found")

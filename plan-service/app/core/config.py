"""Application configuration using pydantic-settings."""

import json
from typing import Annotated

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEVELOPMENT_KEY = "electridom-development-key"


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        # A setting that is no longer used must not stop the service
        extra="ignore",
    )

    # Application
    app_name: str = "plan-service"
    app_env: str = "development"
    debug: bool = True
    log_level: str = "INFO"

    # Server
    host: str = "0.0.0.0"
    port: int = 8000

    # Shared with the backend, the only one allowed to call this service
    plan_service_key: str = DEVELOPMENT_KEY

    # Database (PostgreSQL + PostGIS)
    database_url: str = "postgresql+asyncpg://electridom:electridom@localhost:5432/electridom_plans"
    database_echo: bool = False

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # Celery
    celery_broker_url: str = "redis://localhost:6379/0"
    celery_result_backend: str = "redis://localhost:6379/1"

    # MinIO (S3-compatible storage)
    minio_endpoint: str = "localhost:9000"
    minio_access_key: str = "electridom"
    minio_secret_key: str = "electridom123"
    minio_bucket: str = "plans"
    minio_secure: bool = False

    # Processing
    max_file_size_mb: int = 60
    # NoDecode: allow comma-separated .env values (pdf,dxf) instead of JSON only
    allowed_file_types: Annotated[list[str], NoDecode] = [
        "pdf",
        "dxf",
        "dwg",
        "png",
        "jpg",
        "jpeg",
        "webp",
        "tiff",
    ]
    processing_timeout_seconds: int = 120

    # AI/ML (optional)
    openai_api_key: str | None = None
    # Reads the digits of the dimensions on plan photos, only when the user allows it
    vision_model: str = "gpt-6-luna"
    vision_enabled: bool = True
    vision_daily_budget_usd: float = 1.0
    vision_plan_budget_usd: float = 0.5

    # YOLOv8 detector (optional — requires trained model)
    yolov8_enabled: bool = False
    yolov8_model_path: str = "models/yolov8_spaces.pt"
    yolov8_confidence_threshold: float = 0.5
    yolov8_device: str = "cpu"

    @model_validator(mode="after")
    def require_own_key_in_production(self) -> "Settings":
        """The development key is in the repository, so anyone knows it."""
        if self.app_env == "production" and self.plan_service_key == DEVELOPMENT_KEY:
            raise ValueError("PLAN_SERVICE_KEY must be set in production")
        return self

    @field_validator("allowed_file_types", mode="before")
    @classmethod
    def parse_allowed_file_types(cls, value: object) -> object:
        """Accept JSON lists or comma-separated values from .env (e.g. pdf,dxf)."""
        if isinstance(value, str):
            text = value.strip()
            if not text:
                return ["pdf", "dxf", "dwg", "png", "jpg", "jpeg", "webp", "tiff"]
            if text.startswith("["):
                return json.loads(text)
            return [part.strip() for part in text.split(",") if part.strip()]
        return value


settings = Settings()

import os
import re
from typing import Dict, List, Union
from pydantic import AnyHttpUrl, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    PROJECT_NAME: str = "N.N. SHAH & CO. CA Loan CPV & Document Scrutiny Platform"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    
    # Security
    SECRET_KEY: str = os.getenv("SECRET_KEY", "prod-super-secure-jwt-secret-key-change-in-railway-dashboard-32char")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24  # 24 Hours
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Database
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "sqlite+aiosqlite:///./due_diligence.db"
    )

    @property
    def ASYNC_DATABASE_URL(self) -> str:
        """
        Dynamically convert Railway's 'postgres://' or 'postgresql://' into 'postgresql+asyncpg://'.
        Also handles sslmode parameters for asyncpg compatibility, and supports SQLite fallback.
        """
        url = self.DATABASE_URL
        if not url:
            return "sqlite+aiosqlite:///./due_diligence.db"

        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgresql://") and not url.startswith("postgresql+asyncpg://"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

        # asyncpg does not accept sslmode query parameter directly in the connection string
        # it expects ssl context or separate arguments
        if "sslmode=" in url:
            url = re.sub(r"[?&]sslmode=[^&]+", "", url)
            if "?" in url and url.endswith("?"):
                url = url[:-1]
        return url

    # Redis & Celery
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    
    @property
    def CELERY_BROKER_URL(self) -> str:
        return self.REDIS_URL

    @property
    def CELERY_RESULT_BACKEND(self) -> str:
        return self.REDIS_URL

    # Storage Backend (local, s3, r2)
    STORAGE_TYPE: str = os.getenv("STORAGE_TYPE", "local")
    LOCAL_STORAGE_DIR: str = os.getenv("LOCAL_STORAGE_DIR", "storage_uploads")
    AWS_ACCESS_KEY_ID: str = os.getenv("AWS_ACCESS_KEY_ID", "")
    AWS_SECRET_ACCESS_KEY: str = os.getenv("AWS_SECRET_ACCESS_KEY", "")
    AWS_REGION: str = os.getenv("AWS_REGION", "ap-south-1")
    S3_BUCKET_NAME: str = os.getenv("S3_BUCKET_NAME", "ca-verification-vault")
    S3_ENDPOINT_URL: str = os.getenv("S3_ENDPOINT_URL", "")  # For Cloudflare R2 or MinIO

    # Direct Google Gemini API (Primary when GEMINI_API_KEY is configured — no OpenRouter surcharge)
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    GEMINI_BASE_URL: str = os.getenv(
        "GEMINI_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta/openai",
    )
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    GEMINI_EXTRACTION_MODEL: str = os.getenv("GEMINI_EXTRACTION_MODEL", "gemini-3.5-flash-lite")
    GEMINI_FALLBACK_MODELS: List[str] = [
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.8-flash",
        "gemini-3-flash-preview",
    ]
    RETIRED_GEMINI_DIRECT_MODELS: set = {
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
        "gemini-2.0-flash-001",
    }

    # OpenRouter Gemini Vision (Automatic Secondary Fallback if Direct Google Gemini is unavailable)
    OPENROUTER_API_KEY: str = os.getenv("OPENROUTER_API_KEY", "")
    OPENROUTER_MODEL: str = os.getenv("OPENROUTER_MODEL", "google/gemini-3.5-flash-lite")
    OPENROUTER_BASE_URL: str = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
    # Native high-speed, cost-effective multimodal vision extraction
    OPENROUTER_EXTRACTION_MODEL: str = os.getenv("OPENROUTER_EXTRACTION_MODEL", "google/gemini-3.5-flash-lite")
    # Ordered live fallback vision models if OpenRouter retires or drops a model (HTTP 404)
    OPENROUTER_FALLBACK_MODELS: List[str] = [
        "google/gemini-3.5-flash-lite",
        "google/gemini-3.7-flash",
        "google/gemini-3-flash-preview",
        "google/gemini-2.5-flash-lite",
    ]
    RETIRED_OPENROUTER_MODELS: set = {
        "google/gemini-2.5-flash",
        "google/gemini-2.0-flash-001",
    }

    def get_gemini_direct_models(self, primary: str = "") -> List[str]:
        """Return deduplicated ordered direct Google Gemini vision models, skipping retired 404 IDs."""
        candidates: List[str] = []
        p = (primary or "").strip()
        if p.startswith("google/"):
            p = p[len("google/"):]
        if p and p not in self.RETIRED_GEMINI_DIRECT_MODELS:
            candidates.append(p)
        for m in self.GEMINI_FALLBACK_MODELS:
            if m and m not in candidates and m not in self.RETIRED_GEMINI_DIRECT_MODELS:
                candidates.append(m)
        return candidates or ["gemini-3.5-flash-lite"]

    def get_openrouter_models(self, primary: str = "") -> List[str]:
        """Return deduplicated ordered OpenRouter vision models, skipping retired 404 IDs."""
        candidates: List[str] = []
        p = (primary or "").strip()
        if p and p not in self.RETIRED_OPENROUTER_MODELS:
            candidates.append(p)
        for m in self.OPENROUTER_FALLBACK_MODELS:
            if m and m not in candidates and m not in self.RETIRED_OPENROUTER_MODELS:
                candidates.append(m)
        return candidates or ["google/gemini-3.5-flash-lite"]

    def get_llm_endpoints(
        self,
        primary_gemini: str = "",
        primary_openrouter: str = "",
    ) -> List[Dict[str, str]]:
        """
        Return ordered OpenAI-compatible vision endpoints:
        1. Direct Google Gemini API FIRST whenever GEMINI_API_KEY is configured.
        2. OpenRouter API SECOND as automatic fallback if OPENROUTER_API_KEY is configured.
        """
        endpoints: List[Dict[str, str]] = []
        gemini_key = (self.GEMINI_API_KEY or "").strip()
        if gemini_key:
            gemini_base = (
                self.GEMINI_BASE_URL or "https://generativelanguage.googleapis.com/v1beta/openai"
            ).rstrip("/")
            for model in self.get_gemini_direct_models(primary_gemini or self.GEMINI_EXTRACTION_MODEL):
                endpoints.append({
                    "provider": "Google Gemini Direct",
                    "base_url": gemini_base,
                    "api_key": gemini_key,
                    "model": model,
                })
        openrouter_key = (self.OPENROUTER_API_KEY or "").strip()
        if openrouter_key:
            openrouter_base = (self.OPENROUTER_BASE_URL or "https://openrouter.ai/api/v1").rstrip("/")
            for model in self.get_openrouter_models(primary_openrouter or self.OPENROUTER_EXTRACTION_MODEL):
                endpoints.append({
                    "provider": "OpenRouter",
                    "base_url": openrouter_base,
                    "api_key": openrouter_key,
                    "model": model,
                })
        return endpoints

    # CPV Geofencing Rules
    GEOFENCE_MAX_DISTANCE_METERS: float = 150.0  # Safe harbor limit

    # CA Firm Credentials for Certification
    CA_FIRM_NAME: str = "NAIMISH N. SHAH & CO. CHARTERED ACCOUNTANTS"
    CA_FRN: str = "106829W"
    CA_PARTNER_NAME: str = "CA PRANAV N. SHAH"
    CA_MEMBERSHIP_NO: str = "033747"
    CA_OFFICE_ADDRESS: str = "B/3, Trupti Apartments, 3rd Floor, Navrangpura, Ahmedabad - 380 009"

    # CORS
    BACKEND_CORS_ORIGINS: List[str] = ["*"]


settings = Settings()

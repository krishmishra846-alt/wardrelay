from functools import lru_cache
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_jwks_url: str = ""
    gemini_api_key: str = ""
    gemini_model: str = ""
    cors_origins: str = "http://localhost:3000,https://wardrelay.vercel.app"
    max_upload_mb: int = 10
    frontend_base_url: str = "https://wardrelay.vercel.app"
    backend_base_url: str = "https://wardrelay.onrender.com"
    payment_gateway_configured: bool = False
    # Dedicated Google OAuth & encrypted token storage for Gmail sending ONLY (separate from Patient login)
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = ""
    gmail_token_encryption_key: str = ""
    # Server-side safety guards for Development/Test Factory Reset (fail-closed)
    app_env: str = "production"
    allow_dev_factory_reset: bool = False
    allowed_dev_supabase_ref: str = ""
    bootstrap_admin_user_id: str = ""
    bootstrap_admin_email: str = ""

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def clean_gemini_api_key(self) -> str:
        return self.gemini_api_key.strip()

    @property
    def clean_gemini_model(self) -> str:
        return self.gemini_model.strip()

    @property
    def gemini_configured(self) -> bool:
        return bool(self.clean_gemini_api_key and self.clean_gemini_model)

    @property
    def clean_google_client_id(self) -> str:
        return self.google_client_id.strip()

    @property
    def clean_google_client_secret(self) -> str:
        return self.google_client_secret.strip()

    @property
    def effective_google_redirect_uri(self) -> str:
        explicit = self.google_redirect_uri.strip()
        if explicit:
            return explicit
        base = (self.backend_base_url.strip() or "https://wardrelay.onrender.com").rstrip("/")
        return f"{base}/api/v1/integrations/gmail/callback"

    @property
    def gmail_oauth_configured(self) -> bool:
        return bool(
            self.clean_google_client_id
            and self.clean_google_client_secret
            and self.gmail_token_encryption_key.strip()
        )

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_service_role_key.strip())

    @property
    def supabase_project_ref(self) -> str:
        url = self.supabase_url.strip()
        if "://" in url:
            host = url.split("://", 1)[1].split("/", 1)[0]
            return host.split(".", 1)[0]
        return ""


@lru_cache
def get_settings() -> Settings:
    return Settings()

from typing import Optional
from fastapi import Depends, Header, HTTPException, status
from supabase import Client, create_client
from app.core.config import get_settings
from app.models.schemas import AuthIdentity, DepartmentName, Role, UserContext

_supabase_admin: Optional[Client] = None


def get_supabase_admin() -> Client:
    global _supabase_admin
    settings = get_settings()
    if not settings.supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase backend configuration is missing.",
        )
    if _supabase_admin is None:
        _supabase_admin = create_client(settings.supabase_url, settings.supabase_service_role_key)
    return _supabase_admin


def get_authenticated_identity(
    authorization: Optional[str] = Header(default=None),
) -> AuthIdentity:
    """Verify Supabase JWT server-side and look up active hospital membership."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Provide a valid Bearer token.",
        )

    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Empty authentication token.",
        )

    sb = get_supabase_admin()
    try:
        user_resp = sb.auth.get_user(token)
        sb_user = user_resp.user
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token.",
        )

    if not sb_user or not sb_user.id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user session.",
        )

    email = sb_user.email or ""
    email_verified = bool(getattr(sb_user, "email_confirmed_at", None) or getattr(sb_user, "confirmed_at", None))
    if not email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email verification is required before accessing WardRelay.",
        )

    meta = sb_user.user_metadata or {}
    display_name = (
        meta.get("full_name")
        or meta.get("name")
        or (email.split("@")[0].replace(".", " ").title() if email else "Staff Member")
    )

    mem_res = (
        sb.table("memberships")
        .select("*")
        .eq("user_id", sb_user.id)
        .eq("status", "active")
        .limit(1)
        .execute()
    )
    if mem_res.data:
        m = mem_res.data[0]
        hosp_res = sb.table("hospitals").select("id, name").eq("id", m["hospital_id"]).limit(1).execute()
        hosp_name = hosp_res.data[0]["name"] if hosp_res.data else "Hospital Workspace"
        return AuthIdentity(
            user_id=sb_user.id,
            email=email,
            name=m.get("display_name") or display_name,
            email_verified=True,
            onboarded=True,
            hospital_id=m["hospital_id"],
            hospital_name=hosp_name,
            role=Role(m["role"]),
            department=DepartmentName(m["department"]),
            designation=m.get("designation") or "",
        )

    return AuthIdentity(
        user_id=sb_user.id,
        email=email,
        name=display_name,
        email_verified=True,
        onboarded=False,
    )


def get_current_user(
    identity: AuthIdentity = Depends(get_authenticated_identity),
) -> UserContext:
    """Require both a verified Supabase session AND an active hospital membership."""
    if not identity.onboarded or not identity.hospital_id or not identity.role or not identity.department:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Hospital workspace onboarding or invitation acceptance is required.",
        )
    return UserContext(
        user_id=identity.user_id,
        name=identity.name,
        email=identity.email,
        role=identity.role,
        department=identity.department,
        hospital_id=identity.hospital_id,
        hospital_name=identity.hospital_name or "Hospital Workspace",
        designation=identity.designation,
    )

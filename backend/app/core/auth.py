import hashlib
from datetime import datetime, timezone
from typing import Optional
import httpx
from fastapi import Cookie, Depends, Header, HTTPException, status
from supabase import Client, ClientOptions, create_client
from app.core.config import get_settings
from app.models.schemas import AuthIdentity, DepartmentName, Role, UserContext

DEMO_COOKIE_NAME = "wardrelay_demo_session"
_supabase_admin: Optional[Client] = None

DEMO_ROLE_LABELS = {
    Role.administrator: ("Alex Morgan (Demo)", DepartmentName.coordination),
    Role.ward_coordinator: ("Maya Patil (Demo)", DepartmentName.coordination),
    Role.nurse: ("Ravi Shah (Demo)", DepartmentName.nursing),
    Role.pharmacy: ("Ananya Khan (Demo)", DepartmentName.pharmacy),
    Role.billing: ("Sneha Rao (Demo)", DepartmentName.billing),
    Role.clinician: ("Dr. Vikram Nair (Demo)", DepartmentName.clinician),
}


def hash_demo_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def get_supabase_admin() -> Client:
    global _supabase_admin
    settings = get_settings()
    if not settings.supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase backend configuration is missing.",
        )
    if _supabase_admin is None:
        http_client = httpx.Client(
            http2=False,
            timeout=httpx.Timeout(20.0, connect=10.0),
            limits=httpx.Limits(
                max_keepalive_connections=10,
                max_connections=25,
                keepalive_expiry=15.0,
            ),
        )
        _supabase_admin = create_client(
            settings.supabase_url,
            settings.supabase_service_role_key,
            options=ClientOptions(httpx_client=http_client),
        )
    return _supabase_admin


def get_authenticated_identity(
    authorization: Optional[str] = Header(default=None),
    x_judge_demo_token: Optional[str] = Header(default=None),
    wardrelay_demo_session: Optional[str] = Cookie(default=None),
) -> AuthIdentity:
    """Resolve either a real verified Supabase user OR a validated Judge Demo session.

    Strict isolation:
    - Real Bearer tokens never authenticate against is_demo=true hospitals.
    - Demo tokens never authenticate against is_demo=false real hospitals.
    """
    sb = get_supabase_admin()

    # 1. Real Supabase JWT path
    if authorization and authorization.startswith("Bearer "):
        token = authorization.removeprefix("Bearer ").strip()
        if not token:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Empty authentication token.")

        try:
            user_resp = sb.auth.get_user(token)
            sb_user = user_resp.user
        except Exception:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token.")

        if not sb_user or not sb_user.id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid user session.")

        email = sb_user.email or ""
        email_verified = bool(
            getattr(sb_user, "email_confirmed_at", None) or getattr(sb_user, "confirmed_at", None)
        )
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

        all_mems = (
            sb.table("memberships")
            .select("*")
            .eq("user_id", sb_user.id)
            .execute()
            .data
            or []
        )
        # Prefer active membership on a real (non-demo) hospital
        active_mem = next((m for m in all_mems if m.get("status") == "active"), None)
        if active_mem:
            m = active_mem
            hosp_res = (
                sb.table("hospitals")
                .select("id, name, is_demo")
                .eq("id", m["hospital_id"])
                .eq("is_demo", False)
                .limit(1)
                .execute()
            )
            if hosp_res.data:
                return AuthIdentity(
                    user_id=sb_user.id,
                    email=email,
                    name=m.get("display_name") or display_name,
                    email_verified=True,
                    onboarded=True,
                    is_demo=False,
                    hospital_id=m["hospital_id"],
                    hospital_name=hosp_res.data[0]["name"],
                    role=Role(m["role"]),
                    department=DepartmentName(m["department"]),
                    designation=m.get("designation") or "",
                    can_invite_operational_staff=bool(m.get("can_invite_operational_staff", False)),
                    assigned_ward_id=m.get("assigned_ward_id"),
                    must_change_password=bool(m.get("must_change_password", False)),
                    membership_status="active",
                )

        # Surface exact non-active membership status so the frontend gives accurate guidance
        non_active_mem = next((m for m in all_mems if m.get("status") in ("pending_activation", "disabled")), None)
        if non_active_mem:
            m = non_active_mem
            hosp_res = (
                sb.table("hospitals")
                .select("id, name, is_demo")
                .eq("id", m["hospital_id"])
                .eq("is_demo", False)
                .limit(1)
                .execute()
            )
            if hosp_res.data:
                return AuthIdentity(
                    user_id=sb_user.id,
                    email=email,
                    name=m.get("display_name") or display_name,
                    email_verified=True,
                    onboarded=False,
                    is_demo=False,
                    hospital_id=m["hospital_id"],
                    hospital_name=hosp_res.data[0]["name"],
                    role=Role(m["role"]),
                    department=DepartmentName(m["department"]),
                    designation=m.get("designation") or "",
                    must_change_password=bool(m.get("must_change_password", False)),
                    membership_status=str(m.get("status")),
                )

        # Check if this authenticated Google user is linked to a Patient Portal record
        try:
            pat_res = (
                sb.table("patients")
                .select("id, hospital_id, synthetic_display_name")
                .eq("linked_user_id", sb_user.id)
                .limit(1)
                .execute()
            )
            if pat_res.data:
                p = pat_res.data[0]
                hosp_res = (
                    sb.table("hospitals")
                    .select("id, name, is_demo")
                    .eq("id", p["hospital_id"])
                    .eq("is_demo", False)
                    .limit(1)
                    .execute()
                )
                if hosp_res.data:
                    return AuthIdentity(
                        user_id=sb_user.id,
                        email=email,
                        name=p.get("synthetic_display_name") or display_name,
                        email_verified=True,
                        onboarded=True,
                        is_demo=False,
                        hospital_id=p["hospital_id"],
                        hospital_name=hosp_res.data[0]["name"],
                        role=Role.patient,
                        department=DepartmentName.patient,
                        designation="Patient Portal",
                        linked_patient_id=p["id"],
                        membership_status="active",
                    )
        except Exception:
            pass

        pending_inv_status: Optional[str] = None
        try:
            inv_res = (
                sb.table("invitations")
                .select("status, expires_at")
                .ilike("email", email)
                .order("created_at", desc=True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if inv_res:
                raw_st = str(inv_res[0].get("status") or "")
                exp = inv_res[0].get("expires_at")
                if raw_st == "pending" and exp:
                    exp_dt = datetime.fromisoformat(str(exp).replace("Z", "+00:00"))
                    if exp_dt.tzinfo is None:
                        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                    raw_st = "expired" if exp_dt <= datetime.now(timezone.utc) else "pending"
                pending_inv_status = raw_st or None
        except Exception:
            pass

        # Detect fresh post-wipe bootstrap Administrator so they enter First-Run Setup Wizard immediately.
        is_bootstrap_setup = False
        try:
            settings = get_settings()
            boot_uid = settings.bootstrap_admin_user_id.strip()
            boot_email = settings.bootstrap_admin_email.strip().lower()
            if (boot_uid and sb_user.id == boot_uid) or (boot_email and email.lower() == boot_email):
                real_hosps = sb.table("hospitals").select("id").eq("is_demo", False).limit(1).execute().data or []
                if not real_hosps:
                    is_bootstrap_setup = True
        except Exception:
            pass

        return AuthIdentity(
            user_id=sb_user.id,
            email=email,
            name=display_name,
            email_verified=True,
            onboarded=False,
            is_demo=False,
            pending_invitation_status=pending_inv_status,
            is_bootstrap_setup_required=is_bootstrap_setup,
        )

    # 2. Isolated Judge Demo session path (HttpOnly cookie or explicit header)
    demo_token = wardrelay_demo_session or x_judge_demo_token
    if demo_token:
        token_hash = hash_demo_token(demo_token.strip())
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        ds_res = (
            sb.table("demo_sessions")
            .select("*")
            .eq("session_token_hash", token_hash)
            .eq("revoked", False)
            .gt("expires_at", now_iso)
            .limit(1)
            .execute()
        )
        if not ds_res.data:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Judge demo session expired or invalid.",
            )
        ds = ds_res.data[0]
        hosp_res = (
            sb.table("hospitals")
            .select("id, name, is_demo")
            .eq("id", ds["hospital_id"])
            .eq("is_demo", True)
            .limit(1)
            .execute()
        )
        if not hosp_res.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid demo workspace binding.",
            )

        role = Role(ds["demo_role"])
        demo_name, default_dept = DEMO_ROLE_LABELS.get(role, ("Judge Demo User", DepartmentName.coordination))
        dept = DepartmentName(ds.get("demo_department") or default_dept.value)

        return AuthIdentity(
            user_id=f"demo-{ds['id']}",
            email="judge@demo.wardrelay",
            name=demo_name,
            email_verified=True,
            onboarded=True,
            is_demo=True,
            demo_session_id=ds["id"],
            demo_expires_at=ds["expires_at"],
            hospital_id=ds["hospital_id"],
            hospital_name=hosp_res.data[0]["name"],
            role=role,
            department=dept,
            designation="Interactive Judge Demo",
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required. Sign in or launch an interactive judge demo session.",
    )


def get_current_user(
    identity: AuthIdentity = Depends(get_authenticated_identity),
) -> UserContext:
    """Require either a verified onboarded hospital member OR a validated demo session."""
    if not identity.onboarded or not identity.hospital_id or not identity.role or not identity.department:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Hospital workspace onboarding or invitation acceptance is required.",
        )
    if identity.must_change_password and not identity.is_demo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="MUST_CHANGE_PASSWORD: You must change your temporary password on first login before accessing hospital workflows.",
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
        can_invite_operational_staff=identity.can_invite_operational_staff,
        assigned_ward_id=identity.assigned_ward_id,
        linked_patient_id=identity.linked_patient_id,
        must_change_password=identity.must_change_password,
        is_demo=identity.is_demo,
        demo_session_id=identity.demo_session_id,
    )

from typing import Optional
import jwt
from fastapi import Header, HTTPException, status
from app.core.config import get_settings
from app.models.schemas import DepartmentName, Role, UserContext

DEMO_USERS = {
    Role.administrator: UserContext(
        user_id="demo-admin-01",
        name="Alex Morgan",
        email="alex@northside.demo",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
    Role.ward_coordinator: UserContext(
        user_id="demo-coord-01",
        name="Maya Patil",
        email="maya.patil@northside.demo",
        role=Role.ward_coordinator,
        department=DepartmentName.coordination,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
    Role.nurse: UserContext(
        user_id="demo-nurse-01",
        name="Ravi Shah",
        email="ravi.shah@northside.demo",
        role=Role.nurse,
        department=DepartmentName.nursing,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
    Role.pharmacy: UserContext(
        user_id="demo-pharm-01",
        name="Ananya Khan",
        email="ananya.khan@northside.demo",
        role=Role.pharmacy,
        department=DepartmentName.pharmacy,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
    Role.billing: UserContext(
        user_id="demo-bill-01",
        name="Sneha Rao",
        email="sneha.rao@northside.demo",
        role=Role.billing,
        department=DepartmentName.billing,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
    Role.clinician: UserContext(
        user_id="demo-clin-01",
        name="Dr. Vikram Nair",
        email="vikram.nair@northside.demo",
        role=Role.clinician,
        department=DepartmentName.clinician,
        hospital_id="hosp-northside-01",
        hospital_name="Northside General",
    ),
}


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    x_demo_role: Optional[str] = Header(default=None),
) -> UserContext:
    """Resolve the current user from Supabase JWT when configured, or from demo role header in DEMO_MODE."""
    settings = get_settings()

    if authorization and authorization.startswith("Bearer ") and settings.supabase_jwt_jwks_url:
        token = authorization.removeprefix("Bearer ").strip()
        try:
            jwks_client = jwt.PyJWKClient(settings.supabase_jwt_jwks_url)
            signing_key = jwks_client.get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256", "ES256"],
                audience="authenticated",
            )
            sub = payload.get("sub")
            email = payload.get("email", "staff@northside.demo")
            if not sub:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid authentication token.",
                )
            # In Supabase mode, look up membership server-side; fallback to demo mapping if needed
            for demo_user in DEMO_USERS.values():
                if demo_user.email == email:
                    return demo_user
            return UserContext(
                user_id=sub,
                name=email.split("@")[0].replace(".", " ").title(),
                email=email,
                role=Role.ward_coordinator,
                department=DepartmentName.coordination,
                hospital_id="hosp-northside-01",
                hospital_name="Northside General",
            )
        except HTTPException:
            raise
        except Exception as exc:
            if not settings.demo_mode:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail=f"JWT verification failed: {exc}",
                )

    if not settings.demo_mode:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required when DEMO_MODE is disabled.",
        )

    if x_demo_role:
        try:
            role = Role(x_demo_role.strip().lower())
            return DEMO_USERS[role]
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown demo role '{x_demo_role}'.",
            )

    return DEMO_USERS[Role.administrator]

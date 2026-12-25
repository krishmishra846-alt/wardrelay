from fastapi import HTTPException, status
from app.models.schemas import Role, UserContext

# Exact baseline RBAC matrix from Reference 2 (RBAC Matrix screenshot)
RBAC_MATRIX: dict[str, dict[Role, str]] = {
    "system_settings_users": {
        Role.administrator: "full",
        Role.ward_coordinator: "none",
        Role.nurse: "none",
        Role.clinician: "none",
        Role.pharmacy: "none",
        Role.billing: "none",
        Role.patient: "none",
    },
    "bed_admission_mgmt": {
        Role.administrator: "full",
        Role.ward_coordinator: "full",
        Role.nurse: "view",
        Role.clinician: "view",
        Role.pharmacy: "none",
        Role.billing: "view",
        Role.patient: "none",
    },
    "clinical_notes_diagnosis": {
        Role.administrator: "view",
        Role.ward_coordinator: "none",
        Role.nurse: "view",
        Role.clinician: "full",
        Role.pharmacy: "view",
        Role.billing: "none",
        Role.patient: "view_own",
    },
    "vitals_care_plans": {
        Role.administrator: "view",
        Role.ward_coordinator: "view",
        Role.nurse: "full",
        Role.clinician: "full",
        Role.pharmacy: "none",
        Role.billing: "none",
        Role.patient: "view_own",
    },
    "e_prescriptions": {
        Role.administrator: "view",
        Role.ward_coordinator: "none",
        Role.nurse: "view",
        Role.clinician: "create",
        Role.pharmacy: "dispense",
        Role.billing: "none",
        Role.patient: "view_own",
    },
    "pharmacy_inventory": {
        Role.administrator: "full",
        Role.ward_coordinator: "none",
        Role.nurse: "none",
        Role.clinician: "view",
        Role.pharmacy: "full",
        Role.billing: "none",
        Role.patient: "none",
    },
    "invoices_insurance": {
        Role.administrator: "full",
        Role.ward_coordinator: "none",
        Role.nurse: "none",
        Role.clinician: "none",
        Role.pharmacy: "view",
        Role.billing: "full",
        Role.patient: "view_pay",
    },
    "appointments": {
        Role.administrator: "full",
        Role.ward_coordinator: "full",
        Role.nurse: "view",
        Role.clinician: "view",
        Role.pharmacy: "none",
        Role.billing: "none",
        Role.patient: "book_view",
    },
}

_ACTION_ALLOWED: dict[str, set[str]] = {
    "view": {"full", "view", "view_own", "create", "dispense", "view_pay", "book_view"},
    "full": {"full"},
    "create": {"full", "create", "book_view"},
    "write": {"full", "create"},
    "dispense": {"full", "dispense"},
    "pay": {"full", "view_pay"},
    "book": {"full", "book_view"},
}

OPERATIONAL_INVITE_ROLES = {
    Role.nurse,
    Role.billing,
    Role.pharmacy,
    Role.clinician,
}

ALL_STAFF_ROLES = {
    Role.administrator,
    Role.ward_coordinator,
    Role.nurse,
    Role.billing,
    Role.pharmacy,
    Role.clinician,
}


def get_module_permission(role: Role, module: str) -> str:
    return RBAC_MATRIX.get(module, {}).get(role, "none")


def has_hms_permission(user: UserContext, module: str, action: str = "view") -> bool:
    level = get_module_permission(user.role, module)
    allowed_levels = _ACTION_ALLOWED.get(action, {"full"})
    return level in allowed_levels


def require_hms_permission(user: UserContext, module: str, action: str = "view") -> str:
    level = get_module_permission(user.role, module)
    allowed_levels = _ACTION_ALLOWED.get(action, {"full"})
    if level not in allowed_levels:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{user.role.value}' does not have '{action}' permission for '{module}'.",
        )
    return level


def require_can_invite_role(user: UserContext, target_role: Role) -> None:
    if target_role == Role.patient:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Patients register via the Patient Portal Google OAuth flow, not staff invitations.",
        )
    if user.role == Role.administrator:
        return
    if (
        user.role == Role.ward_coordinator
        and user.can_invite_operational_staff
        and target_role in OPERATIONAL_INVITE_ROLES
    ):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Role '{user.role.value}' is not authorized to invite '{target_role.value}' accounts.",
    )

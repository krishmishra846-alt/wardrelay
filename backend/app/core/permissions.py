from fastapi import HTTPException, status
from app.models.schemas import DepartmentName, Role, UserContext


def require_roles(user: UserContext, allowed: list[Role], action_desc: str) -> None:
    if user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{user.role.value}' is not permitted to {action_desc}.",
        )


def require_case_creation(user: UserContext) -> None:
    require_roles(
        user,
        [Role.administrator, Role.ward_coordinator],
        "create discharge cases",
    )


def require_task_assignment(user: UserContext) -> None:
    require_roles(
        user,
        [Role.administrator, Role.ward_coordinator],
        "assign operational tasks",
    )


def require_task_update(user: UserContext, task_department: DepartmentName) -> None:
    if user.role in (Role.administrator, Role.ward_coordinator):
        return
    role_dept_map = {
        Role.nurse: DepartmentName.nursing,
        Role.pharmacy: DepartmentName.pharmacy,
        Role.billing: DepartmentName.billing,
    }
    allowed_dept = role_dept_map.get(user.role)
    if allowed_dept != task_department:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{user.role.value}' cannot update tasks owned by {task_department.value}.",
        )


def require_checklist_confirmation(user: UserContext, owner_department: DepartmentName) -> None:
    if user.role == Role.administrator:
        return
    if user.role == Role.ward_coordinator and owner_department in (
        DepartmentName.documents,
        DepartmentName.coordination,
    ):
        return
    role_dept_map = {
        Role.nurse: DepartmentName.nursing,
        Role.pharmacy: DepartmentName.pharmacy,
        Role.billing: DepartmentName.billing,
    }
    if role_dept_map.get(user.role) != owner_department:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{user.role.value}' cannot confirm checklist items owned by {owner_department.value}.",
        )


def require_clinician_review(user: UserContext) -> None:
    require_roles(
        user,
        [Role.clinician],
        "acknowledge or return clinician review packets",
    )


def require_admin(user: UserContext, action_desc: str = "manage workspace settings") -> None:
    require_roles(user, [Role.administrator], action_desc)


def require_document_upload(user: UserContext) -> None:
    require_roles(
        user,
        [
            Role.administrator,
            Role.ward_coordinator,
            Role.nurse,
            Role.pharmacy,
            Role.billing,
        ],
        "upload case documents",
    )

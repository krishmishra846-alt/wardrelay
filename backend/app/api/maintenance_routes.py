from fastapi import APIRouter, Depends, HTTPException, status
from app.core.auth import get_current_user, get_supabase_admin
from app.core.permissions import require_admin
from app.models.schemas import FactoryResetExecuteRequest, FactoryResetPreviewRequest, UserContext
from app.services.maintenance import (
    build_factory_reset_preview,
    execute_factory_reset,
    get_migration_audit,
)

maintenance_router = APIRouter()


@maintenance_router.post("/factory-reset/preview")
def factory_reset_preview(
    payload: FactoryResetPreviewRequest = FactoryResetPreviewRequest(),
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "preview development factory reset")
    if user.is_demo:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Maintenance is disabled in Judge Demo sessions.")
    sb = get_supabase_admin()
    try:
        return build_factory_reset_preview(
            sb,
            user.user_id,
            mode=payload.mode,
            current_hospital_id=user.hospital_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@maintenance_router.post("/factory-reset/execute")
def factory_reset_execute(
    payload: FactoryResetExecuteRequest,
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "execute development factory reset")
    if user.is_demo:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Maintenance is disabled in Judge Demo sessions.")
    sb = get_supabase_admin()
    try:
        return execute_factory_reset(
            sb,
            current_admin_id=user.user_id,
            current_hospital_id=user.hospital_id,
            admin_name=user.name,
            confirmation_phrase=payload.confirmation_phrase,
            confirm_acknowledged=payload.confirm_acknowledged,
            include_test_auth_users=payload.include_test_auth_users,
            mode=payload.mode,
            confirm_dev_project=payload.confirm_dev_project,
            confirm_records_deletion=payload.confirm_records_deletion,
            confirm_backup_verified=payload.confirm_backup_verified,
            confirm_remove_staff_and_config=payload.confirm_remove_staff_and_config,
            preview_hash=payload.preview_hash,
            preview_expires_at=payload.preview_expires_at,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except RuntimeError as exc:
        msg = str(exc)
        if msg.startswith(("PREVIEW_STALE:", "RESET_IN_PROGRESS:")):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=msg)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=msg)


@maintenance_router.get("/migration-status")
def migration_status(
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "inspect database migration status")
    return get_migration_audit()

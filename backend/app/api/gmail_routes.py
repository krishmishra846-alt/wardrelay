import logging
import urllib.parse
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.core.auth import get_current_user, get_supabase_admin
from app.core.config import get_settings
from app.core.permissions import require_admin
from app.models.schemas import Role, UserContext
from app.services.gmail_service import (
    STATUS_SENT,
    build_google_oauth_url,
    consume_oauth_state,
    create_oauth_state,
    exchange_code_for_tokens,
    fetch_verified_sender_email,
    get_hospital_gmail_row,
    get_public_gmail_status,
    revoke_gmail_integration,
    save_gmail_connection,
    send_hospital_email,
)

logger = logging.getLogger("wardrelay.gmail_routes")
gmail_router = APIRouter()


class GmailSettingsPatch(BaseModel):
    auto_send_invitations: bool


class GmailTestRequest(BaseModel):
    send_to_connected: bool = False


def _audit(sb, user_hospital_id: str, actor_id: str, actor_name: str, event_type: str, summary: str) -> None:
    try:
        sb.table("audit_events").insert(
            {
                "hospital_id": user_hospital_id,
                "actor_id": actor_id,
                "actor_name": actor_name,
                "actor_role": "administrator",
                "event_type": event_type,
                "summary": summary,
                "is_mock": False,
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        ).execute()
    except Exception:
        pass


@gmail_router.get("/status")
def gmail_status(user: UserContext = Depends(get_current_user)):
    if user.is_demo:
        return {
            "provider": "gmail",
            "connected": False,
            "status": "disconnected",
            "sender_email": None,
            "auto_send_invitations": False,
            "granted_scopes": "",
            "connected_at": None,
            "last_used_at": None,
            "last_error_code": None,
            "oauth_configured": False,
            "redirect_uri": get_settings().effective_google_redirect_uri,
        }
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "view email integration status")
    sb = get_supabase_admin()
    return get_public_gmail_status(sb, user.hospital_id)


@gmail_router.get("/connect")
def gmail_connect(
    return_to: str = Query(default="/admin/settings"),
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "connect Gmail integration")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Gmail integration is disabled in Judge Demo sessions.")
    settings = get_settings()
    if not settings.gmail_oauth_configured:
        raise HTTPException(
            status_code=503,
            detail=(
                "Gmail OAuth is not configured on the backend. Set GOOGLE_CLIENT_ID, "
                "GOOGLE_CLIENT_SECRET, and GMAIL_TOKEN_ENCRYPTION_KEY in Render environment variables."
            ),
        )
    sb = get_supabase_admin()
    state = create_oauth_state(sb, hospital_id=user.hospital_id, user_id=user.user_id, return_to=return_to)
    return {
        "authorization_url": build_google_oauth_url(state),
        "redirect_uri": settings.effective_google_redirect_uri,
    }


@gmail_router.get("/callback")
def gmail_callback(
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
):
    settings = get_settings()
    fe_base = (settings.frontend_base_url or "https://wardrelay.vercel.app").rstrip("/")

    def _redirect(return_to: str, status_flag: str, reason: Optional[str] = None) -> RedirectResponse:
        params = {"tab": "team", "gmail": status_flag}
        if reason:
            params["reason"] = reason
        return RedirectResponse(url=f"{fe_base}{return_to}?{urllib.parse.urlencode(params)}", status_code=302)

    if not state:
        return _redirect("/app/settings", "error", "missing_state")

    sb = get_supabase_admin()
    try:
        state_row = consume_oauth_state(sb, state)
    except ValueError as exc:
        logger.warning("Gmail OAuth state rejected: %s", exc)
        return _redirect("/app/settings", "error", "invalid_or_expired_state")

    return_to = str(state_row.get("return_to") or "/app/settings")
    if error:
        return _redirect(return_to, "error", "access_denied")
    if not code:
        return _redirect(return_to, "error", "missing_code")

    try:
        tokens = exchange_code_for_tokens(code)
        refresh_token = tokens.get("refresh_token")
        if not refresh_token:
            return _redirect(return_to, "error", "missing_refresh_token")
        sender_email = fetch_verified_sender_email(str(tokens["access_token"]))
        save_gmail_connection(
            sb,
            hospital_id=str(state_row["hospital_id"]),
            user_id=str(state_row["user_id"]),
            sender_email=sender_email,
            refresh_token=str(refresh_token),
            granted_scopes=str(tokens.get("scope") or ""),
        )
        _audit(
            sb,
            str(state_row["hospital_id"]),
            str(state_row["user_id"]),
            sender_email,
            "gmail_connected",
            f"Authorized Gmail sending account connected ({sender_email})",
        )
        return _redirect(return_to, "connected")
    except PermissionError:
        return _redirect(return_to, "error", "permission_denied")
    except Exception:
        logger.warning("Gmail OAuth callback exchange failed")
        return _redirect(return_to, "error", "oauth_exchange_failed")


@gmail_router.patch("/settings")
def gmail_update_settings(
    payload: GmailSettingsPatch,
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "configure automatic Gmail invitations")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Gmail integration is disabled in Judge Demo sessions.")
    sb = get_supabase_admin()
    row = get_hospital_gmail_row(sb, user.hospital_id)
    if payload.auto_send_invitations and (not row or row.get("status") != "connected"):
        raise HTTPException(
            status_code=400,
            detail="Connect an authorised Gmail account before enabling automatic staff invitations.",
        )
    if row:
        sb.table("mail_integrations").update(
            {
                "auto_send_invitations": payload.auto_send_invitations,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", row["id"]).execute()
    return get_public_gmail_status(sb, user.hospital_id)


@gmail_router.post("/disconnect")
def gmail_disconnect(user: UserContext = Depends(get_current_user)):
    require_admin(user, "disconnect Gmail integration")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Gmail integration is disabled in Judge Demo sessions.")
    sb = get_supabase_admin()
    prev = get_hospital_gmail_row(sb, user.hospital_id)
    status = revoke_gmail_integration(sb, user.hospital_id)
    _audit(
        sb,
        user.hospital_id,
        user.user_id,
        user.name,
        "gmail_disconnected",
        f"Disconnected Gmail sending integration ({prev.get('sender_email') if prev else 'none'})",
    )
    return status


@gmail_router.post("/test")
def gmail_send_test(
    payload: GmailTestRequest,
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "send Gmail integration test email")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Gmail integration is disabled in Judge Demo sessions.")
    sb = get_supabase_admin()
    row = get_hospital_gmail_row(sb, user.hospital_id)
    if not row or row.get("status") != "connected" or not row.get("sender_email"):
        raise HTTPException(
            status_code=400,
            detail="Gmail is not connected. Connect an authorised account before sending a test email.",
        )
    recipient = str(row["sender_email"]) if payload.send_to_connected else user.email
    subject = f"WardRelay AI — Gmail Self-Test ({user.hospital_name})"
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    text_body = (
        f"Hello {user.name},\n\n"
        f"This is a controlled self-test email from {user.hospital_name} on WardRelay AI.\n"
        f"Sending Account: {row['sender_email']}\n"
        f"Sent At: {now_str}\n\n"
        "No credentials or patient records are included in this message.\n"
    )
    html_body = (
        f"<div style=\"font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #E3ECE9;border-radius:16px;\">"
        f"<div style=\"background:#147D78;color:#fff;padding:16px 20px;border-radius:12px;font-weight:700;font-size:16px;\">WardRelay AI — Gmail Self-Test</div>"
        f"<p style=\"color:#192F36;font-size:14px;margin-top:20px;\">Hello {user.name},</p>"
        f"<p style=\"color:#4A5D63;font-size:14px;\">Gmail API accepted this controlled test message for <strong>{user.hospital_name}</strong>.</p>"
        f"<div style=\"background:#E7F4F0;padding:12px 16px;border-radius:10px;font-size:13px;color:#105F5B;\">"
        f"<div><strong>Sending Account:</strong> {row['sender_email']}</div>"
        f"<div><strong>Sent At:</strong> {now_str}</div>"
        f"</div>"
        f"<p style=\"color:#718389;font-size:12px;margin-top:16px;\">Note: Gmail API acceptance does not confirm inbox delivery or read status.</p>"
        f"</div>"
    )

    result = send_hospital_email(
        sb,
        hospital_id=user.hospital_id,
        recipient_email=recipient,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        sb.table("invitation_email_outbox").insert(
            {
                "hospital_id": user.hospital_id,
                "idempotency_key": f"test-{uuid.uuid4().hex}",
                "kind": "test_email",
                "recipient_email": recipient,
                "recipient_role": user.role.value,
                "recipient_department": user.department.value,
                "created_by": user.user_id,
                "created_by_name": user.name,
                "sender_email": result.get("sender_email"),
                "subject": subject,
                "status": result["status"],
                "attempt_count": 1,
                "gmail_message_id": result.get("gmail_message_id"),
                "last_error_code": result.get("error_code"),
                "last_error_message": result.get("error_message"),
                "sent_at": now_iso if result["status"] == STATUS_SENT else None,
                "updated_at": now_iso,
            }
        ).execute()
    except Exception:
        pass

    _audit(
        sb,
        user.hospital_id,
        user.user_id,
        user.name,
        "gmail_test_email_sent" if result["status"] == STATUS_SENT else "gmail_test_email_failed",
        f"Controlled Gmail self-test to {recipient}: {result['status']}",
    )
    return {
        "recipient_email": recipient,
        **result,
        "sent_at": now_iso if result["status"] == STATUS_SENT else None,
    }

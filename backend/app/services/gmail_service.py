import base64
import binascii
import hashlib
import logging
import os
import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Optional

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

logger = logging.getLogger("wardrelay.gmail_service")

# Minimal Gmail sending permission + verified identity email only.
# NEVER request inbox reading, deletion, full mailbox, or Drive scopes.
GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send"
GMAIL_SCOPES = f"{GMAIL_SEND_SCOPE} openid email"

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"

# Explicit delivery statuses (never claim Delivered or Read).
STATUS_SENT = "SENT"
STATUS_FAILED = "FAILED"
STATUS_NOT_CONFIGURED = "NOT_CONFIGURED"
STATUS_REAUTH_REQUIRED = "REAUTH_REQUIRED"
STATUS_PENDING = "PENDING"

TOKEN_ENCRYPTION_VERSION = "v1"
OAUTH_STATE_TTL_MINUTES = 10


def _decode_encryption_key(key_material: str) -> bytes:
    raw = (key_material or "").strip()
    if not raw:
        raise ValueError("GMAIL_TOKEN_ENCRYPTION_KEY is not configured.")
    # Accept 64-char hex key
    if len(raw) == 64:
        try:
            key = binascii.unhexlify(raw)
            if len(key) == 32:
                return key
        except (ValueError, binascii.Error):
            pass
    # Accept base64/base64url 32-byte key (with or without padding)
    padded = raw + "=" * (-len(raw) % 4)
    try:
        key = base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception as exc:
        raise ValueError("GMAIL_TOKEN_ENCRYPTION_KEY must be a valid 32-byte base64url or 64-char hex key.") from exc
    if len(key) != 32:
        raise ValueError("GMAIL_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes for AES-256-GCM.")
    return key


def encrypt_refresh_token(plaintext: str, key_material: Optional[str] = None) -> str:
    """Encrypt a refresh token using AES-256-GCM with a random 12-byte nonce."""
    if not plaintext:
        raise ValueError("Cannot encrypt an empty token.")
    settings = get_settings()
    key = _decode_encryption_key(key_material if key_material is not None else settings.gmail_token_encryption_key)
    nonce = os.urandom(12)
    aesgcm = AESGCM(key)
    ct = aesgcm.encrypt(nonce, plaintext.encode("utf-8"), None)
    blob = base64.urlsafe_b64encode(nonce + ct).decode("ascii")
    return f"{TOKEN_ENCRYPTION_VERSION}:{blob}"


def decrypt_refresh_token(ciphertext: str, key_material: Optional[str] = None) -> str:
    """Decrypt an AES-256-GCM encrypted refresh token."""
    if not ciphertext or ":" not in ciphertext:
        raise ValueError("Invalid encrypted token format.")
    version, blob = ciphertext.split(":", 1)
    if version != TOKEN_ENCRYPTION_VERSION:
        raise ValueError(f"Unsupported token encryption version: {version}")
    settings = get_settings()
    key = _decode_encryption_key(key_material if key_material is not None else settings.gmail_token_encryption_key)
    padded = blob + "=" * (-len(blob) % 4)
    raw = base64.urlsafe_b64decode(padded.encode("ascii"))
    if len(raw) < 13:
        raise ValueError("Corrupted encrypted token payload.")
    nonce, ct = raw[:12], raw[12:]
    aesgcm = AESGCM(key)
    return aesgcm.decrypt(nonce, ct, None).decode("utf-8")


def _hash_state(raw_state: str) -> str:
    return hashlib.sha256(raw_state.encode("utf-8")).hexdigest()


def create_oauth_state(sb, *, hospital_id: str, user_id: str, return_to: str = "/app/settings") -> str:
    """Create and persist a short-lived, single-use CSRF state (stored hashed)."""
    safe_return = return_to if (return_to.startswith("/") and not return_to.startswith("//")) else "/app/settings"
    raw_state = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=OAUTH_STATE_TTL_MINUTES)).isoformat()
    sb.table("oauth_states").insert(
        {
            "state_hash": _hash_state(raw_state),
            "hospital_id": hospital_id,
            "user_id": user_id,
            "return_to": safe_return,
            "expires_at": expires_at,
        }
    ).execute()
    return raw_state


def consume_oauth_state(sb, raw_state: str) -> dict:
    """Validate and atomically consume a single-use OAuth state."""
    if not raw_state or len(raw_state.strip()) < 16:
        raise ValueError("Invalid OAuth state parameter.")
    state_hash = _hash_state(raw_state.strip())
    res = sb.table("oauth_states").select("*").eq("state_hash", state_hash).limit(1).execute()
    if not res.data:
        raise ValueError("OAuth state not found or already invalid.")
    row = res.data[0]
    if row.get("consumed_at"):
        raise ValueError("OAuth state has already been used.")
    expires_raw = row.get("expires_at")
    if not expires_raw:
        raise ValueError("OAuth state expiry missing.")
    exp_dt = datetime.fromisoformat(str(expires_raw).replace("Z", "+00:00"))
    if exp_dt.tzinfo is None:
        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
    if exp_dt <= datetime.now(timezone.utc):
        raise ValueError("OAuth state has expired. Please try connecting Gmail again.")

    now_iso = datetime.now(timezone.utc).isoformat()
    sb.table("oauth_states").update({"consumed_at": now_iso}).eq("state_hash", state_hash).execute()
    return row


def build_google_oauth_url(state: str) -> str:
    """Build Google OAuth 2.0 authorization URL for send-only Gmail integration."""
    settings = get_settings()
    if not settings.gmail_oauth_configured:
        raise RuntimeError("Gmail OAuth is not configured on the backend.")
    params = {
        "client_id": settings.clean_google_client_id,
        "redirect_uri": settings.effective_google_redirect_uri,
        "response_type": "code",
        "scope": GMAIL_SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "false",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


def _get_http(http_client: Optional[httpx.Client]) -> tuple[httpx.Client, bool]:
    if http_client is not None:
        return http_client, False
    return httpx.Client(timeout=15.0), True


def exchange_code_for_tokens(code: str, http_client: Optional[httpx.Client] = None) -> dict:
    """Exchange OAuth authorization code for tokens (NEVER logs code or tokens)."""
    settings = get_settings()
    client, owns = _get_http(http_client)
    try:
        resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.clean_google_client_id,
                "client_secret": settings.clean_google_client_secret,
                "redirect_uri": settings.effective_google_redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if resp.status_code != 200:
            logger.warning("Gmail OAuth token exchange failed status=%d", resp.status_code)
            raise RuntimeError("Google OAuth token exchange failed.")
        data = resp.json()
        if not data.get("access_token"):
            raise RuntimeError("Google OAuth response did not include an access token.")
        granted = str(data.get("scope") or "")
        if GMAIL_SEND_SCOPE not in granted.split():
            raise PermissionError("Required gmail.send permission was not granted.")
        return data
    finally:
        if owns:
            client.close()


def fetch_verified_sender_email(access_token: str, http_client: Optional[httpx.Client] = None) -> str:
    """Read and verify the authorized Google account email address."""
    client, owns = _get_http(http_client)
    try:
        resp = client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if resp.status_code != 200:
            logger.warning("Google userinfo lookup failed status=%d", resp.status_code)
            raise RuntimeError("Could not verify connected Gmail account identity.")
        info = resp.json()
        email = (info.get("email") or "").strip().lower()
        if not email or not info.get("email_verified", False):
            raise PermissionError("Connected Google account email is missing or unverified.")
        return email
    finally:
        if owns:
            client.close()


def refresh_access_token(
    encrypted_refresh_token: str,
    http_client: Optional[httpx.Client] = None,
) -> tuple[Optional[str], Optional[str]]:
    """Refresh an access token safely. Returns (access_token, error_code)."""
    settings = get_settings()
    try:
        refresh_tok = decrypt_refresh_token(encrypted_refresh_token)
    except Exception:
        logger.warning("Failed to decrypt stored Gmail refresh token.")
        return None, STATUS_REAUTH_REQUIRED

    client, owns = _get_http(http_client)
    try:
        resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": settings.clean_google_client_id,
                "client_secret": settings.clean_google_client_secret,
                "refresh_token": refresh_tok,
                "grant_type": "refresh_token",
            },
        )
        if resp.status_code in (400, 401):
            err_name = ""
            try:
                err_name = str(resp.json().get("error") or "")
            except Exception:
                pass
            logger.warning("Gmail token refresh rejected status=%d err=%s", resp.status_code, err_name or "invalid_grant")
            return None, STATUS_REAUTH_REQUIRED
        if resp.status_code != 200:
            logger.warning("Gmail token refresh upstream error status=%d", resp.status_code)
            return None, STATUS_FAILED
        access_token = resp.json().get("access_token")
        if not access_token:
            return None, STATUS_FAILED
        return str(access_token), None
    except httpx.HTTPError:
        logger.warning("Gmail token refresh network error")
        return None, STATUS_FAILED
    finally:
        if owns:
            client.close()


def build_mime_message(
    *,
    sender_email: str,
    recipient_email: str,
    subject: str,
    text_body: str,
    html_body: Optional[str] = None,
) -> str:
    """Build a standards-compliant MIME message encoded in base64url for Gmail API."""
    if html_body:
        msg = MIMEMultipart("alternative")
        msg.attach(MIMEText(text_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))
    else:
        msg = MIMEText(text_body, "plain", "utf-8")
    msg["From"] = sender_email
    msg["To"] = recipient_email
    msg["Subject"] = subject
    raw_bytes = msg.as_bytes()
    return base64.urlsafe_b64encode(raw_bytes).decode("ascii")


def send_via_gmail_api(
    access_token: str,
    raw_b64: str,
    http_client: Optional[httpx.Client] = None,
) -> dict:
    """Send MIME message using Gmail API users.messages.send.

    Returns SENT ONLY when Gmail responds 200 with a valid message id.
    """
    client, owns = _get_http(http_client)
    try:
        resp = client.post(
            GMAIL_SEND_URL,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            json={"raw": raw_b64},
        )
        if resp.status_code == 200:
            data = resp.json()
            msg_id = str(data.get("id") or "").strip()
            if msg_id:
                return {
                    "status": STATUS_SENT,
                    "gmail_message_id": msg_id,
                    "error_code": None,
                    "error_message": None,
                }
            return {
                "status": STATUS_FAILED,
                "gmail_message_id": None,
                "error_code": "GMAIL_EMPTY_RESPONSE",
                "error_message": "Gmail did not return a message ID.",
            }
        if resp.status_code == 401:
            return {
                "status": STATUS_REAUTH_REQUIRED,
                "gmail_message_id": None,
                "error_code": "GMAIL_UNAUTHORIZED",
                "error_message": "Gmail authorization expired or was revoked. Reconnect Gmail in Settings.",
            }
        if resp.status_code == 403:
            return {
                "status": STATUS_REAUTH_REQUIRED,
                "gmail_message_id": None,
                "error_code": "GMAIL_PERMISSION_DENIED",
                "error_message": "Gmail send permission was denied or revoked. Reconnect Gmail with send permission.",
            }
        if resp.status_code == 429:
            return {
                "status": STATUS_FAILED,
                "gmail_message_id": None,
                "error_code": "GMAIL_RATE_LIMITED",
                "error_message": "Gmail rate limit reached. Wait briefly before retrying.",
            }
        logger.warning("Gmail API send failed status=%d", resp.status_code)
        return {
            "status": STATUS_FAILED,
            "gmail_message_id": None,
            "error_code": f"GMAIL_HTTP_{resp.status_code}",
            "error_message": "Gmail rejected the send request. Check connection status and retry.",
        }
    except httpx.TimeoutException:
        return {
            "status": STATUS_FAILED,
            "gmail_message_id": None,
            "error_code": "GMAIL_TIMEOUT",
            "error_message": "Gmail request timed out. Check Email Activity before retrying to avoid duplicate sends.",
        }
    except httpx.HTTPError:
        return {
            "status": STATUS_FAILED,
            "gmail_message_id": None,
            "error_code": "GMAIL_NETWORK_ERROR",
            "error_message": "Could not reach Gmail API due to a temporary network error.",
        }
    finally:
        if owns:
            client.close()


def get_hospital_gmail_row(sb, hospital_id: str) -> Optional[dict]:
    res = (
        sb.table("mail_integrations")
        .select("*")
        .eq("hospital_id", hospital_id)
        .eq("provider", "gmail")
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def get_public_gmail_status(sb, hospital_id: str) -> dict:
    """Return safe, non-secret Gmail integration status for the frontend."""
    settings = get_settings()
    row = None
    try:
        row = get_hospital_gmail_row(sb, hospital_id)
    except Exception:
        row = None
    if not row:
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
            "oauth_configured": settings.gmail_oauth_configured,
            "redirect_uri": settings.effective_google_redirect_uri,
        }
    status_val = row.get("status") or "disconnected"
    return {
        "provider": "gmail",
        "connected": status_val == "connected" and bool(row.get("sender_email")),
        "status": status_val,
        "sender_email": row.get("sender_email"),
        "auto_send_invitations": bool(row.get("auto_send_invitations", False)),
        "granted_scopes": row.get("granted_scopes") or "",
        "connected_at": row.get("connected_at"),
        "last_used_at": row.get("last_used_at"),
        "last_error_code": row.get("last_error_code"),
        "oauth_configured": settings.gmail_oauth_configured,
        "redirect_uri": settings.effective_google_redirect_uri,
    }


def save_gmail_connection(
    sb,
    *,
    hospital_id: str,
    user_id: str,
    sender_email: str,
    refresh_token: str,
    granted_scopes: str,
) -> dict:
    """Encrypt and store the hospital's Gmail refresh token (auto_send starts OFF until admin enables after self-test)."""
    encrypted = encrypt_refresh_token(refresh_token)
    now_iso = datetime.now(timezone.utc).isoformat()
    existing = get_hospital_gmail_row(sb, hospital_id)
    payload = {
        "hospital_id": hospital_id,
        "provider": "gmail",
        "sender_email": sender_email.strip().lower(),
        "encrypted_refresh_token": encrypted,
        "token_encryption_version": TOKEN_ENCRYPTION_VERSION,
        "granted_scopes": granted_scopes,
        "connected_by": user_id,
        "connected_at": now_iso,
        "last_error_code": None,
        "status": "connected",
        "updated_at": now_iso,
    }
    if existing:
        sb.table("mail_integrations").update(payload).eq("id", existing["id"]).execute()
    else:
        sb.table("mail_integrations").insert({**payload, "auto_send_invitations": False}).execute()
    return get_public_gmail_status(sb, hospital_id)


def send_hospital_email(
    sb,
    *,
    hospital_id: str,
    recipient_email: str,
    subject: str,
    text_body: str,
    html_body: Optional[str] = None,
    http_client: Optional[httpx.Client] = None,
) -> dict:
    """Send an email using the hospital's authorized Gmail integration."""
    row = get_hospital_gmail_row(sb, hospital_id)
    if not row or row.get("status") != "connected" or not row.get("encrypted_refresh_token") or not row.get("sender_email"):
        status = STATUS_REAUTH_REQUIRED if (row and row.get("status") == "reauth_required") else STATUS_NOT_CONFIGURED
        msg = (
            "Gmail authorization must be reconnected in Settings → Email Integration."
            if status == STATUS_REAUTH_REQUIRED
            else "Gmail is not connected. Connect an authorised account to send invitations automatically."
        )
        return {
            "status": status,
            "sender_email": row.get("sender_email") if row else None,
            "gmail_message_id": None,
            "error_code": status,
            "error_message": msg,
        }

    sender_email = str(row["sender_email"])
    access_token, err_code = refresh_access_token(str(row["encrypted_refresh_token"]), http_client=http_client)
    now_iso = datetime.now(timezone.utc).isoformat()
    if not access_token:
        new_db_status = "reauth_required" if err_code == STATUS_REAUTH_REQUIRED else "error"
        sb.table("mail_integrations").update(
            {"status": new_db_status, "last_error_code": err_code, "updated_at": now_iso}
        ).eq("id", row["id"]).execute()
        return {
            "status": err_code or STATUS_FAILED,
            "sender_email": sender_email,
            "gmail_message_id": None,
            "error_code": err_code or STATUS_FAILED,
            "error_message": (
                "Gmail access was revoked or expired. Reconnect Gmail in Settings."
                if err_code == STATUS_REAUTH_REQUIRED
                else "Could not refresh Gmail access token. Please retry shortly."
            ),
        }

    raw_b64 = build_mime_message(
        sender_email=sender_email,
        recipient_email=recipient_email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
    )
    result = send_via_gmail_api(access_token, raw_b64, http_client=http_client)
    if result["status"] == STATUS_SENT:
        sb.table("mail_integrations").update(
            {
                "last_used_at": now_iso,
                "last_error_code": None,
                "status": "connected",
                "updated_at": now_iso,
            }
        ).eq("id", row["id"]).execute()
    elif result["status"] == STATUS_REAUTH_REQUIRED:
        sb.table("mail_integrations").update(
            {
                "status": "reauth_required",
                "last_error_code": result["error_code"],
                "updated_at": now_iso,
            }
        ).eq("id", row["id"]).execute()
    else:
        sb.table("mail_integrations").update(
            {"last_error_code": result["error_code"], "updated_at": now_iso}
        ).eq("id", row["id"]).execute()

    return {**result, "sender_email": sender_email}


def revoke_gmail_integration(sb, hospital_id: str, http_client: Optional[httpx.Client] = None) -> dict:
    """Disconnect Gmail: best-effort revoke at Google, wipe encrypted token, disable auto-send."""
    row = get_hospital_gmail_row(sb, hospital_id)
    now_iso = datetime.now(timezone.utc).isoformat()
    if row and row.get("encrypted_refresh_token"):
        try:
            tok = decrypt_refresh_token(str(row["encrypted_refresh_token"]))
            client, owns = _get_http(http_client)
            try:
                client.post(GOOGLE_REVOKE_URL, data={"token": tok})
            finally:
                if owns:
                    client.close()
        except Exception:
            logger.info("Best-effort Google token revocation skipped/failed for hospital=%s", hospital_id)
    if row:
        sb.table("mail_integrations").update(
            {
                "encrypted_refresh_token": None,
                "granted_scopes": "",
                "auto_send_invitations": False,
                "status": "disconnected",
                "last_error_code": None,
                "updated_at": now_iso,
            }
        ).eq("id", row["id"]).execute()
    return get_public_gmail_status(sb, hospital_id)

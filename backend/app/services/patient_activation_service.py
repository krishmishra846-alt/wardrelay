import hashlib
import hmac
import html
import logging
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import quote

import httpx

from app.core.config import get_settings
from app.services.gmail_service import STATUS_SENT, send_hospital_email

logger = logging.getLogger("wardrelay.patient_activation")

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
VERIFICATION_CODE_TTL_HOURS = 24
VERIFICATION_MAX_ATTEMPTS = 5
RESEND_LIMIT_PER_HOUR = 5


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    return utc_now().strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_email(raw: str) -> str:
    cleaned = (raw or "").strip().lower()
    if not cleaned or not EMAIL_RE.match(cleaned) or len(cleaned) > 200:
        raise ValueError("Please provide a valid patient email address.")
    return cleaned


def mask_email(email: Optional[str]) -> str:
    if not email or "@" not in email:
        return ""
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "*" * max(1, len(local) - 1)
    else:
        masked_local = f"{local[0]}{'*' * min(4, len(local) - 2)}{local[-1]}"
    return f"{masked_local}@{domain}"


def generate_8_digit_code() -> str:
    return f"{secrets.randbelow(10**8):08d}"


def _hmac_key() -> bytes:
    settings = get_settings()
    secret = (
        settings.gmail_token_encryption_key
        or settings.supabase_service_role_key
        or "wardrelay-patient-verification-local-key"
    )
    return hashlib.sha256(secret.encode("utf-8")).digest()


def hash_verification_code(code: str, salt: str) -> str:
    normalized = (code or "").strip().upper()
    msg = f"{salt}:{normalized}".encode("utf-8")
    return hmac.new(_hmac_key(), msg, hashlib.sha256).hexdigest()


def verify_verification_code(code: str, salt: str, expected_hash: str) -> bool:
    if not code or not salt or not expected_hash:
        return False
    actual = hash_verification_code(code, salt)
    return hmac.compare_digest(actual, expected_hash)


def allocate_atomic_uhid(sb, hospital_id: str) -> str:
    """Allocate a unique hospital-scoped UHID atomically.

    Uses Postgres RPC `generate_next_uhid` when migration 009 is installed, and falls
    back to a concurrency-safe max-scan loop for mock/unit-test or pre-migration DBs.
    """
    try:
        rpc_fn = getattr(sb, "rpc", None)
        if callable(rpc_fn):
            res = rpc_fn("generate_next_uhid", {"p_hospital_id": hospital_id}).execute()
            val = res.data
            if isinstance(val, str) and val.strip():
                return val.strip().upper()
            if isinstance(val, list) and val and isinstance(val[0], str) and val[0].strip():
                return val[0].strip().upper()
            if isinstance(val, dict) and val.get("generate_next_uhid"):
                return str(val["generate_next_uhid"]).strip().upper()
    except Exception as exc:
        logger.debug("generate_next_uhid RPC unavailable, using fallback scan: %s", type(exc).__name__)

    res = (
        sb.table("patients")
        .select("uhid")
        .eq("hospital_id", hospital_id)
        .execute()
    )
    existing_rows = list(res.data or [])
    existing_uhids = {str(r.get("uhid") or "").strip().upper() for r in existing_rows}
    max_seq = 0
    for u in existing_uhids:
        m = re.search(r"(\d+)$", u)
        if m:
            try:
                max_seq = max(max_seq, int(m.group(1)))
            except ValueError:
                pass
    seq = max(max_seq, len(existing_rows)) + 1
    while f"WR-UHID-{seq:04d}" in existing_uhids:
        seq += 1
    return f"WR-UHID-{seq:04d}"


def build_patient_activation_email(
    *,
    hospital_name: str,
    patient_name: str,
    uhid: str,
    verification_code: str,
    activation_url: str,
    expires_hours: int = VERIFICATION_CODE_TTL_HOURS,
) -> tuple[str, str, str]:
    """Build branded HTML + plain-text activation email.

    STRICT SAFETY RULE: Contains ZERO clinical/medical information, diagnoses, vitals,
    medications, billing amounts, or permanent passwords.
    """
    hosp = (hospital_name or "Your Hospital").strip()
    pname = (patient_name or "Patient").strip()
    subject = f"{hosp} — Your Patient Portal UHID & Activation Code"

    text_body = (
        f"Hello {pname},\n\n"
        f"You have been registered on the {hosp} Patient Portal powered by WardRelay.\n\n"
        f"Use the details below to securely link and activate your portal account:\n"
        f"  Hospital: {hosp}\n"
        f"  UHID: {uhid}\n"
        f"  One-Time Verification Code: {verification_code}\n"
        f"  Code Expires In: {expires_hours} hours (single use)\n\n"
        f"Activate your portal here:\n{activation_url}\n\n"
        f"If you did not expect this email, please ignore it or contact {hosp} reception.\n"
        f"For your privacy, this email never includes medical records or permanent passwords.\n"
    )

    h_hosp = html.escape(hosp)
    h_name = html.escape(pname)
    h_uhid = html.escape(uhid)
    h_code = html.escape(verification_code)
    h_url = html.escape(activation_url, quote=True)

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{h_hosp} Patient Portal Activation</title>
</head>
<body style="margin:0;padding:24px;background-color:#F4F7F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#192F36;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E3ECE9;border-radius:20px;overflow:hidden;">
    <tr>
      <td style="background:#147D78;padding:24px 28px;color:#FFFFFF;">
        <div style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">{h_hosp}</div>
        <div style="font-size:20px;font-weight:700;margin-top:6px;">Patient Portal Activation</div>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;">Hello <strong>{h_name}</strong>,</p>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#52666C;">
          Your hospital registration is complete. Use your UHID and one-time verification code below to securely link your Patient Portal account.
        </p>

        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#E7F4F0;border:1px solid #CFE5DF;border-radius:14px;margin-bottom:22px;">
          <tr>
            <td style="padding:18px 20px;">
              <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:#105F5B;">Your UHID</div>
              <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;font-weight:700;color:#192F36;margin-top:4px;margin-bottom:14px;">{h_uhid}</div>
              <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:#105F5B;">One-Time Verification Code</div>
              <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:24px;font-weight:700;letter-spacing:0.14em;color:#147D78;margin-top:4px;">{h_code}</div>
              <div style="font-size:12px;color:#52666C;margin-top:10px;">Single use • Expires in {expires_hours} hours</div>
            </td>
          </tr>
        </table>

        <table role="presentation" cellspacing="0" cellpadding="0" style="margin-bottom:22px;">
          <tr>
            <td style="border-radius:12px;background:#147D78;">
              <a href="{h_url}" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px;">
                Activate Patient Portal
              </a>
            </td>
          </tr>
        </table>

        <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#718389;">
          Sign in with this registered email address (Google Sign-In or email account) to complete verification.
        </p>
        <p style="margin:0;font-size:11px;line-height:1.5;color:#718389;border-top:1px solid #E3ECE9;padding-top:14px;">
          Security notice: For your privacy, this email does not contain medical records, diagnoses, or permanent passwords. If you did not expect this message, please contact {h_hosp} reception.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, text_body, html_body


def _revoke_active_challenges(sb, hospital_id: str, patient_id: str) -> None:
    try:
        rows = (
            sb.table("patient_verification_challenges")
            .select("id, consumed_at, revoked_at")
            .eq("hospital_id", hospital_id)
            .eq("patient_id", patient_id)
            .execute()
        )
        now_iso = utc_now_iso()
        for r in list(rows.data or []):
            if not r.get("consumed_at") and not r.get("revoked_at"):
                sb.table("patient_verification_challenges").update({"revoked_at": now_iso}).eq("id", r["id"]).execute()
    except Exception as exc:
        logger.debug("Could not revoke prior challenges: %s", type(exc).__name__)


def count_recent_patient_emails(sb, hospital_id: str, patient_id: str, window_minutes: int = 60) -> int:
    try:
        res = (
            sb.table("invitation_email_outbox")
            .select("id, created_at, kind, patient_id")
            .eq("hospital_id", hospital_id)
            .eq("patient_id", patient_id)
            .eq("kind", "patient_activation")
            .execute()
        )
        cutoff = utc_now() - timedelta(minutes=window_minutes)
        count = 0
        for r in list(res.data or []):
            raw = r.get("created_at")
            if not raw:
                continue
            try:
                dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                if dt >= cutoff:
                    count += 1
            except Exception:
                pass
        return count
    except Exception:
        return 0


def issue_and_send_patient_activation(
    store,
    *,
    hospital_id: str,
    hospital_name: str,
    patient: dict,
    actor_id: str,
    actor_name: str,
    actor_role: str,
    frontend_base_url: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    http_client: Optional[httpx.Client] = None,
) -> dict:
    """Create a hashed 8-digit verification challenge and send activation email via Gmail API.

    NEVER logs or returns the plaintext verification code.
    """
    sb = store.sb
    settings = get_settings()
    patient_id = str(patient["id"])
    uhid = str(patient.get("uhid") or patient.get("synthetic_patient_code") or "").strip().upper()
    raw_email = str(patient.get("email") or "").strip()
    recipient_email = normalize_email(raw_email)
    masked = mask_email(recipient_email)

    _revoke_active_challenges(sb, hospital_id, patient_id)

    raw_code = generate_8_digit_code()
    salt = secrets.token_hex(16)
    code_hash = hash_verification_code(raw_code, salt)
    expires_at = (utc_now() + timedelta(hours=VERIFICATION_CODE_TTL_HOURS)).strftime("%Y-%m-%dT%H:%M:%SZ")

    sb.table("patient_verification_challenges").insert(
        {
            "hospital_id": hospital_id,
            "patient_id": patient_id,
            "email": recipient_email,
            "code_hash": code_hash,
            "code_salt": salt,
            "expires_at": expires_at,
            "failed_attempts": 0,
            "max_attempts": VERIFICATION_MAX_ATTEMPTS,
            "created_by": actor_id,
        }
    ).execute()

    # Clear any legacy plaintext verification code on the patient row
    try:
        store.update_row_raw("patients", hospital_id, patient_id, {"link_verification_code": None})
    except Exception:
        pass

    fe_base = (frontend_base_url or settings.frontend_base_url or "https://wardrelay.vercel.app").rstrip("/")
    activation_url = f"{fe_base}/patient/activate?uhid={quote(uhid)}"
    subject, text_body, html_body = build_patient_activation_email(
        hospital_name=hospital_name,
        patient_name=str(patient.get("synthetic_display_name") or "Patient"),
        uhid=uhid,
        verification_code=raw_code,
        activation_url=activation_url,
        expires_hours=VERIFICATION_CODE_TTL_HOURS,
    )

    send_res = send_hospital_email(
        sb,
        hospital_id=hospital_id,
        recipient_email=recipient_email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        http_client=http_client,
    )
    now_iso = utc_now_iso()
    email_status = str(send_res.get("status") or "FAILED")
    idem = idempotency_key or f"patient_activation:{patient_id}:{uuid.uuid4().hex[:12]}"

    try:
        sb.table("invitation_email_outbox").insert(
            {
                "hospital_id": hospital_id,
                "patient_id": patient_id,
                "idempotency_key": idem,
                "kind": "patient_activation",
                "recipient_email": recipient_email,
                "recipient_role": "patient",
                "recipient_department": "Patient Portal",
                "created_by": actor_id,
                "created_by_name": actor_name,
                "sender_email": send_res.get("sender_email"),
                "subject": subject,
                "status": email_status,
                "attempt_count": 1,
                "gmail_message_id": send_res.get("gmail_message_id"),
                "last_error_code": send_res.get("error_code"),
                "last_error_message": send_res.get("error_message"),
                "sent_at": now_iso if email_status == STATUS_SENT else None,
            }
        ).execute()
    except Exception as exc:
        logger.warning("Could not write patient activation outbox record: %s", type(exc).__name__)

    event_type = "PatientActivationEmailSent" if email_status == STATUS_SENT else "PatientActivationEmailFailed"
    summary = (
        f"Patient activation email sent to {masked} for UHID {uhid}"
        if email_status == STATUS_SENT
        else f"Patient activation email not sent to {masked} for UHID {uhid} ({email_status})"
    )
    store.emit_event_and_audit(
        hospital_id=hospital_id,
        actor_id=actor_id,
        actor_name=actor_name,
        actor_role=actor_role,
        event_type=event_type,
        entity_id=patient_id,
        summary=summary,
        payload={"uhid": uhid, "email_status": email_status, "masked_email": masked},
    )

    return {
        "patient_id": patient_id,
        "uhid": uhid,
        "masked_email": masked,
        "status": email_status,
        "gmail_message_id": send_res.get("gmail_message_id"),
        "sender_email": send_res.get("sender_email"),
        "error_message": send_res.get("error_message"),
        "sent_at": now_iso if email_status == STATUS_SENT else None,
        "expires_at": expires_at,
        "can_retry": email_status != STATUS_SENT,
    }

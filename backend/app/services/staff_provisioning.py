import re
import secrets
import string
from typing import Optional
from supabase import Client


def generate_temp_password(length: int = 16) -> str:
    """Generate a cryptographically secure temporary password meeting strong rules."""
    upper = string.ascii_uppercase
    lower = string.ascii_lowercase
    digits = string.digits
    symbols = "!@#$%^&*-_"
    alphabet = upper + lower + digits + symbols
    chars = [
        secrets.choice(upper),
        secrets.choice(lower),
        secrets.choice(digits),
        secrets.choice(symbols),
    ]
    chars.extend(secrets.choice(alphabet) for _ in range(max(length, 12) - len(chars)))
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def validate_new_password(new_password: str, confirm_password: str) -> None:
    if new_password != confirm_password:
        raise ValueError("Passwords do not match.")
    if len(new_password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if not re.search(r"[A-Z]", new_password):
        raise ValueError("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", new_password):
        raise ValueError("Password must include at least one lowercase letter.")
    if not re.search(r"[0-9]", new_password):
        raise ValueError("Password must include at least one digit.")


def find_auth_user_by_email(sb: Client, email: str):
    normalized = email.strip().lower()
    users = sb.auth.admin.list_users()
    for u in users:
        if (getattr(u, "email", None) or "").strip().lower() == normalized:
            return u
    return None


def provision_staff_auth_account(
    sb: Client,
    email: str,
    full_name: str,
) -> tuple[str, Optional[str], bool]:
    """Provision or safely reuse a Supabase Auth account for a staff invitation.

    Returns (user_id, temporary_password_or_none, existing_confirmed_account).
    - Scenario A (new user): creates Auth account with email_confirm=False and internal random password -> (uid, temp_pw, False).
    - Scenario B (existing UNCONFIRMED user who has never signed in): reuses existing Auth ID with NO duplicate,
      returns (existing.id, None, False) so the invitation link lets them set their own password & confirm email.
    - Scenario C (existing CONFIRMED user): reuses existing Auth ID, NEVER overwrites their password or duplicates -> (existing.id, None, True).
    """
    normalized_email = email.strip().lower()
    existing = find_auth_user_by_email(sb, normalized_email)
    if existing is not None:
        confirmed_at = getattr(existing, "email_confirmed_at", None) or getattr(existing, "confirmed_at", None)
        last_sign_in = getattr(existing, "last_sign_in_at", None)
        is_confirmed = bool(confirmed_at) or bool(last_sign_in)
        return str(existing.id), None, is_confirmed

    temp_password = generate_temp_password()
    created = sb.auth.admin.create_user(
        {
            "email": normalized_email,
            "password": temp_password,
            "email_confirm": False,
            "user_metadata": {"full_name": full_name.strip()},
        }
    )
    user_id = str(created.user.id)
    return user_id, temp_password, False


def generate_staff_recovery_link(sb: Client, email: str, redirect_to: str) -> str:
    """Generate a single-use Supabase Auth password-recovery action link for an existing staff identity.

    NEVER logs or stores the returned action_link.
    """
    res = sb.auth.admin.generate_link(
        {
            "type": "recovery",
            "email": email.strip().lower(),
            "options": {"redirect_to": redirect_to},
        }
    )
    props = getattr(res, "properties", None)
    action_link = None
    if props is not None:
        action_link = getattr(props, "action_link", None) or (props.get("action_link") if isinstance(props, dict) else None)
    elif isinstance(res, dict):
        action_link = (res.get("properties") or {}).get("action_link")
    if not action_link:
        raise RuntimeError("Supabase Auth did not return a recovery link.")
    return str(action_link)


def rotate_staff_temp_password(sb: Client, user_id: str) -> str:
    """Explicitly rotate the temporary password on Supabase Auth for an unaccepted staff invite."""
    new_pw = generate_temp_password()
    sb.auth.admin.update_user_by_id(user_id, {"password": new_pw})
    return new_pw


def confirm_invited_user_email(sb: Client, user_id: str) -> None:
    """Confirm the invited staff member's email after server-side single-use token validation."""
    sb.auth.admin.update_user_by_id(user_id, {"email_confirm": True})


def update_staff_password(sb: Client, user_id: str, new_password: str) -> None:
    """Update the staff member's real Supabase Auth password."""
    sb.auth.admin.update_user_by_id(user_id, {"password": new_password})

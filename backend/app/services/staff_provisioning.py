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
    """Provision a real Supabase Auth account for a new staff member.

    Returns (user_id, temporary_password_or_none, existing_account).
    - Existing user: returns (existing.id, None, True). Never duplicates or changes password.
    - New user: sets a cryptographically secure temp password on Supabase Auth with email_confirm=False.
    """
    normalized_email = email.strip().lower()
    existing = find_auth_user_by_email(sb, normalized_email)
    if existing is not None:
        return str(existing.id), None, True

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

"""Automated Resend email delivery has been retired for staff invitations.

WardRelay AI uses an in-app Gemini-powered Manual Staff Invitation Composer so
administrators copy and send invitations manually from their own email client.
"""


def send_staff_invitation_email(**_kwargs) -> dict:
    return {
        "delivered": False,
        "provider": "manual",
        "error": "Automatic email delivery is disabled. Copy the generated email from the in-app composer and send it manually.",
    }

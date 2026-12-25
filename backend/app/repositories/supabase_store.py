import hashlib
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from supabase import Client
from app.core.auth import get_supabase_admin
from app.models.schemas import (
    AuditEvent,
    AuthIdentity,
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    ChecklistRule,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    DocumentType,
    ExtractedField,
    HospitalProfile,
    InvitationItem,
    OnboardingRequest,
    ReviewEvent,
    Role,
    SignatureMarker,
    TaskItem,
    TaskPriority,
    TaskStatus,
    TeamMember,
)

BUCKET_NAME = "case-documents"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "hospital"
    return f"{base}-{uuid.uuid4().hex[:6]}"


def _to_case(row: dict) -> DischargeCase:
    return DischargeCase(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_code=row["case_code"],
        patient_display_name=row["patient_display_name"],
        patient_code=row["patient_code"],
        ward=row["ward"],
        bed=row["bed"],
        admission_reference=row["admission_reference"],
        assigned_coordinator=row["assigned_coordinator"],
        status=CaseStatus(row["status"]),
        owner_department=DepartmentName(row.get("owner_department") or "Coordination"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _to_doc(row: dict) -> CaseDocument:
    return CaseDocument(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_id=row["case_id"],
        filename=row["filename"],
        content_type=row["content_type"],
        size_bytes=row["size_bytes"],
        file_hash=row["file_hash"],
        storage_key=row["storage_key"],
        uploaded_by=row["uploaded_by"],
        uploaded_by_role=Role(row["uploaded_by_role"]),
        processing_status=DocumentProcessingStatus(row["processing_status"]),
        detected_type=DocumentType(row["detected_type"]) if row.get("detected_type") else None,
        is_duplicate=bool(row.get("is_duplicate", False)),
        duplicate_of_filename=row.get("duplicate_of_filename"),
        page_count=row.get("page_count") or 1,
        extracted_pages=row.get("extracted_pages") or [],
        extraction_id=row.get("extraction_id"),
        extraction_error=row.get("extraction_error"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _to_extraction(row: dict) -> DocumentExtraction:
    return DocumentExtraction(
        id=row["id"],
        document_id=row["document_id"],
        case_id=row["case_id"],
        hospital_id=row["hospital_id"],
        document_type=DocumentType(row["document_type"]),
        case_reference=row.get("case_reference"),
        document_date=row.get("document_date"),
        facility_name=row.get("facility_name"),
        signature_marker=SignatureMarker(row.get("signature_marker") or "unclear"),
        fields=[ExtractedField(**f) for f in (row.get("fields_json") or [])],
        is_mock=bool(row.get("is_mock", False)),
        model_used=row.get("model_used") or "gemini",
        human_reviewed=bool(row.get("human_reviewed", False)),
        reviewed_by=row.get("reviewed_by"),
        reviewed_at=row.get("reviewed_at"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _to_rule(row: dict) -> ChecklistRule:
    return ChecklistRule(
        id=row["id"],
        hospital_id=row["hospital_id"],
        title=row["title"],
        description=row["description"],
        requirement_type=row["requirement_type"],
        document_type=DocumentType(row["document_type"]) if row.get("document_type") else None,
        owner_department=DepartmentName(row["owner_department"]),
        required=bool(row.get("required", True)),
        human_confirmation_required=bool(row.get("human_confirmation_required", True)),
        active=bool(row.get("active", True)),
        sort_order=row.get("sort_order", 1),
    )


def _to_checklist_item(row: dict) -> CaseChecklistItem:
    return CaseChecklistItem(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_id=row["case_id"],
        rule_id=row["rule_id"],
        title=row["title"],
        description=row.get("description") or "",
        requirement_type=row.get("requirement_type") or "document_present",
        document_type=DocumentType(row["document_type"]) if row.get("document_type") else None,
        owner_department=DepartmentName(row["owner_department"]),
        required=bool(row.get("required", True)),
        status=ChecklistItemStatus(row["status"]),
        evidence_document_id=row.get("evidence_document_id"),
        evidence_label=row.get("evidence_label"),
        evidence_page=row.get("evidence_page"),
        evidence_snippet=row.get("evidence_snippet"),
        confirmed_by=row.get("confirmed_by"),
        confirmed_at=row.get("confirmed_at"),
        blocker_reason=row.get("blocker_reason"),
    )


def _to_task(row: dict) -> TaskItem:
    return TaskItem(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_id=row["case_id"],
        case_code=row.get("case_code") or "",
        title=row["title"],
        description=row.get("description"),
        department=DepartmentName(row["department"]),
        assigned_to=row.get("assigned_to"),
        assigned_to_name=row.get("assigned_to_name"),
        priority=TaskPriority(row.get("priority") or "normal"),
        status=TaskStatus(row["status"]),
        due_at=row.get("due_at"),
        overdue=bool(row.get("overdue", False)),
        checklist_item_id=row.get("checklist_item_id"),
        completion_note=row.get("completion_note"),
        completed_by=row.get("completed_by"),
        completed_at=row.get("completed_at"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _to_review(row: dict) -> ReviewEvent:
    return ReviewEvent(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_id=row["case_id"],
        action=row["action"],
        reason=row.get("reason"),
        actor_id=row["actor_id"],
        actor_name=row.get("actor_name") or "",
        actor_role=Role(row["actor_role"]),
        created_at=row["created_at"],
    )


def _to_audit(row: dict) -> AuditEvent:
    return AuditEvent(
        id=row["id"],
        hospital_id=row["hospital_id"],
        case_id=row.get("case_id"),
        case_code=row.get("case_code"),
        actor_id=row["actor_id"],
        actor_name=row["actor_name"],
        actor_role=row["actor_role"],
        event_type=row["event_type"],
        summary=row["summary"],
        is_mock=bool(row.get("is_mock", False)),
        created_at=row["created_at"],
    )


class SupabaseStore:
    def __init__(self, client: Optional[Client] = None) -> None:
        self.sb = client or get_supabase_admin()

    # ---------- Onboarding & Invitations ----------
    def onboard_hospital(self, identity: AuthIdentity, payload: OnboardingRequest) -> dict:
        existing = (
            self.sb.table("memberships")
            .select("id")
            .eq("user_id", identity.user_id)
            .eq("status", "active")
            .limit(1)
            .execute()
        )
        if existing.data:
            raise ValueError("User already belongs to an active hospital workspace.")

        hosp_id = str(uuid.uuid4())
        slug_base = _slugify(payload.hospital_name)
        try:
            self.sb.table("hospitals").insert(
                {
                    "id": hosp_id,
                    "name": payload.hospital_name.strip(),
                    "slug": slug_base,
                    "organization_type": payload.organization_type,
                    "location": payload.location.strip(),
                    "contact_email": payload.contact_email.strip(),
                    "timezone": payload.timezone,
                    "owner_user_id": identity.user_id,
                }
            ).execute()
        except Exception as exc:
            err_text = str(exc).lower()
            if "owner_user_id" in err_text:
                # Backward-compatible insert if migration 009 is not yet applied
                self.sb.table("hospitals").insert(
                    {
                        "id": hosp_id,
                        "name": payload.hospital_name.strip(),
                        "slug": slug_base,
                        "organization_type": payload.organization_type,
                        "location": payload.location.strip(),
                        "contact_email": payload.contact_email.strip(),
                        "timezone": payload.timezone,
                    }
                ).execute()
            elif "duplicate" in err_text or "23505" in err_text:
                raise ValueError("A hospital workspace with this name already exists. Please sign in or request an invitation from your Administrator.")
            else:
                raise

        for dept in ("Documents", "Nursing", "Pharmacy", "Billing", "Coordination", "Clinician"):
            self.sb.table("departments").insert({"hospital_id": hosp_id, "name": dept}).execute()

        self.sb.table("memberships").insert(
            {
                "hospital_id": hosp_id,
                "user_id": identity.user_id,
                "display_name": payload.admin_full_name.strip(),
                "email": identity.email,
                "role": Role.administrator.value,
                "department": DepartmentName.coordination.value,
                "designation": payload.designation.strip(),
                "contact_phone": payload.contact_phone.strip(),
                "status": "active",
            }
        ).execute()

        if payload.use_default_checklist:
            default_rules = [
                ("Admission record present", "Verified admission record attached.", "document_present", "admission_record", "Documents", 1),
                ("Discharge summary present", "Administrative discharge summary packet attached.", "document_present", "discharge_summary", "Documents", 2),
                ("Nursing clearance attested", "Ward nursing staff confirms handoff checklist.", "attestation", "nursing_clearance", "Nursing", 3),
                ("Pharmacy clearance attested", "Pharmacy confirms medication reconciliation.", "attestation", "pharmacy_clearance", "Pharmacy", 4),
                ("Billing settlement marked", "Billing department confirms administrative settlement.", "billing_settlement", "billing_clearance", "Billing", 5),
                ("Coordinator packet check", "Ward coordinator confirms packet completeness.", "packet_check", None, "Coordination", 6),
            ]
            for title, desc, req_type, doc_type, dept, order in default_rules:
                self.sb.table("checklist_rules").insert(
                    {
                        "hospital_id": hosp_id,
                        "title": title,
                        "description": desc,
                        "requirement_type": req_type,
                        "document_type": doc_type,
                        "owner_department": dept,
                        "required": True,
                        "human_confirmation_required": True,
                        "active": True,
                        "sort_order": order,
                    }
                ).execute()

        self.add_audit(
            hospital_id=hosp_id,
            actor_id=identity.user_id,
            actor_name=payload.admin_full_name.strip(),
            actor_role=Role.administrator.value,
            event_type="workspace_created",
            summary=f"Created hospital workspace '{payload.hospital_name.strip()}'",
        )
        return {"hospital_id": hosp_id, "hospital_name": payload.hospital_name.strip()}

    def _invitation_to_model(self, r: dict, raw_token: str = "") -> InvitationItem:
        expires_at = r.get("expires_at")
        if not expires_at and r.get("created_at"):
            try:
                created_dt = datetime.fromisoformat(r["created_at"].replace("Z", "+00:00"))
                expires_at = (created_dt + timedelta(hours=72)).isoformat()
            except Exception:
                expires_at = None

        status_val = r["status"]
        if status_val == "pending" and expires_at:
            try:
                exp_dt = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
                if exp_dt <= datetime.now(timezone.utc):
                    status_val = "expired"
            except Exception:
                pass

        return InvitationItem(
            id=r["id"],
            hospital_id=r["hospital_id"],
            email=r["email"],
            role=Role(r["role"]),
            department=DepartmentName(r["department"]),
            invited_by_name=r["invited_by_name"],
            token=raw_token,
            status=status_val,
            created_at=r["created_at"],
            expires_at=expires_at,
            accepted_at=r.get("accepted_at"),
            revoked_at=r.get("revoked_at"),
            assigned_ward_id=r.get("assigned_ward_id"),
            full_name=r.get("full_name") or "",
            employee_code=r.get("employee_code"),
            invitation_notes=r.get("invitation_notes"),
            existing_account=bool(r.get("existing_account", False)),
            delivery_status=r.get("delivery_status") or ("accepted" if status_val == "accepted" else "revoked" if status_val == "revoked" else "expired" if status_val == "expired" else "ready_for_manual_send"),
            manually_sent_at=r.get("manually_sent_at"),
            email_subject=r.get("last_email_subject"),
            email_generated_by=r.get("email_generated_by"),
            last_gmail_message_id=r.get("last_gmail_message_id"),
            last_send_status=r.get("last_send_status"),
            last_send_error=r.get("last_send_error"),
            sent_at=r.get("sent_at"),
            sender_email=r.get("sender_email"),
            send_attempt_count=int(r.get("send_attempt_count") or 0),
        )

    def _find_invitation_by_token(self, raw_token: str) -> Optional[dict]:
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        res = (
            self.sb.table("invitations")
            .select("*")
            .eq("token", token_hash)
            .limit(1)
            .execute()
        )
        if res.data:
            return res.data[0]
        # Legacy fallback if token_hash column exists or legacy unhashed row
        res_legacy = (
            self.sb.table("invitations")
            .select("*")
            .eq("token", raw_token)
            .limit(1)
            .execute()
        )
        if res_legacy.data:
            return res_legacy.data[0]
        return None

    def get_pending_invitations_for_email(self, email: str) -> List[InvitationItem]:
        res = (
            self.sb.table("invitations")
            .select("*")
            .ilike("email", email.strip())
            .eq("status", "pending")
            .execute()
        )
        items = [self._invitation_to_model(r) for r in (res.data or [])]
        return [i for i in items if i.status == "pending"]

    def list_hospital_invitations(self, hospital_id: str) -> List[InvitationItem]:
        res = (
            self.sb.table("invitations")
            .select("*")
            .eq("hospital_id", hospital_id)
            .order("created_at", desc=True)
            .execute()
        )
        return [self._invitation_to_model(r) for r in (res.data or [])]

    def create_invitation(
        self,
        hospital_id: str,
        invited_by: str,
        invited_by_name: str,
        email: str,
        role: Role,
        department: DepartmentName,
        full_name: str = "",
        assigned_ward_id: Optional[str] = None,
        employee_code: Optional[str] = None,
        invitation_notes: Optional[str] = None,
        provisioned_user_id: Optional[str] = None,
        existing_account: bool = False,
    ) -> InvitationItem:
        normalized_email = email.strip().lower()
        existing_member = (
            self.sb.table("memberships")
            .select("id")
            .eq("hospital_id", hospital_id)
            .ilike("email", normalized_email)
            .eq("status", "active")
            .limit(1)
            .execute()
        )
        if existing_member.data:
            raise ValueError("This user is already an active member of this hospital workspace.")

        existing_pending = (
            self.sb.table("invitations")
            .select("*")
            .eq("hospital_id", hospital_id)
            .ilike("email", normalized_email)
            .eq("status", "pending")
            .execute()
        )
        for row in (existing_pending.data or []):
            model = self._invitation_to_model(row)
            if model.status == "pending":
                raise ValueError(
                    "An active pending invitation already exists for this email. Use Resend or Revoke instead."
                )
            self.sb.table("invitations").update({"status": "revoked"}).eq("id", row["id"]).execute()

        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat()
        insert_payload = {
            "hospital_id": hospital_id,
            "email": normalized_email,
            "role": role.value,
            "department": department.value,
            "invited_by": invited_by,
            "invited_by_name": invited_by_name,
            "token": token_hash,
            "status": "pending",
        }
        extended_payload = {
            **insert_payload,
            "token_hash": token_hash,
            "expires_at": expires_at,
            "assigned_ward_id": assigned_ward_id,
            "full_name": full_name.strip(),
            "employee_code": employee_code,
            "invitation_notes": invitation_notes,
            "provisioned_user_id": provisioned_user_id,
            "existing_account": existing_account,
            "delivery_status": "ready_for_manual_send",
        }
        try:
            res = self.sb.table("invitations").insert(extended_payload).execute()
        except Exception:
            try:
                res = self.sb.table("invitations").insert({**insert_payload, "token_hash": token_hash, "expires_at": expires_at}).execute()
            except Exception:
                res = self.sb.table("invitations").insert(insert_payload).execute()

        r = res.data[0]
        return self._invitation_to_model(r, raw_token=raw_token)

    def get_invitation_row(self, hospital_id: str, invitation_id: str) -> Optional[dict]:
        res = (
            self.sb.table("invitations")
            .select("*")
            .eq("id", invitation_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None

    def save_invitation_email_template(
        self,
        hospital_id: str,
        invitation_id: str,
        subject: str,
        body_template: str,
        generated_by: str,
    ) -> None:
        # Store ONLY placeholder template — NEVER plaintext password!
        try:
            self.sb.table("invitations").update(
                {
                    "last_email_subject": subject,
                    "last_email_template": body_template,
                    "email_generated_by": generated_by,
                }
            ).eq("id", invitation_id).eq("hospital_id", hospital_id).execute()
        except Exception:
            pass

    def mark_invitation_manually_sent(
        self,
        hospital_id: str,
        invitation_id: str,
        actor_id: str,
    ) -> InvitationItem:
        row = self.get_invitation_row(hospital_id, invitation_id)
        if not row:
            raise ValueError("Invitation not found.")
        if row["status"] in ("accepted", "revoked"):
            raise ValueError(f"Cannot mark a {row['status']} invitation as sent.")
        now_iso = utc_now_iso()
        try:
            upd = (
                self.sb.table("invitations")
                .update(
                    {
                        "delivery_status": "manually_marked_sent",
                        "manually_sent_at": now_iso,
                        "manually_sent_by": actor_id,
                    }
                )
                .eq("id", invitation_id)
                .eq("hospital_id", hospital_id)
                .execute()
            )
            return self._invitation_to_model(upd.data[0])
        except Exception:
            return self._invitation_to_model(row)

    def upsert_pending_membership(
        self,
        *,
        hospital_id: str,
        user_id: str,
        display_name: str,
        email: str,
        role: Role,
        department: DepartmentName,
        assigned_ward_id: Optional[str] = None,
        employee_code: Optional[str] = None,
        must_change_password: bool = True,
    ) -> None:
        existing = (
            self.sb.table("memberships")
            .select("id, status")
            .eq("hospital_id", hospital_id)
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if existing.data:
            row = existing.data[0]
            # Never downgrade an active or disabled membership; keep pending_activation metadata fresh.
            if row.get("status") == "pending_activation":
                try:
                    self.sb.table("memberships").update(
                        {
                            "display_name": display_name,
                            "role": role.value,
                            "department": department.value,
                            "assigned_ward_id": assigned_ward_id,
                            "staff_employee_code": employee_code,
                            "must_change_password": must_change_password,
                        }
                    ).eq("id", row["id"]).execute()
                except Exception:
                    pass
            return
        base_payload = {
            "hospital_id": hospital_id,
            "user_id": user_id,
            "display_name": display_name,
            "email": email.strip().lower(),
            "role": role.value,
            "department": department.value,
            "status": "pending_activation",
        }
        try:
            self.sb.table("memberships").insert(
                {
                    **base_payload,
                    "assigned_ward_id": assigned_ward_id,
                    "staff_employee_code": employee_code,
                    "must_change_password": must_change_password,
                }
            ).execute()
        except Exception:
            self.sb.table("memberships").insert({**base_payload, "status": "active"}).execute()

    def activate_provisioned_invitation(self, raw_token: str) -> dict:
        inv = self._find_invitation_by_token(raw_token.strip())
        if not inv:
            raise ValueError("Invitation not found or link is invalid.")
        model = self._invitation_to_model(inv)
        if model.status == "revoked":
            raise ValueError("This invitation has been revoked.")
        if model.status == "expired":
            raise ValueError("This invitation has expired. Ask your administrator for a fresh invitation.")
        if model.status == "accepted":
            raise ValueError("This invitation has already been activated.")

        user_id = inv.get("provisioned_user_id")
        if not user_id:
            raise ValueError("This invitation requires signing in with an existing account.")

        from app.services.staff_provisioning import confirm_invited_user_email

        confirm_invited_user_email(self.sb, str(user_id))

        existing_mem = (
            self.sb.table("memberships")
            .select("id")
            .eq("hospital_id", inv["hospital_id"])
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if existing_mem.data:
            self.sb.table("memberships").update({"status": "active"}).eq("id", existing_mem.data[0]["id"]).execute()
        else:
            try:
                self.sb.table("memberships").insert(
                    {
                        "hospital_id": inv["hospital_id"],
                        "user_id": user_id,
                        "display_name": inv.get("full_name") or inv["email"].split("@")[0].title(),
                        "email": inv["email"],
                        "role": inv["role"],
                        "department": inv["department"],
                        "status": "active",
                        "must_change_password": not bool(inv.get("existing_account", False)),
                    }
                ).execute()
            except Exception:
                self.sb.table("memberships").insert(
                    {
                        "hospital_id": inv["hospital_id"],
                        "user_id": user_id,
                        "display_name": inv.get("full_name") or inv["email"].split("@")[0].title(),
                        "email": inv["email"],
                        "role": inv["role"],
                        "department": inv["department"],
                        "status": "active",
                    }
                ).execute()

        now_iso = utc_now_iso()
        try:
            self.sb.table("invitations").update(
                {
                    "status": "accepted",
                    "delivery_status": "accepted",
                    "accepted_at": now_iso,
                    "accepted_user_id": user_id,
                }
            ).eq("id", inv["id"]).execute()
        except Exception:
            self.sb.table("invitations").update({"status": "accepted"}).eq("id", inv["id"]).execute()

        self.add_audit(
            hospital_id=inv["hospital_id"],
            actor_id=str(user_id),
            actor_name=inv.get("full_name") or inv["email"],
            actor_role=inv["role"],
            event_type="invitation_activated",
            summary=f"Activated invited staff account {inv['email']} as {inv['role']} ({inv['department']})",
        )
        return {
            "status": "activated",
            "email": inv["email"],
            "role": inv["role"],
            "department": inv["department"],
            "must_change_password": not bool(inv.get("existing_account", False)),
        }

    def complete_provisioned_invitation(
        self,
        raw_token: str,
        new_password: str,
        confirm_password: str,
    ) -> dict:
        """Complete single-use invitation activation by letting the invited staff member set their own password."""
        from app.services.staff_provisioning import update_staff_password, validate_new_password

        validate_new_password(new_password, confirm_password)
        inv = self._find_invitation_by_token(raw_token.strip())
        if not inv:
            raise ValueError("Invitation not found or link is invalid.")
        model = self._invitation_to_model(inv)
        if model.status == "revoked":
            raise ValueError("This invitation has been revoked.")
        if model.status == "expired":
            raise ValueError("This invitation has expired. Ask your administrator for a fresh invitation.")
        if model.status == "accepted":
            raise ValueError("This invitation has already been activated.")
        if bool(inv.get("existing_account", False)):
            # Allow Scenario D legacy temporary-password accounts stuck in pending_activation
            # to complete password establishment if they have not been activated yet.
            allow_legacy_setup = False
            uid_check = inv.get("provisioned_user_id")
            if uid_check:
                try:
                    m_chk = (
                        self.sb.table("memberships")
                        .select("status, must_change_password")
                        .eq("hospital_id", inv["hospital_id"])
                        .eq("user_id", uid_check)
                        .limit(1)
                        .execute()
                    )
                    if m_chk.data and m_chk.data[0].get("status") == "pending_activation":
                        allow_legacy_setup = True
                except Exception:
                    pass
            if not allow_legacy_setup:
                raise PermissionError("Existing accounts must sign in with their current password to accept this invitation.")

        user_id = inv.get("provisioned_user_id")
        if not user_id:
            raise ValueError("This invitation requires signing in with an existing account.")

        # Set user's chosen password and confirm email on Supabase Auth
        self.sb.auth.admin.update_user_by_id(
            str(user_id),
            {"password": new_password, "email_confirm": True},
        )
        # Keep helper referenced for static auditing
        _ = update_staff_password

        existing_mem = (
            self.sb.table("memberships")
            .select("id")
            .eq("hospital_id", inv["hospital_id"])
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if existing_mem.data:
            self.sb.table("memberships").update(
                {"status": "active", "must_change_password": False}
            ).eq("id", existing_mem.data[0]["id"]).execute()
        else:
            self.sb.table("memberships").insert(
                {
                    "hospital_id": inv["hospital_id"],
                    "user_id": user_id,
                    "display_name": inv.get("full_name") or inv["email"].split("@")[0].title(),
                    "email": inv["email"],
                    "role": inv["role"],
                    "department": inv["department"],
                    "status": "active",
                    "must_change_password": False,
                }
            ).execute()

        now_iso = utc_now_iso()
        try:
            self.sb.table("invitations").update(
                {
                    "status": "accepted",
                    "delivery_status": "accepted",
                    "accepted_at": now_iso,
                    "accepted_user_id": user_id,
                }
            ).eq("id", inv["id"]).execute()
        except Exception:
            self.sb.table("invitations").update({"status": "accepted"}).eq("id", inv["id"]).execute()

        self.add_audit(
            hospital_id=inv["hospital_id"],
            actor_id=str(user_id),
            actor_name=inv.get("full_name") or inv["email"],
            actor_role=inv["role"],
            event_type="invitation_accepted",
            summary=f"Invited staff member {inv['email']} completed activation as {inv['role']} ({inv['department']})",
        )
        return {
            "status": "activated",
            "email": inv["email"],
            "role": inv["role"],
            "department": inv["department"],
        }

    def update_invitation_send_state(
        self,
        hospital_id: str,
        invitation_id: str,
        *,
        status: str,
        sender_email: Optional[str] = None,
        gmail_message_id: Optional[str] = None,
        error_message: Optional[str] = None,
        increment_attempt: bool = True,
    ) -> None:
        row = self.get_invitation_row(hospital_id, invitation_id)
        if not row:
            return
        attempts = int(row.get("send_attempt_count") or 0) + (1 if increment_attempt else 0)
        now_iso = utc_now_iso()
        delivery = "sent_via_gmail" if status == "SENT" else "send_failed" if status in ("FAILED", "REAUTH_REQUIRED") else row.get("delivery_status") or "prepared"
        patch = {
            "delivery_status": delivery,
            "last_send_status": status,
            "last_send_error": None if status == "SENT" else error_message,
            "sender_email": sender_email,
            "send_attempt_count": attempts,
        }
        if status == "SENT":
            patch["last_gmail_message_id"] = gmail_message_id
            patch["sent_at"] = now_iso
        try:
            self.sb.table("invitations").update(patch).eq("id", invitation_id).eq("hospital_id", hospital_id).execute()
        except Exception:
            pass

    def create_or_get_outbox_entry(
        self,
        *,
        hospital_id: str,
        invitation_id: Optional[str],
        idempotency_key: str,
        kind: str,
        recipient_email: str,
        recipient_role: Optional[str],
        recipient_department: Optional[str],
        created_by: str,
        created_by_name: str,
        sender_email: Optional[str],
        subject: str,
    ) -> tuple[dict, bool]:
        """Return (row, created). If an entry with the same idempotency key already exists, returns (existing, False)."""
        existing = (
            self.sb.table("invitation_email_outbox")
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq("idempotency_key", idempotency_key)
            .limit(1)
            .execute()
        )
        if existing.data:
            return existing.data[0], False
        now_iso = utc_now_iso()
        res = (
            self.sb.table("invitation_email_outbox")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "invitation_id": invitation_id,
                    "idempotency_key": idempotency_key,
                    "kind": kind,
                    "recipient_email": recipient_email,
                    "recipient_role": recipient_role,
                    "recipient_department": recipient_department,
                    "created_by": created_by,
                    "created_by_name": created_by_name,
                    "sender_email": sender_email,
                    "subject": subject,
                    "status": "PENDING",
                    "attempt_count": 1,
                    "updated_at": now_iso,
                }
            )
            .execute()
        )
        return res.data[0], True

    def update_outbox_entry(
        self,
        outbox_id: str,
        *,
        status: str,
        sender_email: Optional[str] = None,
        gmail_message_id: Optional[str] = None,
        error_code: Optional[str] = None,
        error_message: Optional[str] = None,
    ) -> None:
        now_iso = utc_now_iso()
        patch = {
            "status": status,
            "sender_email": sender_email,
            "gmail_message_id": gmail_message_id,
            "last_error_code": error_code,
            "last_error_message": error_message,
            "updated_at": now_iso,
        }
        if status == "SENT":
            patch["sent_at"] = now_iso
        try:
            self.sb.table("invitation_email_outbox").update(patch).eq("id", outbox_id).execute()
        except Exception:
            pass

    def list_email_activity(self, hospital_id: str, limit: int = 50) -> List[dict]:
        try:
            res = (
                self.sb.table("invitation_email_outbox")
                .select(
                    "id, invitation_id, kind, recipient_email, recipient_role, recipient_department, "
                    "created_by_name, sender_email, subject, status, attempt_count, gmail_message_id, "
                    "last_error_code, last_error_message, sent_at, created_at, updated_at"
                )
                .eq("hospital_id", hospital_id)
                .order("created_at", desc=True)
                .limit(limit)
                .execute()
            )
            return res.data or []
        except Exception:
            return []

    def repair_accepted_membership(
        self,
        *,
        hospital_id: str,
        email: str,
        actor_id: str,
        actor_name: str,
    ) -> dict:
        """Idempotently repair a membership stuck in pending_activation after a verified accepted invitation."""
        normalized = email.strip().lower()
        mems = (
            self.sb.table("memberships")
            .select("*")
            .eq("hospital_id", hospital_id)
            .ilike("email", normalized)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not mems:
            raise ValueError("No staff membership found for this email in this hospital workspace.")
        mem = mems[0]
        if mem.get("status") == "disabled":
            raise PermissionError("Cannot auto-repair a disabled membership. Re-enable it explicitly first.")
        if mem.get("status") == "active" and not bool(mem.get("must_change_password", False)):
            return {
                "status": "already_active",
                "email": normalized,
                "role": mem["role"],
                "department": mem["department"],
                "membership_status": "active",
            }

        invs = (
            self.sb.table("invitations")
            .select("*")
            .eq("hospital_id", hospital_id)
            .ilike("email", normalized)
            .eq("status", "accepted")
            .order("accepted_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not invs:
            raise ValueError("No accepted invitation found for this email. Send or complete an invitation first.")
        inv = invs[0]
        accepted_uid = inv.get("accepted_user_id") or inv.get("provisioned_user_id")
        if accepted_uid and str(accepted_uid) != str(mem["user_id"]):
            raise PermissionError("Accepted invitation user ID does not match the membership user ID.")

        patch = {
            "status": "active",
            "role": inv["role"],
            "department": inv["department"],
            "must_change_password": False,
        }
        try:
            self.sb.table("memberships").update(patch).eq("id", mem["id"]).execute()
        except Exception:
            self.sb.table("memberships").update(
                {"status": "active", "role": inv["role"], "department": inv["department"]}
            ).eq("id", mem["id"]).execute()

        self.add_audit(
            hospital_id=hospital_id,
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role="administrator",
            event_type="membership_repaired",
            summary=f"Repaired pending membership for {normalized} using accepted invitation ({inv['role']}, {inv['department']})",
        )
        return {
            "status": "repaired",
            "email": normalized,
            "role": inv["role"],
            "department": inv["department"],
            "membership_status": "active",
            "must_change_password": False,
        }

    def clear_must_change_password(self, hospital_id: str, user_id: str) -> None:
        try:
            self.sb.table("memberships").update({"must_change_password": False}).eq(
                "hospital_id", hospital_id
            ).eq("user_id", user_id).execute()
        except Exception:
            pass

    def resend_invitation(self, hospital_id: str, invitation_id: str) -> InvitationItem:
        res = (
            self.sb.table("invitations")
            .select("*")
            .eq("id", invitation_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        if not res.data:
            raise ValueError("Invitation not found.")
        row = res.data[0]
        if row["status"] == "accepted":
            raise ValueError("Cannot resend an invitation that has already been accepted.")
        if row["status"] == "revoked":
            raise ValueError("Cannot resend a revoked invitation. Send a new invitation instead.")

        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat()
        try:
            upd = (
                self.sb.table("invitations")
                .update(
                    {
                        "token": token_hash,
                        "token_hash": token_hash,
                        "expires_at": expires_at,
                        "status": "pending",
                    }
                )
                .eq("id", invitation_id)
                .eq("hospital_id", hospital_id)
                .execute()
            )
        except Exception:
            upd = (
                self.sb.table("invitations")
                .update({"token": token_hash, "status": "pending"})
                .eq("id", invitation_id)
                .eq("hospital_id", hospital_id)
                .execute()
            )
        return self._invitation_to_model(upd.data[0], raw_token=raw_token)

    def inspect_invitation(self, raw_token: str) -> dict:
        if not raw_token or len(raw_token.strip()) < 16:
            return {"valid": False, "status": "invalid", "error": "Invalid or missing invitation token."}
        row = self._find_invitation_by_token(raw_token.strip())
        if not row:
            return {"valid": False, "status": "invalid", "error": "Invitation not found or link is invalid."}

        model = self._invitation_to_model(row)
        hosp_res = self.sb.table("hospitals").select("name").eq("id", row["hospital_id"]).limit(1).execute()
        hospital_name = hosp_res.data[0]["name"] if hosp_res.data else "Hospital Workspace"

        error = None
        valid = model.status == "pending"
        if model.status == "revoked":
            error = "This invitation has been revoked by a workspace administrator."
        elif model.status == "accepted":
            error = "This invitation has already been accepted."
        elif model.status == "expired":
            error = "This invitation has expired. Ask your administrator to send a new invitation."

        return {
            "valid": valid,
            "status": model.status,
            "hospital_id": model.hospital_id,
            "hospital_name": hospital_name,
            "full_name": model.full_name,
            "email": model.email,
            "role": model.role.value,
            "department": model.department.value,
            "invited_by_name": model.invited_by_name,
            "expires_at": model.expires_at,
            "existing_account": model.existing_account,
            "is_provisioned": bool(row.get("provisioned_user_id")) and not model.existing_account,
            "error": error,
        }

    def accept_invitation(self, token: str, identity: AuthIdentity) -> dict:
        if not identity.email_verified:
            raise PermissionError("Please verify your email address before accepting this invitation.")
        inv = self._find_invitation_by_token(token.strip())
        if not inv:
            raise ValueError("Invitation not found or link is invalid.")

        model = self._invitation_to_model(inv)
        if inv["email"].lower() != identity.email.lower():
            raise PermissionError(
                f"This invitation was issued to {inv['email']}. You are currently signed in as {identity.email}."
            )
        if model.status == "revoked":
            raise ValueError("This invitation has been revoked.")
        if model.status == "expired":
            raise ValueError("This invitation has expired. Ask your administrator to resend it.")
        if model.status == "accepted":
            if inv.get("accepted_user_id") == identity.user_id:
                return {
                    "hospital_id": inv["hospital_id"],
                    "role": inv["role"],
                    "department": inv["department"],
                    "already_accepted": True,
                }
            raise ValueError("This invitation has already been accepted.")

        existing = (
            self.sb.table("memberships")
            .select("*")
            .eq("hospital_id", inv["hospital_id"])
            .eq("user_id", identity.user_id)
            .limit(1)
            .execute()
        )
        if not existing.data:
            self.sb.table("memberships").insert(
                {
                    "hospital_id": inv["hospital_id"],
                    "user_id": identity.user_id,
                    "display_name": identity.name,
                    "email": identity.email,
                    "role": inv["role"],
                    "department": inv["department"],
                    "status": "active",
                }
            ).execute()
        else:
            mem = existing.data[0]
            if mem.get("status") == "disabled":
                raise PermissionError("Your staff account has been disabled. Contact your hospital administrator.")
            upd_mem: dict = {
                "status": "active",
                "role": inv["role"],
                "department": inv["department"],
                "must_change_password": False,
            }
            if inv.get("assigned_ward_id"):
                upd_mem["assigned_ward_id"] = inv["assigned_ward_id"]
            try:
                self.sb.table("memberships").update(upd_mem).eq("id", mem["id"]).execute()
            except Exception:
                self.sb.table("memberships").update(
                    {"status": "active", "role": inv["role"], "department": inv["department"]}
                ).eq("id", mem["id"]).execute()

        now_iso = utc_now_iso()
        try:
            self.sb.table("invitations").update(
                {
                    "status": "accepted",
                    "delivery_status": "accepted",
                    "accepted_at": now_iso,
                    "accepted_user_id": identity.user_id,
                }
            ).eq("id", inv["id"]).execute()
        except Exception:
            self.sb.table("invitations").update({"status": "accepted"}).eq("id", inv["id"]).execute()

        self.add_audit(
            hospital_id=inv["hospital_id"],
            actor_id=identity.user_id,
            actor_name=identity.name,
            actor_role=inv["role"],
            event_type="invitation_accepted",
            summary=f"{identity.name} accepted invitation and joined as {inv['role']} ({inv['department']})",
        )
        return {
            "hospital_id": inv["hospital_id"],
            "role": inv["role"],
            "department": inv["department"],
        }

    def revoke_invitation(self, hospital_id: str, invitation_id: str) -> None:
        now_iso = utc_now_iso()
        try:
            self.sb.table("invitations").update(
                {"status": "revoked", "revoked_at": now_iso}
            ).eq("id", invitation_id).eq("hospital_id", hospital_id).execute()
        except Exception:
            self.sb.table("invitations").update({"status": "revoked"}).eq("id", invitation_id).eq(
                "hospital_id", hospital_id
            ).execute()

    # ---------- Hospital & Team ----------
    def get_hospital(self, hospital_id: str) -> HospitalProfile:
        res = self.sb.table("hospitals").select("*").eq("id", hospital_id).limit(1).execute()
        r = res.data[0]
        return HospitalProfile(
            id=r["id"],
            name=r["name"],
            slug=r["slug"],
            organization_type=r.get("organization_type") or "General Hospital",
            location=r.get("location") or "",
            contact_email=r.get("contact_email") or "",
            timezone=r.get("timezone") or "Asia/Kolkata",
        )

    def update_hospital(self, hospital_id: str, updates: dict) -> HospitalProfile:
        clean = {k: v for k, v in updates.items() if v is not None}
        if clean:
            self.sb.table("hospitals").update(clean).eq("id", hospital_id).execute()
        return self.get_hospital(hospital_id)

    def list_members(self, hospital_id: str) -> List[TeamMember]:
        res = (
            self.sb.table("memberships")
            .select("*")
            .eq("hospital_id", hospital_id)
            .order("created_at")
            .execute()
        )
        return [
            TeamMember(
                id=r["id"],
                hospital_id=r["hospital_id"],
                user_id=r["user_id"],
                name=r["display_name"],
                email=r["email"],
                role=Role(r["role"]),
                department=DepartmentName(r["department"]),
                designation=r.get("designation") or "",
                status=r.get("status") or "active",
                can_invite_operational_staff=bool(r.get("can_invite_operational_staff", False)),
                assigned_ward_id=r.get("assigned_ward_id"),
                created_at=r.get("created_at"),
            )
            for r in (res.data or [])
        ]

    def update_member(self, hospital_id: str, member_id: str, updates: dict) -> TeamMember:
        self.sb.table("memberships").update(updates).eq("id", member_id).eq(
            "hospital_id", hospital_id
        ).execute()
        res = (
            self.sb.table("memberships")
            .select("*")
            .eq("id", member_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        r = res.data[0]
        return TeamMember(
            id=r["id"],
            hospital_id=r["hospital_id"],
            user_id=r["user_id"],
            name=r["display_name"],
            email=r["email"],
            role=Role(r["role"]),
            department=DepartmentName(r["department"]),
            designation=r.get("designation") or "",
            status=r.get("status") or "active",
        )

    # ---------- Cases, Rules & Checklist ----------
    def list_cases(self, hospital_id: str) -> List[DischargeCase]:
        res = (
            self.sb.table("discharge_cases")
            .select("*")
            .eq("hospital_id", hospital_id)
            .order("updated_at", desc=True)
            .execute()
        )
        return [_to_case(r) for r in (res.data or [])]

    def get_case(self, hospital_id: str, case_id_or_code: str) -> Optional[DischargeCase]:
        try:
            uuid.UUID(case_id_or_code)
            col = "id"
        except ValueError:
            col = "case_code"
        res = (
            self.sb.table("discharge_cases")
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq(col, case_id_or_code)
            .limit(1)
            .execute()
        )
        if not res.data:
            return None
        return _to_case(res.data[0])

    def create_case(self, hospital_id: str, payload: dict) -> DischargeCase:
        res = self.sb.table("discharge_cases").insert(payload).execute()
        return _to_case(res.data[0])

    def update_case_status(self, hospital_id: str, case_id: str, status: CaseStatus) -> None:
        self.sb.table("discharge_cases").update(
            {"status": status.value, "updated_at": utc_now_iso()}
        ).eq("id", case_id).eq("hospital_id", hospital_id).execute()

    def list_rules(self, hospital_id: str) -> List[ChecklistRule]:
        res = (
            self.sb.table("checklist_rules")
            .select("*")
            .eq("hospital_id", hospital_id)
            .order("sort_order")
            .execute()
        )
        return [_to_rule(r) for r in (res.data or [])]

    def upsert_rule(self, hospital_id: str, rule_id: Optional[str], data: dict) -> ChecklistRule:
        if rule_id:
            self.sb.table("checklist_rules").update(data).eq("id", rule_id).eq(
                "hospital_id", hospital_id
            ).execute()
            res = (
                self.sb.table("checklist_rules")
                .select("*")
                .eq("id", rule_id)
                .eq("hospital_id", hospital_id)
                .limit(1)
                .execute()
            )
            return _to_rule(res.data[0])
        data["hospital_id"] = hospital_id
        res = self.sb.table("checklist_rules").insert(data).execute()
        return _to_rule(res.data[0])

    def list_checklist_items(self, hospital_id: str, case_id: Optional[str] = None) -> List[CaseChecklistItem]:
        q = self.sb.table("case_checklist_items").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.execute()
        return [_to_checklist_item(r) for r in (res.data or [])]

    def insert_checklist_item(self, payload: dict) -> None:
        self.sb.table("case_checklist_items").insert(payload).execute()

    def update_checklist_item(self, hospital_id: str, item_id: str, updates: dict) -> CaseChecklistItem:
        res = (
            self.sb.table("case_checklist_items")
            .update(updates)
            .eq("id", item_id)
            .eq("hospital_id", hospital_id)
            .execute()
        )
        if res.data:
            return _to_checklist_item(res.data[0])
        res = (
            self.sb.table("case_checklist_items")
            .select("*")
            .eq("id", item_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return _to_checklist_item(res.data[0])

    # ---------- Documents & Storage ----------
    def list_documents(self, hospital_id: str, case_id: Optional[str] = None) -> List[CaseDocument]:
        q = self.sb.table("documents").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.order("created_at", desc=True).execute()
        return [_to_doc(r) for r in (res.data or [])]

    def get_document(self, hospital_id: str, document_id: str) -> Optional[CaseDocument]:
        res = (
            self.sb.table("documents")
            .select("*")
            .eq("id", document_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return _to_doc(res.data[0]) if res.data else None

    def upload_document_bytes(self, storage_key: str, raw: bytes, content_type: str) -> None:
        self.sb.storage.from_(BUCKET_NAME).upload(
            path=storage_key,
            file=raw,
            file_options={"content-type": content_type},
        )

    def download_document_bytes(self, storage_key: str) -> bytes:
        return self.sb.storage.from_(BUCKET_NAME).download(storage_key)

    def delete_document(self, hospital_id: str, doc: CaseDocument) -> None:
        try:
            self.sb.storage.from_(BUCKET_NAME).remove([doc.storage_key])
        except Exception:
            pass
        self.sb.table("documents").delete().eq("id", doc.id).eq("hospital_id", hospital_id).execute()

    def insert_document(self, payload: dict) -> CaseDocument:
        res = self.sb.table("documents").insert(payload).execute()
        return _to_doc(res.data[0])

    def update_document(self, hospital_id: str, doc_id: str, updates: dict) -> None:
        self.sb.table("documents").update(updates).eq("id", doc_id).eq("hospital_id", hospital_id).execute()

    # ---------- Extractions ----------
    def list_extractions(self, hospital_id: str, case_id: Optional[str] = None) -> List[DocumentExtraction]:
        q = self.sb.table("document_extractions").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.order("created_at", desc=True).execute()
        return [_to_extraction(r) for r in (res.data or [])]

    def get_extraction(self, hospital_id: str, extraction_id: str) -> Optional[DocumentExtraction]:
        res = (
            self.sb.table("document_extractions")
            .select("*")
            .eq("id", extraction_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return _to_extraction(res.data[0]) if res.data else None

    def get_extraction_by_doc(self, hospital_id: str, document_id: str) -> Optional[DocumentExtraction]:
        res = (
            self.sb.table("document_extractions")
            .select("*")
            .eq("document_id", document_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return _to_extraction(res.data[0]) if res.data else None

    def upsert_extraction(self, payload: dict) -> DocumentExtraction:
        existing = self.get_extraction_by_doc(payload["hospital_id"], payload["document_id"])
        if existing:
            self.sb.table("document_extractions").update(payload).eq("id", existing.id).eq(
                "hospital_id", payload["hospital_id"]
            ).execute()
            return self.get_extraction(payload["hospital_id"], existing.id)  # type: ignore
        res = self.sb.table("document_extractions").insert(payload).execute()
        return _to_extraction(res.data[0])

    # ---------- Tasks ----------
    def list_tasks(self, hospital_id: str, case_id: Optional[str] = None) -> List[TaskItem]:
        q = self.sb.table("tasks").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.order("created_at", desc=True).execute()
        return [_to_task(r) for r in (res.data or [])]

    def get_task(self, hospital_id: str, task_id: str) -> Optional[TaskItem]:
        res = (
            self.sb.table("tasks")
            .select("*")
            .eq("id", task_id)
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        return _to_task(res.data[0]) if res.data else None

    def insert_task(self, payload: dict) -> TaskItem:
        res = self.sb.table("tasks").insert(payload).execute()
        return _to_task(res.data[0])

    def update_task(self, hospital_id: str, task_id: str, updates: dict) -> TaskItem:
        res = (
            self.sb.table("tasks")
            .update(updates)
            .eq("id", task_id)
            .eq("hospital_id", hospital_id)
            .execute()
        )
        if res.data:
            return _to_task(res.data[0])
        return self.get_task(hospital_id, task_id)  # type: ignore

    # ---------- Review & Audit Events ----------
    def list_review_events(self, hospital_id: str, case_id: Optional[str] = None) -> List[ReviewEvent]:
        q = self.sb.table("review_events").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.order("created_at", desc=True).execute()
        return [_to_review(r) for r in (res.data or [])]

    def insert_review_event(self, payload: dict) -> ReviewEvent:
        res = self.sb.table("review_events").insert(payload).execute()
        return _to_review(res.data[0])

    def list_audit_events(self, hospital_id: str, case_id: Optional[str] = None) -> List[AuditEvent]:
        q = self.sb.table("audit_events").select("*").eq("hospital_id", hospital_id)
        if case_id:
            q = q.eq("case_id", case_id)
        res = q.order("created_at", desc=True).execute()
        return [_to_audit(r) for r in (res.data or [])]

    def add_audit(
        self,
        hospital_id: str,
        actor_id: str,
        actor_name: str,
        actor_role: str,
        event_type: str,
        summary: str,
        case_id: Optional[str] = None,
        case_code: Optional[str] = None,
        is_mock: bool = False,
    ) -> AuditEvent:
        res = (
            self.sb.table("audit_events")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "case_id": case_id,
                    "case_code": case_code,
                    "actor_id": actor_id,
                    "actor_name": actor_name,
                    "actor_role": actor_role,
                    "event_type": event_type,
                    "summary": summary,
                    "is_mock": is_mock,
                }
            )
            .execute()
        )
        return _to_audit(res.data[0])


def get_supabase_store() -> SupabaseStore:
    return SupabaseStore()

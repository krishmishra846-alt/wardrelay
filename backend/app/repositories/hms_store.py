import threading
import uuid
from datetime import datetime, timezone
from typing import Any, List, Optional
from fastapi import HTTPException, status
from supabase import Client
from app.core.auth import get_supabase_admin


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


_hospital_locks_guard = threading.Lock()
_hospital_locks: dict[str, threading.Lock] = {}


def get_hospital_lock(hospital_id: str) -> threading.Lock:
    with _hospital_locks_guard:
        lock = _hospital_locks.get(hospital_id)
        if lock is None:
            lock = threading.Lock()
            _hospital_locks[hospital_id] = lock
        return lock


class HmsSupabaseStore:
    """Tenant-scoped Supabase repository for all multi-role HMS operations."""

    def __init__(self, sb: Client):
        self.sb = sb

    # Generic helpers
    def list_rows(self, table: str, hospital_id: str, filters: Optional[dict[str, Any]] = None, order_by: str = "created_at", desc: bool = True) -> List[dict]:
        q = self.sb.table(table).select("*").eq("hospital_id", hospital_id)
        if filters:
            for k, v in filters.items():
                if v is not None:
                    q = q.eq(k, v)
        res = q.order(order_by, desc=desc).execute()
        return list(res.data or [])

    def get_row(self, table: str, hospital_id: str, row_id: str) -> Optional[dict]:
        res = self.sb.table(table).select("*").eq("hospital_id", hospital_id).eq("id", row_id).limit(1).execute()
        return res.data[0] if res.data else None

    def find_by_idempotency(self, table: str, hospital_id: str, key: str) -> Optional[dict]:
        if not key:
            return None
        res = (
            self.sb.table(table)
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq("idempotency_key", key)
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None

    def insert_row(self, table: str, data: dict) -> dict:
        res = self.sb.table(table).insert(data).execute()
        return res.data[0]

    def update_row(self, table: str, hospital_id: str, row_id: str, updates: dict) -> Optional[dict]:
        res = (
            self.sb.table(table)
            .update({**updates, "updated_at": utc_now_iso()})
            .eq("hospital_id", hospital_id)
            .eq("id", row_id)
            .execute()
        )
        return res.data[0] if res.data else None

    def update_row_raw(self, table: str, hospital_id: str, row_id: str, updates: dict) -> Optional[dict]:
        res = (
            self.sb.table(table)
            .update(updates)
            .eq("hospital_id", hospital_id)
            .eq("id", row_id)
            .execute()
        )
        return res.data[0] if res.data else None

    def find_patient_by_uhid(self, uhid: str) -> Optional[dict]:
        res = (
            self.sb.table("patients")
            .select("*")
            .eq("uhid", uhid.strip().upper())
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None

    def find_slot_conflict(self, hospital_id: str, doctor_id: str, slot_key: str) -> Optional[dict]:
        res = (
            self.sb.table("appointments")
            .select("id, status")
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", doctor_id)
            .eq("slot_key", slot_key)
            .neq("status", "CANCELLED")
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None

    def allocate_bed_atomic(self, hospital_id: str, bed_id: str, patient_id: str, admission_id: str) -> bool:
        with get_hospital_lock(hospital_id):
            res = (
                self.sb.table("beds")
                .update(
                    {
                        "status": "OCCUPIED",
                        "current_patient_id": patient_id,
                        "current_admission_id": admission_id,
                        "updated_at": utc_now_iso(),
                    }
                )
                .eq("hospital_id", hospital_id)
                .eq("id", bed_id)
                .eq("status", "AVAILABLE")
                .execute()
            )
            return bool(res.data)

    def deduct_batch_atomic(self, hospital_id: str, batch_id: str, qty: int) -> int:
        if qty <= 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Quantity must be positive.")
        with get_hospital_lock(hospital_id):
            batch = self.get_row("inventory_batches", hospital_id, batch_id)
            if not batch:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inventory batch not found.")
            current_qty = int(batch["quantity_available"])
            if current_qty < qty:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Insufficient stock in batch {batch['batch_number']} (available: {current_qty}).",
                )
            new_qty = current_qty - qty
            res = (
                self.sb.table("inventory_batches")
                .update({"quantity_available": new_qty, "updated_at": utc_now_iso()})
                .eq("hospital_id", hospital_id)
                .eq("id", batch_id)
                .eq("quantity_available", current_qty)
                .execute()
            )
            if not res.data:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Inventory batch changed concurrently. Please retry.",
                )
            return new_qty

    def restock_batch_atomic(self, hospital_id: str, batch_id: str, qty: int) -> int:
        with get_hospital_lock(hospital_id):
            batch = self.get_row("inventory_batches", hospital_id, batch_id)
            if not batch:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inventory batch not found.")
            new_qty = int(batch["quantity_available"]) + qty
            self.sb.table("inventory_batches").update(
                {"quantity_available": new_qty, "updated_at": utc_now_iso()}
            ).eq("hospital_id", hospital_id).eq("id", batch_id).execute()
            return new_qty

    def emit_event_and_audit(
        self,
        *,
        hospital_id: str,
        actor_id: str,
        actor_name: str,
        actor_role: str,
        event_type: str,
        entity_id: str,
        summary: str,
        payload: Optional[dict] = None,
        idempotency_key: Optional[str] = None,
    ) -> None:
        now = utc_now_iso()
        idem = idempotency_key or f"{event_type}:{entity_id}:{uuid.uuid4().hex[:8]}"
        if not self.find_by_idempotency("event_outbox", hospital_id, idem):
            try:
                self.sb.table("event_outbox").insert(
                    {
                        "hospital_id": hospital_id,
                        "event_type": event_type,
                        "entity_id": entity_id,
                        "payload_json": payload or {},
                        "status": "processed",
                        "idempotency_key": idem,
                        "occurred_at": now,
                        "processed_at": now,
                    }
                ).execute()
            except Exception:
                pass
        try:
            self.sb.table("audit_events").insert(
                {
                    "hospital_id": hospital_id,
                    "actor_id": actor_id,
                    "actor_name": actor_name,
                    "actor_role": actor_role,
                    "event_type": event_type,
                    "summary": summary,
                    "is_mock": False,
                    "created_at": now,
                }
            ).execute()
        except Exception:
            pass

    def create_alert(
        self,
        *,
        hospital_id: str,
        target_roles: List[str],
        severity: str,
        alert_type: str,
        title: str,
        message: str,
        patient_id: Optional[str] = None,
        entity_id: Optional[str] = None,
    ) -> dict:
        return self.insert_row(
            "hms_alerts",
            {
                "hospital_id": hospital_id,
                "target_roles": target_roles,
                "patient_id": patient_id,
                "severity": severity,
                "alert_type": alert_type,
                "title": title,
                "message": message,
                "entity_id": entity_id,
            },
        )


def get_hms_store() -> HmsSupabaseStore:
    return HmsSupabaseStore(get_supabase_admin())

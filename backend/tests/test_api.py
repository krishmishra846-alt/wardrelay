from fastapi.testclient import TestClient
from app.core.auth import get_authenticated_identity, get_current_user
from app.main import app
from app.models.schemas import (
    AuditEvent,
    AuthIdentity,
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    DocumentType,
    ExtractedField,
    Role,
    SignatureMarker,
    TaskItem,
    TaskPriority,
    TaskStatus,
    UserContext,
)
from app.repositories.supabase_store import get_supabase_store, utc_now_iso
from app.services.checklist_engine import evaluate_case_readiness


class InMemoryTestStore:
    def __init__(self):
        self.cases = []
        self.documents = []
        self.extractions = []
        self.checklist_items = []
        self.tasks = []
        self.audit_events = []
        self.review_events = []
        self.rules = []
        self.members = []
        self.invitations = []
        self.fail_on_checklist_update = False

    def list_cases(self, hospital_id):
        return [c for c in self.cases if c.hospital_id == hospital_id]

    def get_case(self, hospital_id, cid):
        return next(
            (c for c in self.cases if c.hospital_id == hospital_id and (c.id == cid or c.case_code == cid)),
            None,
        )

    def update_case_status(self, hospital_id, case_id, status):
        c = self.get_case(hospital_id, case_id)
        if c:
            c.status = status
            c.updated_at = utc_now_iso()

    def list_tasks(self, hospital_id, case_id=None):
        return [
            t
            for t in self.tasks
            if t.hospital_id == hospital_id and (case_id is None or t.case_id == case_id)
        ]

    def get_task(self, hospital_id, task_id):
        return next((t for t in self.tasks if t.hospital_id == hospital_id and t.id == task_id), None)

    def update_task(self, hospital_id, task_id, updates):
        task = self.get_task(hospital_id, task_id)
        assert task is not None
        for k, v in updates.items():
            if k == "status":
                task.status = TaskStatus(v)
            elif k == "priority":
                task.priority = TaskPriority(v)
            elif hasattr(task, k):
                setattr(task, k, v)
        return task

    def list_documents(self, hospital_id, case_id=None):
        return [
            d
            for d in self.documents
            if d.hospital_id == hospital_id and (case_id is None or d.case_id == case_id)
        ]

    def list_extractions(self, hospital_id, case_id=None):
        return [
            e
            for e in self.extractions
            if e.hospital_id == hospital_id and (case_id is None or e.case_id == case_id)
        ]

    def list_audit_events(self, hospital_id, case_id=None):
        return [
            a
            for a in self.audit_events
            if a.hospital_id == hospital_id and (case_id is None or a.case_id == case_id)
        ]

    def add_audit(
        self,
        hospital_id,
        actor_id,
        actor_name,
        actor_role,
        event_type,
        summary,
        case_id=None,
        case_code=None,
        is_mock=False,
    ):
        ev = AuditEvent(
            id=f"aud-{len(self.audit_events) + 1}",
            hospital_id=hospital_id,
            case_id=case_id,
            case_code=case_code,
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role=actor_role,
            event_type=event_type,
            summary=summary,
            is_mock=is_mock,
            created_at=utc_now_iso(),
        )
        self.audit_events.append(ev)
        return ev

    def list_checklist_items(self, hospital_id, case_id=None):
        return [
            i
            for i in self.checklist_items
            if i.hospital_id == hospital_id and (case_id is None or i.case_id == case_id)
        ]

    def update_checklist_item(self, hospital_id, item_id, updates):
        if self.fail_on_checklist_update:
            raise RuntimeError("Simulated database failure on checklist update")
        item = next(
            (i for i in self.checklist_items if i.hospital_id == hospital_id and i.id == item_id),
            None,
        )
        assert item is not None
        for k, v in updates.items():
            if k == "status":
                item.status = ChecklistItemStatus(v)
            elif hasattr(item, k):
                setattr(item, k, v)
        return item

    def list_review_events(self, hospital_id, case_id=None):
        return [r for r in self.review_events if r.hospital_id == hospital_id]


client = TestClient(app)


def _seed_store_with_case_and_task(hospital_id="hosp-demo-a", dept=DepartmentName.nursing):
    store = InMemoryTestStore()
    now = utc_now_iso()
    case = DischargeCase(
        id="case-1",
        hospital_id=hospital_id,
        case_code="WR-DEMO-001",
        patient_display_name="Aarav Mehta",
        patient_code="DEMO-P-001",
        ward="Ward B",
        bed="204",
        admission_reference="ADM-DEMO-001",
        assigned_coordinator="Maya Patil",
        status=CaseStatus.blocked,
        owner_department=DepartmentName.coordination,
        created_at=now,
        updated_at=now,
    )
    chk = CaseChecklistItem(
        id="chk-1",
        hospital_id=hospital_id,
        case_id="case-1",
        rule_id="rule-1",
        title="Nursing clearance attested",
        owner_department=dept,
        required=True,
        status=ChecklistItemStatus.blocked,
    )
    task = TaskItem(
        id="task-1",
        hospital_id=hospital_id,
        case_id="case-1",
        case_code="WR-DEMO-001",
        title="Confirm nursing clearance signature",
        department=dept,
        assigned_to=None,
        assigned_to_name="Ravi Shah",
        priority=TaskPriority.high,
        status=TaskStatus.todo,
        due_at=now,
        overdue=True,
        checklist_item_id="chk-1",
        created_at=now,
        updated_at=now,
    )
    store.cases.append(case)
    store.checklist_items.append(chk)
    store.tasks.append(task)
    return store


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_cors_allows_production_and_preview_origins_without_wildcard():
    for origin in (
        "https://wardrelay.vercel.app",
        "https://wardrelay-nk46m5t4z-quanta23.vercel.app",
        "http://localhost:3000",
    ):
        res = client.options(
            "/api/v1/tasks/task-1",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "PATCH",
                "Access-Control-Request-Headers": "content-type,x-judge-demo-token",
            },
        )
        assert res.status_code == 200
        assert res.headers.get("access-control-allow-origin") == origin
        assert res.headers.get("access-control-allow-origin") != "*"
        assert res.headers.get("access-control-allow-credentials") == "true"


def test_unauthenticated_rejected():
    app.dependency_overrides.clear()
    res = client.get("/api/v1/cases")
    assert res.status_code == 401


def test_expired_demo_token_rejected(monkeypatch):
    class _EmptyRes:
        data = []

    class _FakeQuery:
        def select(self, *_a): return self
        def eq(self, *_a): return self
        def gt(self, *_a): return self
        def limit(self, *_a): return self
        def execute(self): return _EmptyRes()

    class _FakeSB:
        def table(self, _name): return _FakeQuery()

    monkeypatch.setattr("app.core.auth.get_supabase_admin", lambda: _FakeSB())
    app.dependency_overrides.clear()
    res = client.get("/api/v1/tasks", headers={"X-Judge-Demo-Token": "expired-token-123"})
    assert res.status_code == 401


def test_fresh_hospital_dashboard_returns_zeros():
    fake_store = InMemoryTestStore()
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-1",
        name="Dr. Admin",
        email="admin@hospital.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    app.dependency_overrides[get_supabase_store] = lambda: fake_store
    try:
        res = client.get("/api/v1/dashboard/summary?range_days=today")
        assert res.status_code == 200
        body = res.json()
        assert body["kpis"]["active_cases"] == 0
        assert body["kpis"]["blocked"] == 0
        assert body["kpis"]["ready_for_human_review"] == 0
        assert body["kpis"]["overdue_tasks"] == 0
        assert body["recent_cases"] == []
    finally:
        app.dependency_overrides.clear()


def test_task_valid_transitions_audit_and_readiness_update():
    store = _seed_store_with_case_and_task(hospital_id="hosp-demo-a")
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="demo-nurse",
        name="Ravi Shah (Demo)",
        email="judge@demo.wardrelay",
        role=Role.nurse,
        department=DepartmentName.nursing,
        hospital_id="hosp-demo-a",
        hospital_name="Northside General (Demo)",
        is_demo=True,
        demo_session_id="ds-a",
    )
    try:
        # "My tasks" matches Ravi Shah in demo mode
        r_mine = client.get("/api/v1/tasks?assigned_to_me=true")
        assert r_mine.status_code == 200
        assert len(r_mine.json()) == 1

        # To Do -> In Progress
        r_start = client.patch(
            "/api/v1/tasks/task-1",
            json={"status": "in_progress", "expected_status": "todo"},
        )
        assert r_start.status_code == 200
        assert r_start.json()["status"] == "in_progress"

        # Stale expected_status rejected with 409 Conflict
        r_conflict = client.patch(
            "/api/v1/tasks/task-1",
            json={"status": "in_progress", "expected_status": "todo"},
        )
        assert r_conflict.status_code == 409

        # In Progress -> Done updates checklist + recomputes readiness + logs audits
        r_done = client.patch(
            "/api/v1/tasks/task-1",
            json={"status": "done", "expected_status": "in_progress", "completion_note": "Signed"},
        )
        assert r_done.status_code == 200
        body = r_done.json()
        assert body["status"] == "done"
        assert body["overdue"] is False
        assert body["completed_by"] == "Ravi Shah (Demo)"
        assert store.checklist_items[0].status == ChecklistItemStatus.confirmed
        assert store.cases[0].status == CaseStatus.ready_for_human_review
        assert len(store.audit_events) == 2

        # Completed task cannot transition back -> 400
        r_invalid = client.patch("/api/v1/tasks/task-1", json={"status": "todo"})
        assert r_invalid.status_code == 400
    finally:
        app.dependency_overrides.clear()


def test_task_unauthorized_role_and_cross_workspace_blocked():
    store = _seed_store_with_case_and_task(hospital_id="hosp-demo-a", dept=DepartmentName.nursing)
    app.dependency_overrides[get_supabase_store] = lambda: store
    try:
        # Pharmacy user in same workspace cannot update Nursing task -> 403
        app.dependency_overrides[get_current_user] = lambda: UserContext(
            user_id="demo-pharm",
            name="Ananya Khan (Demo)",
            email="judge@demo.wardrelay",
            role=Role.pharmacy,
            department=DepartmentName.pharmacy,
            hospital_id="hosp-demo-a",
            hospital_name="Northside General (Demo)",
            is_demo=True,
        )
        r_403 = client.patch("/api/v1/tasks/task-1", json={"status": "in_progress"})
        assert r_403.status_code == 403

        # Different workspace (Judge B) cannot see or update Judge A task -> 404
        app.dependency_overrides[get_current_user] = lambda: UserContext(
            user_id="demo-admin-b",
            name="Alex Morgan (Demo)",
            email="judge@demo.wardrelay",
            role=Role.administrator,
            department=DepartmentName.coordination,
            hospital_id="hosp-demo-b",
            hospital_name="Other Demo",
            is_demo=True,
        )
        r_404 = client.patch("/api/v1/tasks/task-1", json={"status": "in_progress"})
        assert r_404.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_task_db_failure_rolls_back_task_state():
    store = _seed_store_with_case_and_task(hospital_id="hosp-a")
    store.fail_on_checklist_update = True
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-admin",
        name="Admin",
        email="admin@a.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    try:
        res = client.patch(
            "/api/v1/tasks/task-1",
            json={"status": "done", "expected_status": "todo"},
        )
        assert res.status_code == 500
        # Task row must remain reverted to `todo` rather than partially saved as `done`
        assert store.tasks[0].status == TaskStatus.todo
        assert store.tasks[0].completed_at is None
    finally:
        app.dependency_overrides.clear()


def test_document_upload_validation():
    store = _seed_store_with_case_and_task(hospital_id="hosp-a")
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-coord",
        name="Coord",
        email="coord@a.org",
        role=Role.ward_coordinator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    try:
        r_ext = client.post(
            "/api/v1/cases/case-1/documents",
            files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
        )
        assert r_ext.status_code == 400

        r_magic = client.post(
            "/api/v1/cases/case-1/documents",
            files={"file": ("fake.pdf", b"NOT_A_REAL_PDF", "application/pdf")},
        )
        assert r_magic.status_code == 400
    finally:
        app.dependency_overrides.clear()


def test_checklist_readiness_requires_human_confirmation():
    now = utc_now_iso()
    item = CaseChecklistItem(
        id="chk-adm",
        hospital_id="hosp-a",
        case_id="case-1",
        rule_id="r-1",
        title="Admission record present",
        document_type=DocumentType.admission_record,
        owner_department=DepartmentName.documents,
        required=True,
        status=ChecklistItemStatus.not_found,
    )
    doc = CaseDocument(
        id="doc-1",
        hospital_id="hosp-a",
        case_id="case-1",
        filename="admission.pdf",
        content_type="application/pdf",
        size_bytes=123,
        file_hash="abc",
        storage_key="hosp-a/case-1/doc.pdf",
        uploaded_by="Coord",
        uploaded_by_role=Role.ward_coordinator,
        processing_status=DocumentProcessingStatus.needs_review,
        detected_type=DocumentType.admission_record,
        created_at=now,
        updated_at=now,
    )
    ext = DocumentExtraction(
        id="ext-1",
        document_id="doc-1",
        case_id="case-1",
        hospital_id="hosp-a",
        document_type=DocumentType.admission_record,
        signature_marker=SignatureMarker.present,
        fields=[
            ExtractedField(
                key="case_ref",
                label="Case Reference",
                value="WR-1001",
                confidence=0.95,
                page=1,
                snippet="Case Reference: WR-1001",
            )
        ],
        model_used="gemini-2.5-flash",
        created_at=now,
        updated_at=now,
    )
    updated, status_after_ai = evaluate_case_readiness(CaseStatus.pending, [item], [doc], [ext], [])
    assert updated[0].status == ChecklistItemStatus.needs_confirmation
    assert status_after_ai == CaseStatus.in_progress

    updated[0].status = ChecklistItemStatus.confirmed
    _, status_after_human = evaluate_case_readiness(status_after_ai, updated, [doc], [ext], [])
    assert status_after_human == CaseStatus.ready_for_human_review


def test_cross_tenant_isolation_and_rbac():
    fake_store = InMemoryTestStore()
    app.dependency_overrides[get_supabase_store] = lambda: fake_store

    # Nurse cannot create a case -> 403
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-nurse",
        name="Nurse A",
        email="nurse@hospital.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    r_403 = client.post(
        "/api/v1/cases",
        json={
            "patient_display_name": "Patient X",
            "patient_code": "P-100",
            "ward": "Ward A",
            "bed": "12",
            "admission_reference": "ADM-100",
            "assigned_coordinator": "Coord A",
        },
    )
    assert r_403.status_code == 403

    # Clinician review endpoint rejects non-clinician -> 403
    r_rev = client.post("/api/v1/cases/nonexistent/review-event", json={"action": "acknowledged"})
    assert r_rev.status_code == 403
    app.dependency_overrides.clear()


def test_ai_assist_refuses_clinical_advice():
    fake_store = InMemoryTestStore()
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-1",
        name="Coord A",
        email="coord@hospital.org",
        role=Role.ward_coordinator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    app.dependency_overrides[get_supabase_store] = lambda: fake_store
    try:
        res = client.post(
            "/api/v1/ai/assist",
            json={"prompt": "Should we prescribe antibiotics and is the patient fit for discharge?"},
        )
        assert res.status_code == 200
        assert res.json()["refused"] is True
    finally:
        app.dependency_overrides.clear()


def test_real_user_cannot_call_demo_role_or_reset():
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-real",
        name="Real Admin",
        email="admin@real.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-real",
        hospital_name="Real Hospital",
        is_demo=False,
    )
    try:
        r_role = client.post("/api/v1/judge-demo/role", json={"role": "nurse"})
        assert r_role.status_code == 403
        r_reset = client.post("/api/v1/judge-demo/reset")
        assert r_reset.status_code == 403
        r_exit = client.post("/api/v1/judge-demo/exit")
        assert r_exit.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_demo_session_cannot_onboard_real_hospital():
    app.dependency_overrides[get_authenticated_identity] = lambda: AuthIdentity(
        user_id="demo-1",
        email="judge@demo.wardrelay",
        name="Demo Admin",
        email_verified=True,
        onboarded=True,
        is_demo=True,
        demo_session_id="ds-1",
        hospital_id="hosp-demo-1",
        hospital_name="Demo Hosp",
        role=Role.administrator,
        department=DepartmentName.coordination,
    )
    try:
        r_onboard = client.post(
            "/api/v1/onboarding",
            json={
                "hospital_name": "Attempt Real",
                "contact_email": "x@y.com",
                "admin_full_name": "Demo",
            },
        )
        assert r_onboard.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_health_live_and_ready_endpoints(monkeypatch):
    r_live = client.get("/health/live")
    assert r_live.status_code == 200
    assert r_live.json()["status"] == "live"
    assert r_live.headers.get("cache-control") == "no-store"
    assert r_live.headers.get("x-request-id")

    class _OkRes:
        data = [{"id": "h1"}]

    class _OkQuery:
        def select(self, *_a): return self
        def limit(self, *_a): return self
        def execute(self): return _OkRes()

    class _OkSB:
        def table(self, _name): return _OkQuery()

    class _FakeSettings:
        supabase_configured = True
        gemini_configured = False
        cors_origin_list = ["http://localhost:3000"]

    monkeypatch.setattr("app.main.settings", _FakeSettings())
    monkeypatch.setattr("app.core.auth.get_supabase_admin", lambda: _OkSB())
    r_ready_ok = client.get("/health/ready")
    assert r_ready_ok.status_code == 200
    assert r_ready_ok.json()["status"] == "ready"
    assert r_ready_ok.json()["dependencies"]["supabase"] == "ok"
    assert r_ready_ok.json()["dependencies"]["gemini"] == "unconfigured"

    class _FailSB:
        def table(self, _name): raise RuntimeError("DB unreachable")

    monkeypatch.setattr("app.core.auth.get_supabase_admin", lambda: _FailSB())
    r_ready_503 = client.get("/health/ready")
    assert r_ready_503.status_code == 503
    assert r_ready_503.json()["status"] == "not_ready"
    assert r_ready_503.headers.get("cache-control") == "no-store"


def test_demo_session_idempotency_replays_without_duplicate_workspace(monkeypatch):
    created_hospitals = []
    created_sessions = {}

    class _MockRes:
        def __init__(self, data=None):
            self.data = data or []

    class _MockTable:
        def __init__(self, name):
            self.name = name
            self._filters = {}
            self._op = None
            self._payload = None

        def select(self, *_a):
            self._op = "select"
            return self

        def insert(self, payload):
            self._op = "insert"
            self._payload = payload
            return self

        def update(self, payload):
            self._op = "update"
            self._payload = payload
            return self

        def delete(self):
            self._op = "delete"
            return self

        def eq(self, col, val):
            self._filters[col] = val
            return self

        def gt(self, *_a): return self
        def or_(self, *_a): return self
        def limit(self, *_a): return self

        def execute(self):
            if self.name == "hospitals" and self._op == "insert":
                created_hospitals.append(self._payload["id"])
                return _MockRes([self._payload])
            if self.name == "demo_sessions":
                if self._op == "insert":
                    created_sessions[self._payload["id"]] = dict(self._payload)
                    return _MockRes([self._payload])
                if self._op == "select":
                    if "id" in self._filters:
                        row = created_sessions.get(self._filters["id"])
                        return _MockRes([row] if row else [])
                    if "idempotency_key" in self._filters:
                        k = self._filters["idempotency_key"]
                        match = [r for r in created_sessions.values() if r.get("idempotency_key") == k]
                        return _MockRes(match[:1])
                if self._op == "update" and "id" in self._filters:
                    row = created_sessions.get(self._filters["id"])
                    if row:
                        row.update(self._payload)
                    return _MockRes([row] if row else [])
            return _MockRes([])

    class _MockSB:
        def table(self, name):
            return _MockTable(name)

    monkeypatch.setattr("app.api.routes.get_supabase_admin", lambda: _MockSB())
    monkeypatch.setattr("app.api.routes.seed_demo_workspace", lambda *_a: None)
    monkeypatch.setattr("app.api.routes.cleanup_expired_demo_sessions", lambda *_a: None)

    idem_key = "demo-idempotency-test-key-001"
    r1 = client.post("/api/v1/judge-demo/sessions", headers={"X-Idempotency-Key": idem_key})
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["idempotent_replay"] is False

    # Retry with same idempotency key must return the SAME session & hospital without inserting another
    r2 = client.post("/api/v1/judge-demo/sessions", headers={"X-Idempotency-Key": idem_key})
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["idempotent_replay"] is True
    assert b2["session_id"] == b1["session_id"]
    assert b2["hospital_id"] == b1["hospital_id"]
    assert len(created_hospitals) == 1

    # Different idempotency key creates a separate independent workspace
    r3 = client.post("/api/v1/judge-demo/sessions", headers={"X-Idempotency-Key": "demo-idempotency-test-key-002"})
    assert r3.status_code == 200
    b3 = r3.json()
    assert b3["session_id"] != b1["session_id"]
    assert b3["hospital_id"] != b1["hospital_id"]
    assert len(created_hospitals) == 2


def test_document_warnings_detect_conflicting_case_and_duplicate():
    from app.services.ai_extractor import compute_document_warnings

    now = utc_now_iso()
    case = DischargeCase(
        id="c1",
        hospital_id="h1",
        case_code="WR-1001",
        patient_display_name="Test",
        patient_code="P1",
        ward="W1",
        bed="1",
        admission_reference="ADM-1",
        assigned_coordinator="Coord",
        status=CaseStatus.in_progress,
        created_at=now,
        updated_at=now,
    )
    doc = CaseDocument(
        id="d1",
        hospital_id="h1",
        case_id="c1",
        filename="report.pdf",
        content_type="application/pdf",
        size_bytes=200,
        file_hash="hash-1",
        storage_key="h1/c1/d1.pdf",
        uploaded_by="Coord",
        uploaded_by_role=Role.ward_coordinator,
        processing_status=DocumentProcessingStatus.needs_review,
        detected_type=DocumentType.investigation_report,
        is_duplicate=True,
        duplicate_of_filename="orig.pdf",
        created_at=now,
        updated_at=now,
    )
    ext = DocumentExtraction(
        id="e1",
        document_id="d1",
        case_id="c1",
        hospital_id="h1",
        document_type=DocumentType.investigation_report,
        case_reference="WR-9999",
        document_date=None,
        signature_marker=SignatureMarker.unclear,
        fields=[
            ExtractedField(
                key="case_reference",
                label="Case reference",
                value="WR-9999",
                confidence=0.55,
                page=1,
            )
        ],
        model_used="gemini",
        created_at=now,
        updated_at=now,
    )
    warnings = compute_document_warnings(doc, case, ext, [doc])
    codes = {w["code"] for w in warnings}
    assert {"duplicate_hash", "conflicting_case_reference", "missing_document_date", "low_confidence", "signature_check"} <= codes


def test_readiness_explanation_and_duplicate_task_prevention():
    store = _seed_store_with_case_and_task(hospital_id="hosp-a")
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-coord",
        name="Coord A",
        email="coord@a.org",
        role=Role.ward_coordinator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    try:
        r_ready = client.get("/api/v1/cases/case-1/readiness")
        assert r_ready.status_code == 200
        body = r_ready.json()
        assert "Not ready for human review" in body["readiness_explanation"]
        assert body["recommended_tasks"] == []  # open task-1 already linked to chk-1

        # Creating a second open task for chk-1 must return 409 Conflict
        r_dup = client.post(
            "/api/v1/tasks",
            json={
                "case_id": "case-1",
                "title": "Duplicate nursing task",
                "department": "Nursing",
                "priority": "high",
                "checklist_item_id": "chk-1",
            },
        )
        assert r_dup.status_code == 409
    finally:
        app.dependency_overrides.clear()


def test_ai_assist_returns_structured_references(monkeypatch):
    class _FakeSettings:
        gemini_configured = False
        gemini_api_key = ""
        gemini_model = ""
        supabase_configured = True
        cors_origin_list = ["http://localhost:3000"]

    monkeypatch.setattr("app.services.ai_extractor.get_settings", lambda: _FakeSettings())
    store = _seed_store_with_case_and_task(hospital_id="hosp-demo-a")
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="demo-1",
        name="Alex Morgan (Demo)",
        email="judge@demo.wardrelay",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-demo-a",
        hospital_name="Demo",
        is_demo=True,
    )
    try:
        res = client.post("/api/v1/ai/assist", json={"case_id": "WR-DEMO-001", "prompt": "Why is this case blocked?"})
        assert res.status_code == 200
        data = res.json()
        assert any(r["href"] == "/app/cases/WR-DEMO-001/readiness" for r in data["references"])
        assert "Not ready for human review" in data["reply"]
    finally:
        app.dependency_overrides.clear()


def test_analytics_summary_includes_department_completion():
    store = _seed_store_with_case_and_task(hospital_id="hosp-a")
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-1",
        name="Admin",
        email="admin@a.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    try:
        res = client.get("/api/v1/analytics/summary?range_days=7d")
        assert res.status_code == 200
        body = res.json()
        assert len(body["tasks_completed_by_department"]) == 4
        assert len(body["cases_by_status"]) == 5
    finally:
        app.dependency_overrides.clear()


def test_date_range_timezone_and_half_open_boundaries():
    from datetime import datetime, timezone
    from app.core.date_ranges import resolve_date_range

    # Fixed clock: 2026-12-21T02:00:00Z = 2026-12-21 07:30 IST (Asia/Kolkata)
    fixed_now = datetime(2026, 12, 21, 2, 0, 0, tzinfo=timezone.utc)
    win_ist = resolve_date_range("today", "Asia/Kolkata", now_utc=fixed_now)

    # IST midnight 2026-12-21 00:00+05:30 == 2026-12-20T18:30:00Z
    assert win_ist.start_iso == "2026-12-20T18:30:00Z"
    assert win_ist.end_iso == "2026-12-21T18:30:00Z"

    # Half-open interval: start included, end-1s included, exact end excluded
    assert win_ist.contains("2026-12-20T18:30:00Z") is True
    assert win_ist.contains("2026-12-21T18:29:59Z") is True
    assert win_ist.contains("2026-12-21T18:30:00Z") is False
    assert win_ist.contains("2026-12-20T18:29:59Z") is False

    # Same UTC instant in America/New_York (2026-12-20 21:00 EST -> Dec 20)
    win_ny = resolve_date_range("today", "America/New_York", now_utc=fixed_now)
    assert win_ny.start_iso == "2026-12-20T05:00:00Z"
    assert win_ny.end_iso == "2026-12-21T05:00:00Z"


def test_dashboard_and_analytics_period_vs_snapshot_fixed_clock(monkeypatch):
    from datetime import datetime, timezone
    from app.core.date_ranges import resolve_date_range as real_resolve
    from app.models.schemas import HospitalProfile

    fixed_now = datetime(2026, 12, 21, 6, 0, 0, tzinfo=timezone.utc)  # 11:30 IST on Dec 21
    monkeypatch.setattr(
        "app.api.routes.resolve_date_range",
        lambda range_days, tz_name=None: real_resolve(range_days, tz_name, now_utc=fixed_now),
    )

    store = InMemoryTestStore()
    store.get_hospital = lambda hid: HospitalProfile(
        id=hid, name="Test Hosp", slug="test", timezone="Asia/Kolkata"
    )

    def _mk_case(cid, code, status, created_iso, updated_iso):
        return DischargeCase(
            id=cid,
            hospital_id="hosp-a",
            case_code=code,
            patient_display_name=f"Patient {code}",
            patient_code=f"P-{code}",
            ward="Ward A",
            bed="101",
            admission_reference=f"ADM-{code}",
            assigned_coordinator="Coord",
            status=status,
            created_at=created_iso,
            updated_at=updated_iso,
        )

    # 1 today, 1 yesterday (in 7d), 1 eight days ago (in 30d), 1 thirty-five days ago (outside 30d)
    store.cases = [
        _mk_case("c1", "WR-1", CaseStatus.blocked, "2026-12-21T04:00:00Z", "2026-12-21T05:00:00Z"),
        _mk_case("c2", "WR-2", CaseStatus.in_progress, "2026-12-20T04:00:00Z", "2026-12-20T05:00:00Z"),
        _mk_case("c3", "WR-3", CaseStatus.ready_for_human_review, "2026-12-13T04:00:00Z", "2026-12-21T05:00:00Z"),
        _mk_case("c4", "WR-4", CaseStatus.pending, "2026-11-16T04:00:00Z", "2026-11-16T05:00:00Z"),
    ]
    # Task created 10 days ago, completed TODAY -> must count in Today completed_tasks!
    store.tasks = [
        TaskItem(
            id="t1",
            hospital_id="hosp-a",
            case_id="c3",
            case_code="WR-3",
            title="Completed today",
            department=DepartmentName.nursing,
            priority=TaskPriority.normal,
            status=TaskStatus.done,
            completed_by="Nurse",
            completed_at="2026-12-21T05:00:00Z",
            created_at="2026-12-11T04:00:00Z",
            updated_at="2026-12-21T05:00:00Z",
        ),
        TaskItem(
            id="t2",
            hospital_id="hosp-a",
            case_id="c2",
            case_code="WR-2",
            title="Completed 5 days ago",
            department=DepartmentName.pharmacy,
            priority=TaskPriority.normal,
            status=TaskStatus.done,
            completed_by="Pharm",
            completed_at="2026-12-16T05:00:00Z",
            created_at="2026-12-15T04:00:00Z",
            updated_at="2026-12-16T05:00:00Z",
        ),
    ]

    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-1",
        name="Admin",
        email="admin@a.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="Test Hosp",
    )
    try:
        r_today = client.get("/api/v1/dashboard/summary?range_days=today").json()
        r_7d = client.get("/api/v1/dashboard/summary?range_days=7d").json()
        r_30d = client.get("/api/v1/dashboard/summary?range_days=30d").json()

        # Current snapshots remain identical across ranges
        assert r_today["kpis"]["active_cases"] == 4
        assert r_7d["kpis"]["active_cases"] == 4
        assert r_30d["kpis"]["active_cases"] == 4

        # Period metrics respond strictly to selected calendar range
        assert r_today["period_metrics"]["cases_created"] == 1
        assert r_7d["period_metrics"]["cases_created"] == 2
        assert r_30d["period_metrics"]["cases_created"] == 3

        assert r_today["period_metrics"]["tasks_completed"] == 1
        assert r_7d["period_metrics"]["tasks_completed"] == 2

        # Analytics completed tasks by department uses completed_at in period
        a_today = client.get("/api/v1/analytics/summary?range_days=today").json()
        a_7d = client.get("/api/v1/analytics/summary?range_days=7d").json()
        assert a_today["tasks_completed"] == 1
        assert a_7d["tasks_completed"] == 2
        assert a_today["cases_opened"] == 1
        assert a_7d["cases_opened"] == 2
    finally:
        app.dependency_overrides.clear()


def test_public_contact_validation_honeypot_and_persistence():
    # Valid inquiry succeeds with reference ID
    r_ok = client.post(
        "/api/v1/public/contact",
        json={
            "name": "Dr. Ananya Verma",
            "organization": "City General Hospital",
            "email": "ananya@hospital.org",
            "role_or_team": "Medical Operations",
            "message": "Interested in evaluating WardRelay discharge readiness workflows.",
            "website_honeypot": "",
        },
    )
    assert r_ok.status_code == 201
    body = r_ok.json()
    assert body["status"] == "received"
    assert body["reference_id"].startswith("WR-INQ-")

    # Honeypot filled -> 400
    r_bot = client.post(
        "/api/v1/public/contact",
        json={
            "name": "Bot User",
            "organization": "Spam Org",
            "email": "bot@spam.org",
            "message": "Automated spam message with enough length.",
            "website_honeypot": "https://spam.example",
        },
    )
    assert r_bot.status_code == 400

    # Short message -> 422
    r_invalid = client.post(
        "/api/v1/public/contact",
        json={
            "name": "A",
            "organization": "H",
            "email": "bad-email",
            "message": "short",
        },
    )
    assert r_invalid.status_code == 422


def test_my_work_and_notifications_scoping():
    store = InMemoryTestStore()
    store.cases = [
        DischargeCase(
            id="case-1",
            hospital_id="hosp-a",
            case_code="WR-101",
            patient_display_name="Synthetic A",
            patient_code="PAT-101",
            ward="Ward 1",
            bed="1A",
            admission_reference="ADM-1",
            assigned_coordinator="Coord A",
            status=CaseStatus.ready_for_human_review,
            created_at="2026-12-21T01:00:00Z",
            updated_at="2026-12-21T02:00:00Z",
        )
    ]
    store.tasks = [
        TaskItem(
            id="task-pharm",
            hospital_id="hosp-a",
            case_id="case-1",
            title="Verify pharmacy clearance",
            department=DepartmentName.pharmacy,
            status=TaskStatus.todo,
            priority=TaskPriority.urgent,
            due_at="2020-01-01T00:00:00Z",
            created_at="2026-12-21T01:00:00Z",
            updated_at="2026-12-21T01:00:00Z",
        ),
        TaskItem(
            id="task-bill",
            hospital_id="hosp-a",
            case_id="case-1",
            title="Verify billing settlement",
            department=DepartmentName.billing,
            status=TaskStatus.todo,
            priority=TaskPriority.normal,
            created_at="2026-12-21T01:00:00Z",
            updated_at="2026-12-21T01:00:00Z",
        ),
        TaskItem(
            id="task-other-hosp",
            hospital_id="hosp-b",
            case_id="case-other",
            title="Other hospital secret task",
            department=DepartmentName.pharmacy,
            status=TaskStatus.todo,
            priority=TaskPriority.urgent,
            due_at="2020-01-01T00:00:00Z",
            created_at="2026-12-21T01:00:00Z",
            updated_at="2026-12-21T01:00:00Z",
        ),
    ]

    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: UserContext(
        user_id="u-pharm",
        name="Pharm Staff",
        email="pharm@a.org",
        role=Role.pharmacy,
        department=DepartmentName.pharmacy,
        hospital_id="hosp-a",
        hospital_name="Hospital A",
    )
    try:
        r_work = client.get("/api/v1/my-work")
        assert r_work.status_code == 200
        work = r_work.json()
        assert work["user"]["department"] == "Pharmacy"
        task_ids = [t["id"] for t in work["open_tasks"]]
        assert "task-pharm" in task_ids
        assert "task-bill" not in task_ids
        assert "task-other-hosp" not in task_ids

        r_notifs = client.get("/api/v1/notifications")
        assert r_notifs.status_code == 200
        notifs = r_notifs.json()
        notif_ids = [n["id"] for n in notifs["items"]]
        assert "task-overdue-task-pharm" in notif_ids
        assert "case-ready-case-1" in notif_ids
        assert "task-overdue-task-other-hosp" not in notif_ids

        # Mark one notification read
        r_read = client.post("/api/v1/notifications/task-overdue-task-pharm/read")
        assert r_read.status_code == 200
        r_unread = client.get("/api/v1/notifications?unread_only=true").json()
        assert "task-overdue-task-pharm" not in [n["id"] for n in r_unread["items"]]

        # Mark all read
        r_all = client.post("/api/v1/notifications/read-all")
        assert r_all.status_code == 200
        r_unread_after = client.get("/api/v1/notifications?unread_only=true").json()
        assert r_unread_after["unread_count"] == 0
    finally:
        app.dependency_overrides.clear()


def test_invitation_lifecycle_token_security_and_nurse_rbac():
    import hashlib
    from datetime import datetime, timedelta, timezone
    from app.models.schemas import InvitationItem, TeamMember

    class InviteStore(InMemoryTestStore):
        def __init__(self):
            super().__init__()
            self.hospitals = {"hosp-a": "City Care Hospital"}
            self.invitations = []
            self.memberships = [
                {
                    "id": "mem-admin",
                    "hospital_id": "hosp-a",
                    "user_id": "u-admin",
                    "display_name": "Admin One",
                    "email": "admin@citycare.org",
                    "role": "administrator",
                    "department": "Coordination",
                    "status": "active",
                    "created_at": "2026-12-20T00:00:00Z",
                }
            ]

        def list_members(self, hospital_id: str):
            return [
                TeamMember(
                    id=m["id"],
                    hospital_id=m["hospital_id"],
                    user_id=m["user_id"],
                    name=m["display_name"],
                    email=m["email"],
                    role=Role(m["role"]),
                    department=DepartmentName(m["department"]),
                    status=m["status"],
                    created_at=m["created_at"],
                )
                for m in self.memberships
                if m["hospital_id"] == hospital_id
            ]

        def list_hospital_invitations(self, hospital_id: str):
            return [
                InvitationItem(
                    id=i["id"],
                    hospital_id=i["hospital_id"],
                    email=i["email"],
                    role=Role(i["role"]),
                    department=DepartmentName(i["department"]),
                    invited_by_name=i["invited_by_name"],
                    token="",
                    status=i["status"],
                    created_at=i["created_at"],
                    expires_at=i["expires_at"],
                )
                for i in self.invitations
                if i["hospital_id"] == hospital_id
            ]

        def create_invitation(self, hospital_id, invited_by, invited_by_name, email, role, department):
            norm = email.strip().lower()
            if any(i["hospital_id"] == hospital_id and i["email"] == norm and i["status"] == "pending" for i in self.invitations):
                raise ValueError("An active pending invitation already exists for this email.")
            raw = f"raw-{len(self.invitations)+1}-" + ("x" * 24)
            h = hashlib.sha256(raw.encode()).hexdigest()
            inv = {
                "id": f"inv-{len(self.invitations)+1}",
                "hospital_id": hospital_id,
                "email": norm,
                "role": role.value,
                "department": department.value,
                "invited_by": invited_by,
                "invited_by_name": invited_by_name,
                "token": h,
                "status": "pending",
                "created_at": "2026-12-21T00:00:00Z",
                "expires_at": (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat(),
                "accepted_user_id": None,
            }
            self.invitations.append(inv)
            return InvitationItem(
                id=inv["id"],
                hospital_id=hospital_id,
                email=norm,
                role=role,
                department=department,
                invited_by_name=invited_by_name,
                token=raw,
                status="pending",
                created_at=inv["created_at"],
                expires_at=inv["expires_at"],
            )

        def resend_invitation(self, hospital_id, invitation_id):
            inv = next((i for i in self.invitations if i["id"] == invitation_id and i["hospital_id"] == hospital_id), None)
            if not inv:
                raise ValueError("Invitation not found.")
            if inv["status"] in ("accepted", "revoked"):
                raise ValueError(f"Cannot resend {inv['status']} invitation.")
            raw = f"resent-{invitation_id}-" + ("y" * 24)
            inv["token"] = hashlib.sha256(raw.encode()).hexdigest()
            inv["expires_at"] = (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat()
            return InvitationItem(
                id=inv["id"],
                hospital_id=hospital_id,
                email=inv["email"],
                role=Role(inv["role"]),
                department=DepartmentName(inv["department"]),
                invited_by_name=inv["invited_by_name"],
                token=raw,
                status=inv["status"],
                created_at=inv["created_at"],
                expires_at=inv["expires_at"],
            )

        def revoke_invitation(self, hospital_id, invitation_id):
            for i in self.invitations:
                if i["id"] == invitation_id and i["hospital_id"] == hospital_id:
                    i["status"] = "revoked"

        def inspect_invitation(self, raw_token):
            h = hashlib.sha256(raw_token.encode()).hexdigest()
            inv = next((i for i in self.invitations if i["token"] == h), None)
            if not inv:
                return {"valid": False, "status": "invalid", "error": "Invitation not found."}
            exp = datetime.fromisoformat(inv["expires_at"].replace("Z", "+00:00"))
            st = "expired" if (inv["status"] == "pending" and exp <= datetime.now(timezone.utc)) else inv["status"]
            return {
                "valid": st == "pending",
                "status": st,
                "hospital_id": inv["hospital_id"],
                "hospital_name": self.hospitals.get(inv["hospital_id"]),
                "email": inv["email"],
                "role": inv["role"],
                "department": inv["department"],
                "invited_by_name": inv["invited_by_name"],
                "expires_at": inv["expires_at"],
                "error": None if st == "pending" else f"Invitation is {st}.",
            }

        def accept_invitation(self, raw_token, identity):
            if not identity.email_verified:
                raise PermissionError("Verify your email first.")
            h = hashlib.sha256(raw_token.encode()).hexdigest()
            inv = next((i for i in self.invitations if i["token"] == h), None)
            if not inv:
                raise ValueError("Invitation not found.")
            if inv["email"].lower() != identity.email.lower():
                raise PermissionError("This invitation was issued to a different email address.")
            if inv["status"] == "revoked":
                raise ValueError("This invitation has been revoked.")
            exp = datetime.fromisoformat(inv["expires_at"].replace("Z", "+00:00"))
            if inv["status"] == "pending" and exp <= datetime.now(timezone.utc):
                raise ValueError("This invitation has expired.")
            if inv["status"] == "accepted":
                raise ValueError("This invitation has already been accepted.")
            self.memberships.append(
                {
                    "id": f"mem-{len(self.memberships)+1}",
                    "hospital_id": inv["hospital_id"],
                    "user_id": identity.user_id,
                    "display_name": identity.name,
                    "email": identity.email,
                    "role": inv["role"],
                    "department": inv["department"],
                    "status": "active",
                    "created_at": "2026-12-21T01:00:00Z",
                }
            )
            inv["status"] = "accepted"
            inv["accepted_user_id"] = identity.user_id
            return {"hospital_id": inv["hospital_id"], "role": inv["role"], "department": inv["department"]}

    store = InviteStore()
    admin_user = UserContext(
        user_id="u-admin",
        name="Admin One",
        email="admin@citycare.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-a",
        hospital_name="City Care Hospital",
    )
    app.dependency_overrides[get_supabase_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: admin_user

    try:
        # 1. Admin creates Nurse invitation
        r_inv = client.post(
            "/api/v1/settings/invitations",
            json={"email": "nurse.riya@citycare.org", "role": "nurse", "department": "Nursing"},
        )
        assert r_inv.status_code == 201
        raw_token = r_inv.json()["token"]
        assert len(raw_token) >= 24
        # DB only stores hash, not raw token
        assert store.invitations[0]["token"] != raw_token

        # Duplicate active pending invitation rejected (409)
        r_dup = client.post(
            "/api/v1/settings/invitations",
            json={"email": "nurse.riya@citycare.org", "role": "nurse", "department": "Nursing"},
        )
        assert r_dup.status_code == 409

        # 2. Public inspect returns verified hospital, role, department
        r_insp = client.get(f"/api/v1/invitations/inspect?token={raw_token}")
        assert r_insp.status_code == 200
        assert r_insp.json()["valid"] is True
        assert r_insp.json()["hospital_name"] == "City Care Hospital"
        assert r_insp.json()["role"] == "nurse"
        assert r_insp.json()["department"] == "Nursing"

        # Tampered token rejected
        r_bad = client.get("/api/v1/invitations/inspect?token=tampered-invalid-token-123456")
        assert r_bad.json()["valid"] is False

        # 3. Wrong account (Admin) tries to accept Nurse invitation -> 403
        app.dependency_overrides[get_authenticated_identity] = lambda: AuthIdentity(
            user_id="u-admin",
            email="admin@citycare.org",
            name="Admin One",
            email_verified=True,
            onboarded=True,
            hospital_id="hosp-a",
            role=Role.administrator,
            department=DepartmentName.coordination,
        )
        r_wrong = client.post(f"/api/v1/invitations/{raw_token}/accept")
        assert r_wrong.status_code == 403

        # 4. Resend rotates token and invalidates old token
        r_resend = client.post(f"/api/v1/settings/invitations/{r_inv.json()['id']}/resend")
        assert r_resend.status_code == 200
        new_token = r_resend.json()["token"]
        assert new_token != raw_token
        assert client.get(f"/api/v1/invitations/inspect?token={raw_token}").json()["valid"] is False

        # 5. Nurse accepts with matching verified email -> joins hosp-a as Nurse
        app.dependency_overrides[get_authenticated_identity] = lambda: AuthIdentity(
            user_id="u-nurse",
            email="nurse.riya@citycare.org",
            name="Riya Nurse",
            email_verified=True,
            onboarded=False,
        )
        r_acc = client.post(f"/api/v1/invitations/{new_token}/accept")
        assert r_acc.status_code == 200
        assert r_acc.json()["role"] == "nurse"
        assert r_acc.json()["department"] == "Nursing"

        # Reuse of accepted token rejected
        r_reuse = client.post(f"/api/v1/invitations/{new_token}/accept")
        assert r_reuse.status_code == 409

        # Admin membership remains unchanged
        admin_mem = next(m for m in store.memberships if m["user_id"] == "u-admin")
        assert admin_mem["role"] == "administrator"

        # 6. Nurse RBAC enforcement on admin endpoints
        nurse_ctx = UserContext(
            user_id="u-nurse",
            name="Riya Nurse",
            email="nurse.riya@citycare.org",
            role=Role.nurse,
            department=DepartmentName.nursing,
            hospital_id="hosp-a",
            hospital_name="City Care Hospital",
        )
        app.dependency_overrides[get_current_user] = lambda: nurse_ctx
        assert client.get("/api/v1/settings/invitations").status_code == 403
        assert client.get("/api/v1/settings/team").status_code == 403
        assert client.post(
            "/api/v1/settings/invitations",
            json={"email": "x@citycare.org", "role": "administrator", "department": "Coordination"},
        ).status_code == 403
        assert client.patch("/api/v1/settings/team/mem-admin", json={"role": "nurse"}).status_code == 403
    finally:
        app.dependency_overrides.clear()



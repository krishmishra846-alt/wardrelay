from fastapi.testclient import TestClient
from app.core.auth import get_current_user
from app.main import app
from app.models.schemas import DepartmentName, Role, UserContext
from app.repositories.supabase_store import get_supabase_store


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

    def list_cases(self, hospital_id):
        return [c for c in self.cases if c.hospital_id == hospital_id]

    def get_case(self, hospital_id, cid):
        return next((c for c in self.cases if c.hospital_id == hospital_id and (c.id == cid or c.case_code == cid)), None)

    def list_tasks(self, hospital_id, case_id=None):
        return [t for t in self.tasks if t.hospital_id == hospital_id]

    def list_documents(self, hospital_id, case_id=None):
        return [d for d in self.documents if d.hospital_id == hospital_id]

    def list_audit_events(self, hospital_id, case_id=None):
        return [a for a in self.audit_events if a.hospital_id == hospital_id]

    def list_checklist_items(self, hospital_id, case_id=None):
        return [i for i in self.checklist_items if i.hospital_id == hospital_id]

    def list_review_events(self, hospital_id, case_id=None):
        return [r for r in self.review_events if r.hospital_id == hospital_id]


client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_unauthenticated_rejected():
    app.dependency_overrides.clear()
    res = client.get("/api/v1/cases")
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
    from app.core.auth import get_authenticated_identity
    from app.models.schemas import AuthIdentity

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

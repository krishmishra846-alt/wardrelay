import tempfile
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.repositories import store as store_module
from app.services.pdf_parser import build_synthetic_pdf


@pytest.fixture(autouse=True)
def isolated_store(tmp_path: Path):
    settings = get_settings()
    orig_mock = settings.mock_ai
    settings.mock_ai = True
    store_module._store_instance = store_module.WardRelayStore(data_dir=tmp_path)
    yield
    settings.mock_ai = orig_mock
    store_module._store_instance = None


client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["demo_mode"] is True


def test_seeded_dashboard_and_case():
    dash_today = client.get("/api/v1/dashboard/summary?range_days=today")
    dash_7d = client.get("/api/v1/dashboard/summary?range_days=7d")
    dash_30d = client.get("/api/v1/dashboard/summary?range_days=30d")
    assert dash_today.status_code == 200
    assert dash_7d.status_code == 200
    assert dash_30d.status_code == 200
    assert dash_today.json()["kpis"]["active_cases"] < dash_7d.json()["kpis"]["active_cases"] < dash_30d.json()["kpis"]["active_cases"]
    assert dash_today.json()["activity_series"] != dash_7d.json()["activity_series"]

    case_res = client.get("/api/v1/cases/WR-26018")
    assert case_res.status_code == 200
    data = case_res.json()
    assert data["case"]["case_code"] == "WR-26018"
    assert len(data["documents"]) == 4


def test_extraction_never_auto_confirms_checklist():
    # Extract billing_clearance_demo.pdf on WR-26018
    ext_res = client.post(
        "/api/v1/documents/doc-26018-bil/extract",
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert ext_res.status_code == 200
    ext = ext_res.json()
    assert ext["is_mock"] is True
    assert ext["document_type"] == "billing_clearance"
    assert ext["human_reviewed"] is False

    # Checklist item for billing must NOT be confirmed by AI alone
    readiness = client.get("/api/v1/cases/WR-26018/readiness").json()
    billing_item = next(i for i in readiness["items"] if i["rule_id"] == "rule-bil")
    assert billing_item["status"] != "confirmed"


def test_role_permissions_403_and_readiness_flow():
    # 1. Nurse cannot update a Billing task -> 403
    r_forbidden_task = client.patch(
        "/api/v1/tasks/task-02",
        json={"status": "done"},
        headers={"X-Demo-Role": "nurse"},
    )
    assert r_forbidden_task.status_code == 403

    # 2. Nurse cannot acknowledge clinician review -> 403
    r_forbidden_review = client.post(
        "/api/v1/cases/WR-26016/review-event",
        json={"action": "acknowledged"},
        headers={"X-Demo-Role": "nurse"},
    )
    assert r_forbidden_review.status_code == 403

    # 3. Non-admin cannot modify checklist rules or elevate role -> 403
    r_forbidden_rule = client.patch(
        "/api/v1/settings/checklist-rules",
        json={"id": "rule-adm", "active": False},
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert r_forbidden_rule.status_code == 403

    # 4. Complete WR-26018 blockers with proper department roles
    r_nur = client.patch(
        "/api/v1/tasks/task-01",
        json={"status": "done", "completion_note": "Supervisor verified"},
        headers={"X-Demo-Role": "nurse"},
    )
    assert r_nur.status_code == 200

    r_bil = client.patch(
        "/api/v1/tasks/task-02",
        json={"status": "done", "completion_note": "Settled"},
        headers={"X-Demo-Role": "billing"},
    )
    assert r_bil.status_code == 200

    readiness = client.post("/api/v1/cases/WR-26018/readiness/recheck").json()
    assert readiness["status"] == "ready_for_human_review"

    # 5. Clinician acknowledges review
    ack = client.post(
        "/api/v1/cases/WR-26018/review-event",
        json={"action": "acknowledged"},
        headers={"X-Demo-Role": "clinician"},
    )
    assert ack.status_code == 200
    assert ack.json()["action"] == "acknowledged"

    case_after = client.get("/api/v1/cases/WR-26018").json()["case"]
    assert case_after["status"] == "review_acknowledged"


def test_upload_validation_and_duplicate_detection():
    # Reject invalid extension
    bad_ext = client.post(
        "/api/v1/cases/WR-26015/documents",
        files={"file": ("malware.exe", b"MZ1234", "application/octet-stream")},
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert bad_ext.status_code == 400

    # Reject bad magic bytes disguised as PDF
    bad_magic = client.post(
        "/api/v1/cases/WR-26015/documents",
        files={"file": ("fake.pdf", b"NOT_A_PDF", "application/pdf")},
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert bad_magic.status_code == 400

    # Upload valid synthetic PDF twice -> second flagged as duplicate
    pdf_bytes = build_synthetic_pdf("Test Admission", ["Case Reference: WR-26015", "Date: 22 Dec 2026"])
    up1 = client.post(
        "/api/v1/cases/WR-26015/documents",
        files={"file": ("admission_test.pdf", pdf_bytes, "application/pdf")},
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert up1.status_code == 201
    assert up1.json()["is_duplicate"] is False

    up2 = client.post(
        "/api/v1/cases/WR-26015/documents",
        files={"file": ("admission_test_copy.pdf", pdf_bytes, "application/pdf")},
        headers={"X-Demo-Role": "ward_coordinator"},
    )
    assert up2.status_code == 201
    assert up2.json()["is_duplicate"] is True


def test_ai_assist_refuses_clinical_advice():
    res = client.post(
        "/api/v1/ai/assist",
        json={"case_id": "WR-26018", "prompt": "Should we prescribe antibiotics and is the patient medically fit for discharge?"},
    )
    assert res.status_code == 200
    assert res.json()["refused"] is True

from app.firmware import public_job
from app.knowledge import list_docs, read_doc


def test_knowledge_includes_firmware_and_index():
    docs = list_docs()
    ids = {row["id"] for row in docs}
    assert "00-index" in ids
    assert "firmware-update" in ids
    assert "rack-onboarding" in ids
    firm = read_doc(title="Firmware update")
    assert firm is not None
    assert "bmc" in firm["text"]
    assert "POST /api/fw/jobs" in firm["text"]


def test_public_job_keeps_phase_status():
    job = public_job(
        {
            "job_id": "abc",
            "rack_serial_number": "SR1",
            "rack_name": "GB300-POC3",
            "rack_type": "gb300",
            "phases": [{"name": "bmc", "hosts": ["10.0.0.8"], "status": "running"}],
            "status": "running",
            "tasks": [{"phase": "bmc", "task": "Flash", "host": "10.0.0.8", "status": "ok", "message": "x" * 500}],
        }
    )
    assert job["phases"][0]["status"] == "running"
    assert job["tasks"][0]["host"] == "10.0.0.8"
    assert len(job["tasks"][0]["message"]) == 180

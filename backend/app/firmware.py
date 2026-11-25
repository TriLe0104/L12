"""Argus firmware catalog, phases, and jobs. The browser never talks to Argus directly."""

from __future__ import annotations

from typing import Any

from . import cluster_controller


def _task(raw: dict[str, Any]) -> dict[str, Any]:
    message = raw.get("message")
    if message is not None:
        message = str(message)[:180]
    return {
        "phase": raw.get("phase"),
        "play": raw.get("play"),
        "task": raw.get("task") or "",
        "host": raw.get("host"),
        "status": raw.get("status") or "",
        "message": message or None,
        "at": raw.get("at"),
    }


def public_job(raw: dict[str, Any]) -> dict[str, Any]:
    tasks = [_task(t) for t in (raw.get("tasks") or []) if isinstance(t, dict)]
    phases = []
    for phase in raw.get("phases") or []:
        if not isinstance(phase, dict):
            continue
        hosts = phase.get("hosts") if isinstance(phase.get("hosts"), list) else []
        phases.append(
            {
                "name": phase.get("name") or "",
                "hosts": [str(h) for h in hosts],
                "status": phase.get("status") or "pending",
            }
        )
    return {
        "job_id": raw.get("job_id"),
        "rack_serial_number": raw.get("rack_serial_number"),
        "rack_name": raw.get("rack_name"),
        "rack_type": raw.get("rack_type"),
        "phases": phases,
        "status": raw.get("status") or "queued",
        "created_by": raw.get("created_by"),
        "created_at": raw.get("created_at"),
        "started_at": raw.get("started_at"),
        "finished_at": raw.get("finished_at"),
        "error": raw.get("error"),
        "tasks_total": int(raw.get("tasks_total") or len(tasks)),
        "tasks": tasks[-120:],
    }


def _slot_files(row: dict[str, Any]) -> list[str]:
    names: list[str] = []
    for item in row.get("files") or []:
        if isinstance(item, dict) and item.get("name"):
            names.append(str(item["name"]))
        elif isinstance(item, str) and item.strip():
            names.append(item.strip())
    return names


def _public_slot(row: dict[str, Any]) -> dict[str, Any]:
    in_use = row.get("in_use")
    exists = row.get("in_use_exists")
    return {
        "id": str(row.get("id") or ""),
        "label": row.get("label") or row.get("id") or "",
        "in_use": str(in_use) if in_use else None,
        "in_use_exists": exists if isinstance(exists, bool) else None,
        "files": _slot_files(row),
    }


def public_catalog(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    components = []
    for row in raw.get("components") or []:
        if not isinstance(row, dict):
            continue
        if str(row.get("id") or "") == "archive":
            continue
        components.append({"id": row.get("id"), "label": row.get("label") or row.get("id")})
    versions = []
    for ver in raw.get("versions") or []:
        if not isinstance(ver, dict) or not str(ver.get("version") or "").strip():
            continue
        slots = []
        for slot in ver.get("slots") or []:
            if not isinstance(slot, dict):
                continue
            if str(slot.get("id") or "") == "archive":
                continue
            slots.append(_public_slot(slot))
        versions.append(
            {
                "version": str(ver.get("version")),
                "active": bool(ver.get("active")),
                "slots": slots,
            }
        )
    return {
        "active_version": raw.get("active_version"),
        "components": components,
        "versions": versions,
    }


def _guard(fn):
    if not cluster_controller.enabled():
        raise RuntimeError("Argus URL is not set")
    return fn()


def overview() -> dict[str, Any]:
    if not cluster_controller.enabled():
        return {"jobs": [], "catalog": None, "racks": [], "error": "Argus URL is not set"}
    try:
        jobs = cluster_controller.fw_jobs()
        catalog = cluster_controller.fw_catalog()
        racks = cluster_controller.list_racks()
    except Exception as exc:
        return {"jobs": [], "catalog": None, "racks": [], "error": str(exc)[:240]}
    slim = []
    for rack in racks:
        slim.append(
            {
                "serial_number": rack.get("serial_number"),
                "name": rack.get("name"),
                "status": rack.get("status"),
                "type": rack.get("type"),
            }
        )
    return {
        "jobs": [public_job(j) for j in jobs if isinstance(j, dict)],
        "catalog": public_catalog(catalog if isinstance(catalog, dict) else None),
        "racks": slim,
        "error": None,
    }


def rack_detail(serial: str, name: str) -> dict[str, Any]:
    raw = _guard(lambda: cluster_controller.fw_phases(serial, name))
    if not isinstance(raw, dict):
        raw = {}
    phases = []
    for phase in raw.get("phases") or []:
        if not isinstance(phase, dict):
            continue
        hosts = phase.get("hosts") if isinstance(phase.get("hosts"), list) else []
        blocked = phase.get("blocked_by") if isinstance(phase.get("blocked_by"), list) else []
        phases.append(
            {
                "name": phase.get("name") or "",
                "requires": phase.get("requires"),
                "component_group": phase.get("component_group"),
                "hosts": [str(h) for h in hosts],
                "blocked_by": [str(b) for b in blocked],
            }
        )
    components = []
    for row in raw.get("components") or []:
        if not isinstance(row, dict):
            continue
        components.append(
            {
                "group": row.get("group") or "nodes",
                "location_index": None if row.get("location_index") is None else str(row.get("location_index")),
                "bmc_mac": row.get("bmc_mac"),
                "bmc_ip": row.get("bmc_ip"),
                "os_ip": row.get("os_ip"),
            }
        )
    return {
        "rack_serial_number": raw.get("rack_serial_number") or serial,
        "rack_name": raw.get("rack_name") or name,
        "rack_type": raw.get("rack_type"),
        "phases": phases,
        "components": components,
    }


def start_job(body: dict[str, Any]) -> dict[str, Any]:
    phases = [str(p) for p in (body.get("phases") or []) if str(p).strip()]
    payload = {
        "rack_serial_number": str(body.get("rack_serial_number") or "").strip(),
        "rack_name": str(body.get("rack_name") or "").strip(),
        "phases": phases,
        "bmc_ips": [str(v) for v in (body.get("bmc_ips") or []) if str(v).strip()],
        "os_ips": [str(v) for v in (body.get("os_ips") or []) if str(v).strip()],
        "switch_os_ips": [str(v) for v in (body.get("switch_os_ips") or []) if str(v).strip()],
        "aux_cycle": bool(body.get("aux_cycle", True)),
    }
    if not payload["rack_serial_number"] or not payload["rack_name"] or not payload["phases"]:
        raise ValueError("rack serial, rack name, and at least one phase are required")
    raw = _guard(lambda: cluster_controller.fw_start(payload))
    return public_job(raw if isinstance(raw, dict) else {})


def _catalog_after(call) -> dict[str, Any]:
    _guard(call)
    raw = _guard(lambda: cluster_controller.fw_catalog())
    return public_catalog(raw if isinstance(raw, dict) else None) or {}


def set_active(version: str) -> dict[str, Any]:
    picked = version.strip()
    if not picked:
        raise ValueError("version is required")
    return _catalog_after(lambda: cluster_controller.fw_set_active(picked))


def set_file(version: str, component: str, filename: str | None) -> dict[str, Any]:
    picked = version.strip()
    slot = component.strip()
    if not picked or not slot:
        raise ValueError("version and component are required")
    name = filename.strip() if isinstance(filename, str) and filename.strip() else None
    return _catalog_after(lambda: cluster_controller.fw_set_file(picked, slot, name))


def cancel_job(job_id: str) -> dict[str, Any]:
    raw = _guard(lambda: cluster_controller.fw_cancel(job_id))
    if isinstance(raw, dict) and raw.get("job_id"):
        return public_job(raw)
    return {"ok": True, "job_id": job_id}

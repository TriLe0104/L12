"""Firmware jobs against the live Argus controller."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import firmware
from ..models import User
from ..security import get_current_user, require_editor

router = APIRouter(prefix="/api/firmware", tags=["firmware"])


class ActiveIn(BaseModel):
    version: str


class FileIn(BaseModel):
    version: str
    component: str
    filename: str | None = None


class JobIn(BaseModel):
    rack_serial_number: str
    rack_name: str
    phases: list[str] = Field(default_factory=list)
    bmc_ips: list[str] = Field(default_factory=list)
    os_ips: list[str] = Field(default_factory=list)
    switch_os_ips: list[str] = Field(default_factory=list)
    aux_cycle: bool = True


def _fail(exc: Exception) -> HTTPException:
    text = str(exc)[:300]
    code = 409 if "409" in text or "busy" in text.lower() else 502
    return HTTPException(status_code=code, detail=text)


@router.get("")
def firmware_overview(_user: User = Depends(get_current_user)) -> dict[str, Any]:
    return firmware.overview()


@router.get("/racks/{serial}/{name}")
def firmware_rack(serial: str, name: str, _user: User = Depends(get_current_user)) -> dict[str, Any]:
    try:
        return firmware.rack_detail(serial, name)
    except Exception as exc:
        raise _fail(exc) from None


@router.put("/catalog/active")
def firmware_active(body: ActiveIn, _user: User = Depends(require_editor)) -> dict[str, Any]:
    try:
        return firmware.set_active(body.version)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except Exception as exc:
        raise _fail(exc) from None


@router.put("/catalog/file")
def firmware_file(body: FileIn, _user: User = Depends(require_editor)) -> dict[str, Any]:
    try:
        return firmware.set_file(body.version, body.component, body.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except Exception as exc:
        raise _fail(exc) from None


@router.post("/jobs")
def firmware_start(body: JobIn, _user: User = Depends(require_editor)) -> dict[str, Any]:
    try:
        return firmware.start_job(body.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except Exception as exc:
        raise _fail(exc) from None


@router.post("/jobs/{job_id}/cancel")
def firmware_cancel(job_id: str, _user: User = Depends(require_editor)) -> dict[str, Any]:
    try:
        return firmware.cancel_job(job_id)
    except Exception as exc:
        raise _fail(exc) from None

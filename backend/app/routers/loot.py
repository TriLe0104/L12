"""Closet routes. Points, chest rolls, and trades are server-side."""

from __future__ import annotations

import copy
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..loot import (
    apply_tap,
    ensure_seed,
    equip_item,
    normalize,
    open_chests,
    public_state,
    trade_up,
)
from ..models import User
from ..security import get_current_user

router = APIRouter(prefix="/api/loot", tags=["loot"])


class TapIn(BaseModel):
    n: int = Field(ge=1, le=25)


class OpenIn(BaseModel):
    n: int = Field(default=1, ge=1, le=10)


class TradeIn(BaseModel):
    tier: str


class EquipIn(BaseModel):
    theme: str
    slot: str
    id: str | None = None


def _load(user: User, db: Session) -> dict[str, Any]:
    state = normalize(user.loot)
    if ensure_seed(user, state):
        user.loot = copy.deepcopy(state)
        db.add(user)
        db.commit()
        db.refresh(user)
    return state


def _save(user: User, db: Session, state: dict[str, Any]) -> dict[str, Any]:
    user.loot = copy.deepcopy(state)
    db.add(user)
    db.commit()
    db.refresh(user)
    return public_state(normalize(user.loot))


@router.get("")
def loot_state(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    return public_state(_load(user, db))


@router.post("/tap")
def loot_tap(
    body: TapIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = _load(user, db)
    granted = apply_tap(state, body.n)
    payload = _save(user, db, state)
    payload["granted"] = granted
    return payload


@router.post("/open")
def loot_open(
    body: OpenIn | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = _load(user, db)
    try:
        drops = open_chests(state, 1 if body is None else body.n)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    payload = _save(user, db, state)
    payload["drop"] = drops[0]
    payload["drops"] = drops
    return payload


@router.post("/trade")
def loot_trade(
    body: TradeIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = _load(user, db)
    try:
        drop = trade_up(state, body.tier.strip().lower())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    payload = _save(user, db, state)
    payload["drop"] = drop
    return payload


@router.post("/equip")
def loot_equip(
    body: EquipIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = _load(user, db)
    try:
        equip_item(state, body.theme, body.slot, body.id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    return _save(user, db, state)

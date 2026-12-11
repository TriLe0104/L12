"""Prediction markets paid with closet points."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..predict import create_market, list_board, place_bet, resolve_market
from ..security import get_current_user

router = APIRouter(prefix="/api/predict", tags=["predict"])


class CreateIn(BaseModel):
    title: str
    detail: str = ""
    closes_at: str | None = None


class BetIn(BaseModel):
    side: str
    points: int = Field(ge=1, le=1_000_000)


class ResolveIn(BaseModel):
    outcome: str


def _closes(value: str | None) -> datetime | None:
    if value is None or not value.strip():
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        raise HTTPException(400, "Close time is not a date") from None


def _run(fn):
    try:
        return fn()
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from None
    except ValueError as exc:
        message = str(exc)
        status = 404 if message == "Market not found" else 400
        raise HTTPException(status, message) from None


@router.get("")
def predict_board(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return list_board(db, user)


@router.post("")
def predict_create(
    body: CreateIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    market = _run(lambda: create_market(db, user, body.title, body.detail, _closes(body.closes_at)))
    return {"market": market}


@router.post("/{market_id}/bet")
def predict_bet(
    market_id: str,
    body: BetIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return _run(lambda: place_bet(db, user, market_id, body.side.strip().lower(), body.points))


@router.post("/{market_id}/resolve")
def predict_resolve(
    market_id: str,
    body: ResolveIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return _run(lambda: resolve_market(db, user, market_id, body.outcome.strip().lower()))

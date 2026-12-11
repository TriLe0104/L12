"""Yes/no markets paid in closet points.

The price is the share of points on YES, with a virtual seed on both sides so a
new market opens at 50%. Real stakes sit in the pool. When a manager settles
the market, the winning side splits that pool. A side with no stake refunds
everyone. Void refunds every stake.
"""

from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .loot import ensure_seed, normalize
from .models import PredictionMarket, PredictionPosition, PredictionTrade, Role, User, has_rank

PRICE_SEED = 250
HISTORY_CAP = 480
BET_MAX = 1_000_000

SEEDS: tuple[tuple[str, str, str], ...] = (
    (
        "seed-gb300",
        "Data hall 1 reaches 20 GB300 racks",
        "Settled by a manager from the hall, not from a live sensor.",
    ),
    (
        "seed-water",
        "Facility water holds 35°C on the next check",
        "YES if the next cooling check is at or below 35°C.",
    ),
    (
        "seed-leaves",
        "The planner minimum stays under 4 leaves",
        "YES if the recommended leaf count for the active hall stays below 4.",
    ),
)


def yes_price(yes_points: int, no_points: int) -> float:
    yes = PRICE_SEED + max(0, int(yes_points))
    no = PRICE_SEED + max(0, int(no_points))
    return yes / (yes + no)


def payout_share(mine: int, side_total: int, other_total: int) -> int:
    """Points `mine` collects if its side wins and the pools stay as they are."""
    mine = int(mine)
    side_total = int(side_total)
    other_total = int(other_total)
    if mine <= 0 or side_total <= 0:
        return 0
    return mine * (side_total + other_total) // side_total


def split_pot(stakes: list[tuple[str, int]], pot: int) -> dict[str, int]:
    """Pay `pot` across stakes. Floor leftover goes to the largest stake."""
    clean = [(user_id, int(amount)) for user_id, amount in stakes if int(amount) > 0]
    total = sum(amount for _, amount in clean)
    if total <= 0 or pot <= 0:
        return {}
    shares = [[user_id, amount * int(pot) // total, amount] for user_id, amount in clean]
    used = sum(row[1] for row in shares)
    shares.sort(key=lambda row: row[2], reverse=True)
    shares[0][1] += int(pot) - used
    return {user_id: cut for user_id, cut, _ in shares if cut > 0}


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def iso(value: datetime | None) -> str | None:
    stamp = _aware(value)
    return None if stamp is None else stamp.isoformat()


def betting_open(market: PredictionMarket, now: datetime | None = None) -> bool:
    if market.status != "open":
        return False
    closes = _aware(market.closes_at)
    if closes is None:
        return True
    clock = now or datetime.now(timezone.utc)
    return closes > clock


def _history(market: PredictionMarket) -> list[dict[str, Any]]:
    rows = market.history if isinstance(market.history, list) else []
    return [row for row in rows if isinstance(row, dict) and "t" in row and "p" in row]


def _push_price(market: PredictionMarket, price: float, now: datetime | None = None) -> None:
    clock = now or datetime.now(timezone.utc)
    history = _history(market)
    history.append({"t": int(clock.timestamp() * 1000), "p": round(float(price), 4)})
    if len(history) > HISTORY_CAP:
        history = [history[0], *history[-(HISTORY_CAP - 1) :]]
    market.history = history


def _points(user: User) -> int:
    state = normalize(user.loot)
    if ensure_seed(user, state):
        user.loot = copy.deepcopy(state)
    return int(state["points"])


def _set_points(user: User, points: int) -> None:
    state = normalize(user.loot)
    ensure_seed(user, state)
    state["points"] = max(0, int(points))
    user.loot = copy.deepcopy(state)


def market_view(market: PredictionMarket, position: PredictionPosition | None) -> dict[str, Any]:
    yes = int(market.yes_points or 0)
    no = int(market.no_points or 0)
    mine_yes = int(position.yes_points or 0) if position else 0
    mine_no = int(position.no_points or 0) if position else 0
    return {
        "id": market.id,
        "title": market.title,
        "detail": market.detail or "",
        "status": market.status,
        "outcome": market.outcome,
        "yes_points": yes,
        "no_points": no,
        "price": yes_price(yes, no),
        "volume": yes + no,
        "closes_at": iso(market.closes_at),
        "created_at": iso(market.created_at),
        "resolved_at": iso(market.resolved_at),
        "creator_name": market.creator_name or "",
        "history": _history(market),
        "betting_open": betting_open(market),
        "mine": {
            "yes": mine_yes,
            "no": mine_no,
            "payout_yes": payout_share(mine_yes, yes, no),
            "payout_no": payout_share(mine_no, no, yes),
        },
    }


def trade_view(trade: PredictionTrade) -> dict[str, Any]:
    return {
        "id": trade.id,
        "market_id": trade.market_id,
        "user_name": trade.user_name or "",
        "side": trade.side,
        "points": int(trade.points or 0),
        "price": float(trade.price or 0),
        "created_at": iso(trade.created_at),
    }


def ensure_markets(db: Session) -> None:
    existing = set(db.scalars(select(PredictionMarket.id)).all())
    if existing:
        return
    now = datetime.now(timezone.utc)
    for market_id, title, detail in SEEDS:
        if market_id in existing:
            continue
        market = PredictionMarket(
            id=market_id,
            title=title,
            detail=detail,
            status="open",
            yes_points=0,
            no_points=0,
            history=[],
            created_by="",
            creator_name="Hall",
            created_at=now,
        )
        _push_price(market, yes_price(0, 0), now)
        db.add(market)
    db.commit()


def list_board(db: Session, user: User) -> dict[str, Any]:
    ensure_markets(db)
    markets = list(db.scalars(select(PredictionMarket).order_by(PredictionMarket.created_at.desc())).all())
    positions = {
        row.market_id: row
        for row in db.scalars(select(PredictionPosition).where(PredictionPosition.user_id == user.id)).all()
    }
    trades = list(
        db.scalars(select(PredictionTrade).order_by(PredictionTrade.created_at.desc()).limit(240)).all()
    )
    grouped: dict[str, list[dict[str, Any]]] = {}
    for trade in trades:
        bucket = grouped.setdefault(trade.market_id, [])
        if len(bucket) < 12:
            bucket.append(trade_view(trade))
    return {
        "points": _points(user),
        "can_resolve": has_rank(user.role, Role.MANAGER),
        "seed": PRICE_SEED,
        "markets": [
            {**market_view(market, positions.get(market.id)), "trades": grouped.get(market.id, [])}
            for market in markets
        ],
    }


def create_market(
    db: Session,
    user: User,
    title: str,
    detail: str,
    closes_at: datetime | None,
) -> dict[str, Any]:
    text = title.strip()
    if len(text) < 4 or len(text) > 140:
        raise ValueError("Question needs 4 to 140 characters")
    blurb = detail.strip()[:400]
    closes = _aware(closes_at)
    if closes is not None and closes <= datetime.now(timezone.utc):
        raise ValueError("Close time has to be in the future")
    now = datetime.now(timezone.utc)
    market = PredictionMarket(
        title=text,
        detail=blurb,
        status="open",
        yes_points=0,
        no_points=0,
        history=[],
        created_by=user.id,
        creator_name=(user.name or "").strip()[:160],
        created_at=now,
        closes_at=closes,
    )
    _push_price(market, yes_price(0, 0), now)
    db.add(market)
    db.commit()
    db.refresh(market)
    return market_view(market, None)


def _position(db: Session, market_id: str, user_id: str) -> PredictionPosition:
    row = db.scalar(
        select(PredictionPosition).where(
            PredictionPosition.market_id == market_id,
            PredictionPosition.user_id == user_id,
        )
    )
    if row is not None:
        return row
    row = PredictionPosition(market_id=market_id, user_id=user_id, yes_points=0, no_points=0)
    db.add(row)
    return row


def place_bet(db: Session, user: User, market_id: str, side: str, points: int) -> dict[str, Any]:
    stake = int(points)
    if side not in ("yes", "no"):
        raise ValueError("Pick yes or no")
    if stake < 1 or stake > BET_MAX:
        raise ValueError("Stake at least 1 point")
    market = db.get(PredictionMarket, market_id)
    if market is None:
        raise ValueError("Market not found")
    if not betting_open(market):
        raise ValueError("Betting is closed on this market")
    balance = _points(user)
    if balance < stake:
        raise ValueError("Not enough points")
    if side == "yes":
        market.yes_points = int(market.yes_points or 0) + stake
    else:
        market.no_points = int(market.no_points or 0) + stake
    price = yes_price(int(market.yes_points or 0), int(market.no_points or 0))
    now = datetime.now(timezone.utc)
    _push_price(market, price, now)
    position = _position(db, market.id, user.id)
    if side == "yes":
        position.yes_points = int(position.yes_points or 0) + stake
    else:
        position.no_points = int(position.no_points or 0) + stake
    trade = PredictionTrade(
        market_id=market.id,
        user_id=user.id,
        user_name=(user.name or "").strip()[:160],
        side=side,
        points=stake,
        price=price,
        created_at=now,
    )
    _set_points(user, balance - stake)
    db.add(trade)
    db.add(market)
    db.add(user)
    db.commit()
    db.refresh(market)
    db.refresh(user)
    board_market = market_view(market, position)
    return {"points": _points(user), "market": board_market, "trade": trade_view(trade)}


def _credit(user: User, amount: int) -> None:
    if amount <= 0:
        return
    _set_points(user, _points(user) + amount)


def _pay(db: Session, credits: dict[str, int]) -> None:
    if not credits:
        return
    users = list(db.scalars(select(User).where(User.id.in_(list(credits)))).all())
    for user in users:
        _credit(user, credits.get(user.id, 0))
        db.add(user)


def resolve_market(db: Session, user: User, market_id: str, outcome: str) -> dict[str, Any]:
    if not has_rank(user.role, Role.MANAGER):
        raise PermissionError("Requires manager or above")
    if outcome not in ("yes", "no", "void"):
        raise ValueError("Settle yes, no, or void")
    market = db.get(PredictionMarket, market_id)
    if market is None:
        raise ValueError("Market not found")
    if market.status != "open":
        raise ValueError("This market is already settled")
    positions = list(db.scalars(select(PredictionPosition).where(PredictionPosition.market_id == market.id)).all())
    yes_total = int(market.yes_points or 0)
    no_total = int(market.no_points or 0)
    credits: dict[str, int] = {}
    if outcome == "void" or (outcome == "yes" and yes_total <= 0) or (outcome == "no" and no_total <= 0):
        for row in positions:
            credits[row.user_id] = credits.get(row.user_id, 0) + int(row.yes_points or 0) + int(row.no_points or 0)
        market.status = "void" if outcome == "void" or (yes_total <= 0 and no_total <= 0) else "resolved"
        market.outcome = None if market.status == "void" else outcome
    else:
        if outcome == "yes":
            credits = split_pot([(row.user_id, int(row.yes_points or 0)) for row in positions], yes_total + no_total)
        else:
            credits = split_pot([(row.user_id, int(row.no_points or 0)) for row in positions], yes_total + no_total)
        market.status = "resolved"
        market.outcome = outcome
    _pay(db, credits)
    market.resolved_at = datetime.now(timezone.utc)
    db.add(market)
    db.commit()
    db.refresh(market)
    db.refresh(user)
    position = next((row for row in positions if row.user_id == user.id), None)
    return {"points": _points(user), "market": market_view(market, position), "paid": credits.get(user.id, 0)}

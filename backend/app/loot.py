"""Points, chest rolls, and 3-for-1 trades. Stored on users.loot.

The test account is seeded once: 10000 points and one of every item. Later
spends stay spent. Other accounts start at zero.
"""

from __future__ import annotations

import random
import time
from typing import Any

from .config import settings
from .loot_catalog import (
    BY_ID,
    CATALOG,
    CHEST_COST,
    NEXT_TIER,
    SLOTS,
    THEMES,
    TIER_WEIGHTS,
    items_in_tier,
)
from .models import User

TAP_MAX = 25
TAP_WINDOW_S = 10
TAP_WINDOW_MAX = 40


def _blank_equipped() -> dict[str, dict[str, str | None]]:
    return {theme: {slot: None for slot in SLOTS} for theme in THEMES}


def blank_state() -> dict[str, Any]:
    return {
        "points": 0,
        "seeded": False,
        "items": {},
        "equipped": _blank_equipped(),
        "tap_window_start": 0,
        "tap_window_count": 0,
    }


def _as_int(value: Any, default: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return default
    return int(value)


def normalize(raw: Any) -> dict[str, Any]:
    state = blank_state()
    if not isinstance(raw, dict):
        return state
    state["points"] = max(0, _as_int(raw.get("points")))
    state["seeded"] = bool(raw.get("seeded"))
    items = raw.get("items")
    if isinstance(items, dict):
        clean: dict[str, int] = {}
        for key, count in items.items():
            if key not in BY_ID:
                continue
            n = _as_int(count)
            if n > 0:
                clean[str(key)] = min(n, 9999)
        state["items"] = clean
    equipped = raw.get("equipped")
    if isinstance(equipped, dict):
        for theme in THEMES:
            row = equipped.get(theme)
            if not isinstance(row, dict):
                continue
            for slot in SLOTS:
                item_id = row.get(slot)
                item = BY_ID.get(item_id) if isinstance(item_id, str) else None
                if item and item["slot"] == slot and state["items"].get(item_id, 0) > 0:
                    state["equipped"][theme][slot] = item_id
    state["tap_window_start"] = max(0, _as_int(raw.get("tap_window_start")))
    state["tap_window_count"] = max(0, _as_int(raw.get("tap_window_count")))
    return state


def _is_test_account(user: User) -> bool:
    email = (user.email or "").lower().strip()
    return email == settings.bootstrap_admin_email.lower().strip()


def ensure_seed(user: User, state: dict[str, Any]) -> bool:
    """One-shot point grant for the bootstrap test account.

    New catalog ids are filled in at count 1 later. Points and counts already
    on the account stay where they are.
    """
    if not _is_test_account(user):
        return False
    wrote = False
    if not state.get("seeded"):
        state["seeded"] = True
        state["points"] = 10000
        wrote = True
        if not state["equipped"]["christmas"]["head"]:
            state["equipped"]["christmas"]["head"] = "santa"
    items = dict(state["items"])
    for item in CATALOG:
        if int(items.get(item["id"], 0)) < 1:
            items[item["id"]] = 1
            wrote = True
    if wrote:
        state["items"] = items
    return wrote


def public_state(state: dict[str, Any]) -> dict[str, Any]:
    return {
        "points": state["points"],
        "chest_cost": CHEST_COST,
        "items": state["items"],
        "equipped": state["equipped"],
        "catalog": list(CATALOG),
        "tiers": [tier for tier, _weight in TIER_WEIGHTS],
        "weights": {tier: weight for tier, weight in TIER_WEIGHTS},
    }


def roll_tier(rng: random.Random | None = None) -> str:
    picker = rng or random
    roll = picker.randint(1, 100)
    acc = 0
    for tier, weight in TIER_WEIGHTS:
        acc += weight
        if roll <= acc:
            return tier
    return "common"


def grant_item(state: dict[str, Any], tier: str, rng: random.Random | None = None) -> dict[str, Any]:
    pool = items_in_tier(tier)
    if not pool:
        pool = items_in_tier("common")
    picker = rng or random
    item = picker.choice(pool)
    owned = int(state["items"].get(item["id"], 0))
    state["items"][item["id"]] = owned + 1
    return {
        "id": item["id"],
        "name": item["name"],
        "tier": item["tier"],
        "slot": item["slot"],
        "is_new": owned == 0,
    }


def apply_tap(state: dict[str, Any], n: int, now: float | None = None) -> int:
    """Add up to n points. Returns how many were accepted inside the window."""
    if n < 1:
        raise ValueError("n must be at least 1")
    n = min(int(n), TAP_MAX)
    clock = time.time() if now is None else now
    start = float(state.get("tap_window_start") or 0)
    count = int(state.get("tap_window_count") or 0)
    if clock - start >= TAP_WINDOW_S:
        start = clock
        count = 0
    room = TAP_WINDOW_MAX - count
    if room <= 0:
        state["tap_window_start"] = start
        state["tap_window_count"] = count
        return 0
    grant = min(n, room)
    state["points"] = int(state["points"]) + grant
    state["tap_window_start"] = start
    state["tap_window_count"] = count + grant
    return grant


def open_chests(state: dict[str, Any], n: int = 1, rng: random.Random | None = None) -> list[dict[str, Any]]:
    count = int(n)
    if count < 1 or count > 10:
        raise ValueError("Open 1 to 10 chests")
    cost = CHEST_COST * count
    if int(state["points"]) < cost:
        raise ValueError(f"Need {cost} points to open {count} chest" + ("" if count == 1 else "s"))
    state["points"] = int(state["points"]) - cost
    return [grant_item(state, roll_tier(rng), rng) for _ in range(count)]


def open_chest(state: dict[str, Any], rng: random.Random | None = None) -> dict[str, Any]:
    return open_chests(state, 1, rng)[0]


def _clear_if_gone(state: dict[str, Any], item_id: str) -> None:
    if int(state["items"].get(item_id, 0)) > 0:
        return
    state["items"].pop(item_id, None)
    for theme in THEMES:
        for slot in SLOTS:
            if state["equipped"][theme][slot] == item_id:
                state["equipped"][theme][slot] = None


def trade_up(state: dict[str, Any], tier: str, rng: random.Random | None = None) -> dict[str, Any]:
    if tier == "limited":
        raise ValueError("Limited items have no higher tier")
    nxt = NEXT_TIER.get(tier)
    if nxt is None:
        raise ValueError("Unknown tier")
    rows = [(item_id, count) for item_id, count in state["items"].items() if BY_ID.get(item_id, {}).get("tier") == tier and count > 0]
    total = sum(count for _item_id, count in rows)
    if total < 3:
        raise ValueError(f"Need 3 {tier} items to trade")
    # Spend the deepest stacks first so a one-of-a-kind piece survives.
    rows.sort(key=lambda row: (-row[1], row[0]))
    need = 3
    for item_id, count in rows:
        take = min(int(count), need)
        state["items"][item_id] = int(count) - take
        _clear_if_gone(state, item_id)
        need -= take
        if need == 0:
            break
    return grant_item(state, nxt, rng)


def equip_item(state: dict[str, Any], theme: str, slot: str, item_id: str | None) -> None:
    if theme not in THEMES:
        raise ValueError("Unknown theme")
    if slot not in SLOTS:
        raise ValueError("Unknown slot")
    if item_id is None or item_id == "":
        state["equipped"][theme][slot] = None
        return
    item = BY_ID.get(item_id)
    if item is None or item["slot"] != slot:
        raise ValueError("That item does not fit this slot")
    if int(state["items"].get(item_id, 0)) < 1:
        raise ValueError("You have not unlocked that item")
    state["equipped"][theme][slot] = item_id

"""Per-account UI layout. Only known keys are kept."""

from __future__ import annotations

from typing import Any

PROVISION_COLS = ("name", "status", "bmc", "os")
_MIN_W = {"name": 0.18, "status": 0.1, "bmc": 0.07, "os": 0.07}
_DEFAULT_W = {"name": 0.56, "status": 0.2, "bmc": 0.12, "os": 0.12}
_SPLIT_MIN = 0.32
_SPLIT_MAX = 0.78
_SPLIT_DEFAULT = 0.56


def _fit_widths(widths: dict[str, float]) -> dict[str, float]:
    """Scale into a sum of 1 without pushing a column under its minimum."""
    fitted = dict(widths)
    for _ in range(8):
        total = sum(fitted[key] for key in PROVISION_COLS)
        if abs(total - 1.0) < 1e-9:
            break
        if total > 1.0:
            slack = {key: fitted[key] - _MIN_W[key] for key in PROVISION_COLS}
            room = sum(slack.values())
            if room <= 1e-9:
                break
            overflow = total - 1.0
            for key in PROVISION_COLS:
                fitted[key] -= overflow * (slack[key] / room)
        else:
            slack = {key: 0.7 - fitted[key] for key in PROVISION_COLS}
            room = sum(slack.values())
            if room <= 1e-9:
                break
            deficit = 1.0 - total
            for key in PROVISION_COLS:
                fitted[key] += deficit * (slack[key] / room)
    rounded = {key: round(fitted[key], 4) for key in PROVISION_COLS}
    drift = round(1.0 - sum(rounded.values()), 4)
    if drift:
        room_for = (lambda key: 0.7 - rounded[key]) if drift > 0 else (lambda key: rounded[key] - _MIN_W[key])
        key = max(PROVISION_COLS, key=room_for)
        rounded[key] = round(rounded[key] + drift, 4)
    return rounded


def clean_provision_cols(raw: Any) -> dict[str, Any]:
    """Column order, relative widths, and the list/detail split."""
    if not isinstance(raw, dict):
        raise ValueError("provision columns must be an object")
    order: list[str] = []
    incoming = raw.get("order")
    if isinstance(incoming, list):
        for item in incoming:
            key = str(item)
            if key in PROVISION_COLS and key not in order:
                order.append(key)
    for key in PROVISION_COLS:
        if key not in order:
            order.append(key)
    widths_in = raw.get("widths") if isinstance(raw.get("widths"), dict) else {}
    widths: dict[str, float] = {}
    for key in PROVISION_COLS:
        try:
            num = float(widths_in.get(key, _DEFAULT_W[key]))
        except (TypeError, ValueError):
            num = _DEFAULT_W[key]
        widths[key] = min(0.7, max(_MIN_W[key], num))
    widths = _fit_widths(widths)
    try:
        split = float(raw.get("split", _SPLIT_DEFAULT))
    except (TypeError, ValueError):
        split = _SPLIT_DEFAULT
    split = min(_SPLIT_MAX, max(_SPLIT_MIN, split))
    return {"order": order, "widths": widths, "split": round(split, 4)}


def merge_ui_prefs(current: Any, incoming: Any) -> dict[str, Any]:
    """Fold a client patch into the saved prefs. Unknown keys are dropped."""
    if not isinstance(incoming, dict):
        raise ValueError("ui_prefs must be an object")
    base = dict(current) if isinstance(current, dict) else {}
    if "provision_cols" in incoming:
        base["provision_cols"] = clean_provision_cols(incoming.get("provision_cols"))
    elif "provision_cols" in base:
        try:
            base["provision_cols"] = clean_provision_cols(base["provision_cols"])
        except ValueError:
            base.pop("provision_cols", None)
    return {key: value for key, value in base.items() if key == "provision_cols"}

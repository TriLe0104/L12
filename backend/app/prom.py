"""Prometheus is the time-series store for sensor samples.

The app keeps the latest real reading and exposes it at /api/prom/metrics.
Prometheus scrapes that, keeps the history, and evaluates the rollups
(hottest temperature, average watts, last sensor per BMC MAC) when a graph asks.
SQLite still receives the same samples. A graph uses Prometheus when that
window has points, and the local rows when Prometheus is down or empty.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any

from .config import settings

SCRAPE_S = 5
_DOWN_HOLD_S = 20.0
_LOCK = threading.Lock()
_down_until = 0.0

_cluster_temp: float | None = None
_cluster_psu: float | None = None
_nodes: dict[str, tuple[str | None, str | None, float | None, float | None]] = {}
_gpus: dict[str, float] = {}
_cluster: dict[str, float] = {}
_racks: dict[str, dict[str, float]] = {}
# source -> series key -> (value, labels). Shelf power and node sensors update separately.
_sensors: dict[str, dict[str, tuple[float, dict[str, str]]]] = {}
_SENSOR_LABELS = ("sensor", "unit", "mac", "bmc", "rack", "node", "shelf")


def reset() -> None:
    """Drop in-memory gauges. Tests use this so one case cannot leak into the next."""
    global _cluster_temp, _cluster_psu, _down_until
    with _LOCK:
        _cluster_temp = None
        _cluster_psu = None
        _nodes.clear()
        _gpus.clear()
        _cluster.clear()
        _racks.clear()
        _sensors.clear()
        _down_until = 0.0


def observe_health(temp: float | None, psu: float | None, nodes: list | None) -> None:
    """Latest cluster and per-node temperature / PSU watts. None is left unset, never stored as zero."""
    global _cluster_temp, _cluster_psu
    parsed: dict[str, tuple[str | None, str | None, float | None, float | None]] | None = None
    if nodes is not None:
        parsed = {}
        for item in nodes:
            if not isinstance(item, (list, tuple)) or len(item) < 5:
                continue
            ip = str(item[0] or "")
            if not ip:
                continue
            index = str(item[1]) if isinstance(item[1], int) else None
            rack = str(item[2]) if item[2] else None
            temp_v = float(item[3]) if isinstance(item[3], (int, float)) else None
            psu_v = float(item[4]) if isinstance(item[4], (int, float)) else None
            if temp_v is None and psu_v is None:
                continue
            parsed[ip] = (index, rack, temp_v, psu_v)
    with _LOCK:
        if isinstance(temp, (int, float)):
            _cluster_temp = float(temp)
        if isinstance(psu, (int, float)):
            _cluster_psu = float(psu)
        if parsed is not None:
            _nodes.clear()
            _nodes.update(parsed)


def observe_gpus(rows: list[tuple[str, float]]) -> None:
    with _LOCK:
        _gpus.clear()
        for gid, watts in rows:
            if gid and isinstance(watts, (int, float)):
                _gpus[str(gid)] = float(watts)


def observe_power(
    totals: dict[str, Any],
    racks: list[dict[str, Any]],
    *,
    rack_count: int,
    gpu_count: int,
) -> None:
    """Cluster and per-rack kilowatts from the same view the watt tables persist."""
    cluster = {
        "used_kw": _f(totals.get("used_kw") if totals.get("used_kw") is not None else totals.get("shelf_kw")),
        "gpu_kw": _f(totals.get("gpu_kw")),
        "overhead_kw": _f(totals.get("overhead_kw")),
        "available_kw": _f(totals.get("available_kw")),
        "total_kw": _f(totals.get("total_kw")),
        "rack_count": float(rack_count),
        "gpu_count": float(gpu_count),
    }
    by_rack: dict[str, dict[str, float]] = {}
    for rack in racks:
        rid = str(rack.get("id") or "")
        if not rid:
            continue
        by_rack[rid] = {
            "shelf_kw": _f(rack.get("shelf_kw")) or 0.0,
            "gpu_kw": _f(rack.get("gpu_kw")) or 0.0,
            "overhead_kw": _f(rack.get("overhead_kw")) or 0.0,
            "allocated_kw": _f(rack.get("allocated_kw")) or 0.0,
        }
    with _LOCK:
        _cluster.clear()
        _cluster.update({k: v for k, v in cluster.items() if v is not None})
        _racks.clear()
        _racks.update(by_rack)


def observe_sensors(source: str, rows: list[dict[str, Any]], *, replace: bool = False) -> None:
    """Latest named Redfish readings. replace drops series this source no longer reports."""
    parsed: dict[str, tuple[float, dict[str, str]]] = {}
    for row in rows:
        sensor = str(row.get("sensor") or "").strip()
        value = _f(row.get("value"))
        if not sensor or value is None:
            continue
        labels: dict[str, str] = {"sensor": sensor}
        unit = str(row.get("unit") or "").strip()
        if unit:
            labels["unit"] = unit
        for key in ("mac", "bmc", "rack", "node", "shelf"):
            raw = row.get(key)
            if raw is None:
                continue
            text = str(raw).strip()
            if not text:
                continue
            labels[key] = text.lower() if key == "mac" else text
        parsed[_sensor_key(labels)] = (value, labels)
    with _LOCK:
        base = {} if replace else dict(_sensors.get(source) or {})
        base.update(parsed)
        if base:
            _sensors[source] = base
        else:
            _sensors.pop(source, None)


def drop_sensors(source: str, *, bmc: str = "", shelf: str = "", mac: str = "") -> None:
    """Stop publishing one shelf or BMC so a dead reading is not scraped forever."""
    bmc = bmc.strip()
    shelf = shelf.strip()
    mac = mac.strip().lower()
    if not bmc and not shelf and not mac:
        return
    with _LOCK:
        slot = _sensors.get(source)
        if not slot:
            return
        kept: dict[str, tuple[float, dict[str, str]]] = {}
        for key, item in slot.items():
            labels = item[1]
            if bmc and labels.get("bmc") != bmc:
                kept[key] = item
                continue
            if shelf and labels.get("shelf") != shelf:
                kept[key] = item
                continue
            if mac and labels.get("mac") != mac:
                kept[key] = item
                continue
            continue
        if kept:
            _sensors[source] = kept
        else:
            _sensors.pop(source, None)


def render() -> str:
    """Prometheus text exposition of the latest real samples."""
    with _LOCK:
        temp = _cluster_temp
        psu = _cluster_psu
        nodes = dict(_nodes)
        gpus = dict(_gpus)
        cluster = dict(_cluster)
        racks = {k: dict(v) for k, v in _racks.items()}
        sensors = [item for slot in _sensors.values() for item in slot.values()]
    lines: list[str] = []

    def gauge(name: str, help_text: str, samples: list[tuple[dict[str, str], float]]) -> None:
        kept = [(labels, value) for labels, value in samples if _finite(value)]
        if not kept:
            return
        lines.append(f"# HELP {name} {help_text}")
        lines.append(f"# TYPE {name} gauge")
        for labels, value in kept:
            body = ",".join(f'{key}="{_esc(val)}"' for key, val in labels.items() if val is not None)
            prefix = f"{name}{{{body}}}" if body else name
            lines.append(f"{prefix} {_num(value)}")

    gauge(
        "l12_cluster_temp_celsius",
        "Hottest live temperature in the cluster, degrees Celsius.",
        [({}, temp)] if temp is not None else [],
    )
    gauge(
        "l12_cluster_psu_watts",
        "Summed live PSU watts in the cluster.",
        [({}, psu)] if psu is not None else [],
    )
    gauge(
        "l12_node_temp_celsius",
        "Hottest live temperature on one node, degrees Celsius.",
        [
            ({"bmc": ip, "node": index, "rack": rack}, node_temp)
            for ip, (index, rack, node_temp, _node_psu) in nodes.items()
            if node_temp is not None
        ],
    )
    gauge(
        "l12_node_psu_watts",
        "Live chassis watts on one node.",
        [
            ({"bmc": ip, "node": index, "rack": rack}, node_psu)
            for ip, (index, rack, _node_temp, node_psu) in nodes.items()
            if node_psu is not None
        ],
    )
    gauge(
        "l12_gpu_watts",
        "Live watts for one GPU.",
        [({"gpu": gid}, watts) for gid, watts in gpus.items()],
    )
    gauge(
        "l12_cluster_used_kw",
        "Cluster PowerShelf draw, kilowatts.",
        [({}, cluster["used_kw"])] if "used_kw" in cluster else [],
    )
    gauge(
        "l12_cluster_gpu_kw",
        "Cluster GPU draw, kilowatts.",
        [({}, cluster["gpu_kw"])] if "gpu_kw" in cluster else [],
    )
    gauge(
        "l12_cluster_overhead_kw",
        "Cluster overhead above GPU draw, kilowatts.",
        [({}, cluster["overhead_kw"])] if "overhead_kw" in cluster else [],
    )
    gauge(
        "l12_cluster_available_kw",
        "Kilowatts left under the envelope.",
        [({}, cluster["available_kw"])] if "available_kw" in cluster else [],
    )
    gauge(
        "l12_cluster_total_kw",
        "Cluster power budget, kilowatts.",
        [({}, cluster["total_kw"])] if "total_kw" in cluster else [],
    )
    gauge(
        "l12_cluster_rack_count",
        "Racks included in the latest power sample.",
        [({}, cluster["rack_count"])] if "rack_count" in cluster else [],
    )
    gauge(
        "l12_cluster_gpu_count",
        "GPUs included in the latest power sample.",
        [({}, cluster["gpu_count"])] if "gpu_count" in cluster else [],
    )
    for field, help_text in (
        ("shelf_kw", "Rack PowerShelf draw, kilowatts."),
        ("gpu_kw", "Rack GPU draw, kilowatts."),
        ("overhead_kw", "Rack overhead, kilowatts."),
        ("allocated_kw", "Rack allocated kilowatts."),
    ):
        gauge(
            f"l12_rack_{field}",
            help_text,
            [({"rack": rid}, values[field]) for rid, values in racks.items() if field in values],
        )
    gauge(
        "l12_sensor_reading",
        "Latest Redfish sensor reading. unit is celsius, watts, or rpm.",
        [(labels, value) for value, labels in sensors],
    )
    lines.append("")
    return "\n".join(lines)


def status() -> str:
    body = _get("/api/v1/status/buildinfo")
    return "up" if isinstance(body, dict) and body.get("status") == "success" else "down"


def cluster_health_series(start: float, end: float, points: int) -> list[dict[str, Any]] | None:
    """Hottest °C and average PSU watts per bucket. None when Prometheus has nothing in the window."""
    step = _step(start, end, points)
    temp = _range(f"max_over_time(l12_cluster_temp_celsius[{step}s])", start, end, step)
    psu = _range(f"avg_over_time(l12_cluster_psu_watts[{step}s])", start, end, step)
    if temp is None or psu is None:
        return None
    merged = _merge_pair(temp, psu, "temp_c", "psu_w", temp_digits=2, psu_digits=1)
    return merged or None


def node_health_series(start: float, end: float, points: int) -> list[dict[str, Any]] | None:
    step = _step(start, end, points)
    temp = _matrix(f"max_over_time(l12_node_temp_celsius[{step}s])", start, end, step)
    psu = _matrix(f"avg_over_time(l12_node_psu_watts[{step}s])", start, end, step)
    if temp is None or psu is None:
        return None
    by_bmc: dict[str, dict[str, Any]] = {}

    def take(series: list[tuple[dict[str, str], list[tuple[float, float]]]], field: str) -> None:
        for labels, samples in series:
            ip = labels.get("bmc") or ""
            if not ip:
                continue
            row = by_bmc.setdefault(
                ip,
                {
                    "bmc_ip": ip,
                    "node_index": _index(labels.get("node")),
                    "rack_id": labels.get("rack") or None,
                    "temp": [],
                    "psu": [],
                },
            )
            if labels.get("node") and row["node_index"] is None:
                row["node_index"] = _index(labels.get("node"))
            if labels.get("rack") and not row["rack_id"]:
                row["rack_id"] = labels.get("rack")
            row[field] = samples

    take(temp, "temp")
    take(psu, "psu")
    out: list[dict[str, Any]] = []
    for row in by_bmc.values():
        plotted = _merge_pair(row["temp"], row["psu"], "temp_c", "psu_w", temp_digits=2, psu_digits=1)
        if not plotted:
            continue
        out.append(
            {
                "bmc_ip": row["bmc_ip"],
                "node_index": row["node_index"],
                "rack_id": row["rack_id"],
                "points": plotted,
            }
        )
    if not out:
        return None
    out.sort(key=lambda item: (str(item.get("rack_id") or ""), int(item.get("node_index") or 0), str(item.get("bmc_ip"))))
    return out


def watt_series(start: float, end: float, points: int) -> list[dict[str, Any]] | None:
    step = _step(start, end, points)
    used = _range(f"avg_over_time(l12_cluster_used_kw[{step}s])", start, end, step)
    gpu = _range(f"avg_over_time(l12_cluster_gpu_kw[{step}s])", start, end, step)
    if used is None or gpu is None:
        return None
    merged = _merge_pair(used, gpu, "power_kw", "gpu_kw", temp_digits=2, psu_digits=2)
    return merged or None


def gpu_watt_series(gpu_id: str, start: float, end: float, points: int) -> list[dict[str, float]] | None:
    step = _step(start, end, points)
    safe = _promql(gpu_id)
    samples = _range(f'avg_over_time(l12_gpu_watts{{gpu="{safe}"}}[{step}s])', start, end, step)
    if samples is None:
        return None
    if not samples:
        return None
    return [{"t": stamp, "w": round(value, 1)} for stamp, value in samples]


def cluster_watt_rows(start: float, end: float, limit: int) -> list[dict[str, Any]] | None:
    step = _step(start, end, limit)
    fields = (
        "used_kw",
        "gpu_kw",
        "overhead_kw",
        "available_kw",
        "total_kw",
        "rack_count",
        "gpu_count",
    )
    columns: dict[str, list[tuple[float, float]] | None] = {}
    for field in fields:
        columns[field] = _range(f"avg_over_time(l12_cluster_{field}[{step}s])", start, end, step)
        if columns[field] is None:
            return None
    stamps = sorted({round(stamp, 3) for samples in columns.values() if samples for stamp, _value in samples})
    if not stamps:
        return None
    if len(stamps) > limit:
        stamps = stamps[-limit:]
    lookup = {field: {round(stamp, 3): value for stamp, value in (samples or [])} for field, samples in columns.items()}
    rows: list[dict[str, Any]] = []
    for stamp in stamps:
        row: dict[str, Any] = {"ts": datetime.fromtimestamp(stamp, timezone.utc).isoformat()}
        for field in fields:
            value = lookup[field].get(stamp)
            if field in {"rack_count", "gpu_count"}:
                row[field] = int(round(value)) if value is not None else 0
            else:
                row[field] = round(value, 3) if value is not None else 0.0
        rows.append(row)
    return rows


def rack_watt_rows(rack_id: str, start: float, end: float, limit: int) -> list[dict[str, Any]] | None:
    step = _step(start, end, limit)
    safe = _promql(rack_id)
    fields = ("shelf_kw", "gpu_kw", "overhead_kw", "allocated_kw")
    columns: dict[str, list[tuple[float, float]] | None] = {}
    for field in fields:
        columns[field] = _range(
            f'avg_over_time(l12_rack_{field}{{rack="{safe}"}}[{step}s])',
            start,
            end,
            step,
        )
        if columns[field] is None:
            return None
    stamps = sorted({round(stamp, 3) for samples in columns.values() if samples for stamp, _value in samples})
    if not stamps:
        return None
    if len(stamps) > limit:
        stamps = stamps[-limit:]
    lookup = {field: {round(stamp, 3): value for stamp, value in (samples or [])} for field, samples in columns.items()}
    rows: list[dict[str, Any]] = []
    for stamp in stamps:
        row: dict[str, Any] = {
            "ts": datetime.fromtimestamp(stamp, timezone.utc).isoformat(),
            "rack_id": rack_id,
            "gpu_watts": None,
            "shelf_watts": None,
        }
        for field in fields:
            value = lookup[field].get(stamp)
            row[field] = round(value, 3) if value is not None else 0.0
        rows.append(row)
    return rows


def latest_sensors(sensor_name: str, macs: list[str], *, seconds_ago: int = 180) -> dict[str, float] | None:
    """Latest reading per BMC MAC. None when Prometheus cannot be reached."""
    name = _promql(str(sensor_name or "").strip())
    wanted = [str(mac).strip().lower() for mac in macs if str(mac).strip()]
    if not name or not wanted:
        return {}
    window = max(SCRAPE_S, min(int(seconds_ago or SCRAPE_S), 15 * 86400))
    matcher = "|".join(_promql_re(mac) for mac in wanted)
    query = f'last_over_time(l12_sensor_reading{{sensor="{name}",mac=~"{matcher}"}}[{window}s])'
    rows = _vector(query)
    if rows is None:
        return None
    out: dict[str, float] = {}
    stamps: dict[str, float] = {}
    keep = set(wanted)
    for labels, stamp, value in rows:
        mac = (labels.get("mac") or "").lower()
        if mac not in keep:
            continue
        prev = stamps.get(mac)
        if prev is not None and stamp < prev:
            continue
        stamps[mac] = stamp
        out[mac] = value
    return out


def last_rack_watts() -> dict[str, dict[str, float]] | None:
    shelf = _vector("l12_rack_shelf_kw")
    gpu = _vector("l12_rack_gpu_kw")
    if shelf is None or gpu is None:
        return None
    out: dict[str, dict[str, float]] = {}
    for labels, _stamp, value in shelf:
        rid = labels.get("rack") or ""
        if rid:
            out.setdefault(rid, {})["shelf_kw"] = round(value, 3)
    for labels, _stamp, value in gpu:
        rid = labels.get("rack") or ""
        if rid:
            out.setdefault(rid, {})["gpu_kw"] = round(value, 3)
    if not out:
        return None
    for slot in out.values():
        slot.setdefault("shelf_kw", 0.0)
        slot.setdefault("gpu_kw", 0.0)
    return out


def _step(start: float, end: float, points: int) -> int:
    span = max(float(end) - float(start), 1.0)
    return max(SCRAPE_S, int(span / max(1, int(points))))


def _range(query: str, start: float, end: float, step: int) -> list[tuple[float, float]] | None:
    """First series of a range query. None when Prometheus cannot be reached."""
    matrix = _matrix(query, start, end, step)
    if matrix is None:
        return None
    if not matrix:
        return []
    return matrix[0][1]


def _matrix(query: str, start: float, end: float, step: int) -> list[tuple[dict[str, str], list[tuple[float, float]]]] | None:
    body = _get(
        "/api/v1/query_range?"
        + urllib.parse.urlencode(
            {
                "query": query,
                "start": f"{float(start):.3f}",
                "end": f"{float(end):.3f}",
                "step": str(int(step)),
            }
        )
    )
    if not isinstance(body, dict) or body.get("status") != "success":
        return None
    result = (body.get("data") or {}).get("result") or []
    out: list[tuple[dict[str, str], list[tuple[float, float]]]] = []
    for series in result:
        labels = {str(k): str(v) for k, v in (series.get("metric") or {}).items()}
        samples: list[tuple[float, float]] = []
        for pair in series.get("values") or []:
            if not isinstance(pair, (list, tuple)) or len(pair) < 2:
                continue
            try:
                stamp = float(pair[0])
                value = float(pair[1])
            except (TypeError, ValueError):
                continue
            if _finite(value):
                samples.append((stamp, value))
        out.append((labels, samples))
    return out


def _vector(query: str) -> list[tuple[dict[str, str], float, float]] | None:
    body = _get("/api/v1/query?" + urllib.parse.urlencode({"query": query}))
    if not isinstance(body, dict) or body.get("status") != "success":
        return None
    out: list[tuple[dict[str, str], float, float]] = []
    for series in (body.get("data") or {}).get("result") or []:
        labels = {str(k): str(v) for k, v in (series.get("metric") or {}).items()}
        pair = series.get("value") or []
        if not isinstance(pair, (list, tuple)) or len(pair) < 2:
            continue
        try:
            stamp = float(pair[0])
            value = float(pair[1])
        except (TypeError, ValueError):
            continue
        if _finite(value):
            out.append((labels, stamp, value))
    return out


def _merge_pair(
    left: list[tuple[float, float]],
    right: list[tuple[float, float]],
    left_key: str,
    right_key: str,
    *,
    temp_digits: int,
    psu_digits: int,
) -> list[dict[str, Any]]:
    stamps = sorted({round(stamp, 3) for stamp, _value in left + right})
    left_map = {round(stamp, 3): value for stamp, value in left}
    right_map = {round(stamp, 3): value for stamp, value in right}
    out: list[dict[str, Any]] = []
    for stamp in stamps:
        a = left_map.get(stamp)
        b = right_map.get(stamp)
        if a is None and b is None:
            continue
        out.append(
            {
                "t": stamp,
                left_key: round(a, temp_digits) if a is not None else None,
                right_key: round(b, psu_digits) if b is not None else None,
            }
        )
    return out


def _get(path: str) -> dict[str, Any] | None:
    global _down_until
    base = (settings.prometheus_url or "").strip().rstrip("/")
    if not base:
        return None
    now = time.time()
    if now < _down_until:
        return None
    url = base + path
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=1.2) as resp:
            payload = resp.read()
        _down_until = 0.0
        parsed = json.loads(payload.decode("utf-8"))
        return parsed if isinstance(parsed, dict) else None
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError):
        _down_until = time.time() + _DOWN_HOLD_S
        return None


def _esc(value: str) -> str:
    return value.replace("\\", "\\\\").replace("\n", "\\n").replace('"', '\\"')


def _promql(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "")


def _promql_re(value: str) -> str:
    """Escape one label value for a PromQL double-quoted regex matcher."""
    special = set(r".+*?()|[]{}^$")
    out: list[str] = []
    for ch in value.replace("\n", ""):
        if ch == "\\":
            out.append("\\\\\\\\")
        elif ch == '"':
            out.append('\\"')
        elif ch in special:
            out.append("\\\\" + ch)
        else:
            out.append(ch)
    return "".join(out)


def _sensor_key(labels: dict[str, str]) -> str:
    return "\x1f".join(labels.get(key, "") for key in _SENSOR_LABELS)


def _num(value: float) -> str:
    return f"{value:.6g}"


def _finite(value: float | None) -> bool:
    return isinstance(value, (int, float)) and value == value and value not in (float("inf"), float("-inf"))


def _f(value: Any) -> float | None:
    if isinstance(value, (int, float)) and _finite(float(value)):
        return float(value)
    return None


def _index(value: str | None) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except ValueError:
        return None

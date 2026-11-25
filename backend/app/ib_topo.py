"""InfiniBand topology from iblinkinfo.

Port rows follow the L12 port-mapping rules: one row per local system and
port, Aggregation nodes dropped, and the highest Active port on a switch
marked as that switch's master cage.
"""

from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path

SCAN_PATH = Path(__file__).resolve().parents[1] / "data" / "ib" / "fabric_ports.json"
_CACHE: dict = {"at": 0.0, "key": "", "fabric": None}


def _short_switch(name: str) -> str:
    match = re.search(r"\(([0-9a-fA-F]+)\)\s*$", name)
    tail = (match.group(1) if match else name)[-4:].lower()
    return f"Q2-{tail}"


def _short_host(name: str) -> str:
    base = name.split("(")[0].strip()
    token = base.split()[0] if base else name
    return token[:18] or "host"


def _is_switch(name: str, row: dict | None = None) -> bool:
    if row and row.get("is_switch") is True:
        return True
    text = name.lower()
    return "quantum" in text or "switch" in text


def parse_iblinkinfo(text: str) -> dict:
    """Turn `iblinkinfo -l` text into the fabric_ports.json shape."""
    ports = []
    systems: dict[str, str] = {}
    for line in text.splitlines():
        if "==>" not in line:
            continue
        local_name_match = re.search(r'"([^"]+)"', line)
        if not local_name_match:
            continue
        local_name = local_name_match.group(1).strip()
        if "Aggregation" in local_name:
            continue
        local_guid_match = re.search(r"0x[0-9a-fA-F]+", line)
        local_guid = local_guid_match.group(0) if local_guid_match else ""
        local_short = local_guid[-8:] if local_guid else ""
        local_clean = f"{local_name} ({local_short})" if local_short else local_name
        if local_guid:
            systems[local_guid] = local_clean
        port_match = re.search(r"(\d+)\[", line)
        local_port = port_match.group(1) if port_match else "N/A"
        peer_part = line.split("==>")[-1]
        peer_name_match = re.search(r'"([^"]+)"', peer_part)
        peer_guid_match = re.search(r"0x[0-9a-fA-F]+", peer_part)
        peer_name = peer_name_match.group(1).strip() if peer_name_match else ""
        peer_guid = peer_guid_match.group(0) if peer_guid_match else ""
        if "Aggregation" in peer_name:
            peer_name = ""
            peer_guid = ""
        peer_short = peer_guid[-8:] if peer_guid else ""
        peer_clean = f"{peer_name} ({peer_short})" if peer_short and peer_name else peer_name
        if peer_guid and peer_name:
            systems[peer_guid] = peer_clean
        speed_match = re.search(r"(\d+X)\s+(\d+(?:\.\d+)?)\s*Gbps", line, re.I)
        if speed_match:
            speed = f"{speed_match.group(1).upper()} {speed_match.group(2)} Gbps"
        else:
            loose = re.search(r"(\d+(?:\.\d+)?)\s*Gbps", line)
            speed = f"{loose.group(1)} Gbps" if loose else "N/A"
        ports.append(
            {
                "local_system": local_clean,
                "local_port": local_port,
                "peer_system": peer_clean,
                "state": "Active" if "Active" in line else "Down",
                "speed": speed if peer_clean else "N/A",
                "is_switch": "Quantum" in local_name or "Switch" in local_name,
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"),
            }
        )
    return {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "total_systems": len(systems),
        "systems": list(systems.values()),
        "ports": ports,
        "source": "iblinkinfo",
    }


def try_iblinkinfo() -> dict | None:
    """Run a local iblinkinfo scan. Returns None when the tool is not here."""
    commands = (
        ["iblinkinfo", "-l"],
        ["iblinkinfo", "-C", "mlx5_0", "-P", "1", "-l"],
    )
    for cmd in commands:
        try:
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        except (FileNotFoundError, subprocess.TimeoutExpired, OSError):
            return None
        if result.returncode == 0 and "==>" in (result.stdout or ""):
            return parse_iblinkinfo(result.stdout)
    return None


def read_scan() -> dict | None:
    if not SCAN_PATH.is_file():
        return None
    try:
        data = json.loads(SCAN_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("ports"), list):
        return None
    return data


def write_scan(scan: dict) -> None:
    SCAN_PATH.parent.mkdir(parents=True, exist_ok=True)
    SCAN_PATH.write_text(json.dumps(scan, indent=2), encoding="utf-8")


def _dedup(ports: list[dict]) -> list[dict]:
    seen: set[tuple[str, str]] = set()
    unique = []
    for row in ports:
        local = str(row.get("local_system") or "").strip()
        port = str(row.get("local_port") or "").strip()
        if not local or "Aggregation" in local:
            continue
        key = (local, port)
        if key in seen:
            continue
        seen.add(key)
        peer = str(row.get("peer_system") or "").strip()
        if "Aggregation" in peer:
            peer = ""
        unique.append({**row, "local_system": local, "local_port": port, "peer_system": peer})
    return unique


def fabric_from_scan(scan: dict) -> dict:
    rows = _dedup(scan.get("ports") or [])
    by_local: dict[str, list[dict]] = {}
    for row in rows:
        by_local.setdefault(row["local_system"], []).append(row)

    def switch_name(name: str) -> bool:
        sample = by_local.get(name, [{}])[0]
        return _is_switch(name, sample)

    names = list(by_local)
    switches = [name for name in names if switch_name(name)]
    hosts = [name for name in names if name not in switches]

    def peer_port(local: str, port: str, peer: str) -> str:
        hits = [
            other
            for other in by_local.get(peer, [])
            if other.get("state") == "Active" and other.get("peer_system") == local
        ]
        if len(hits) == 1:
            return str(hits[0]["local_port"])
        same = [other for other in hits if str(other["local_port"]) == port]
        if same:
            return str(same[0]["local_port"])
        return "N/A"

    degree: dict[str, int] = {name: 0 for name in switches}
    for name in switches:
        peers = set()
        for row in by_local[name]:
            peer = row.get("peer_system") or ""
            if row.get("state") == "Active" and peer in degree and peer != name:
                peers.add(peer)
        degree[name] = len(peers)
    spine_name = max(switches, key=lambda name: (degree[name], name)) if switches and max(degree.values() or [0]) > 0 else None

    def node_id(name: str) -> str:
        if name in switches:
            return _short_switch(name)
        return _short_host(name)

    ids = {name: node_id(name) for name in names}
    # Keep ids unique if two hosts shorten the same way.
    used: dict[str, int] = {}
    for name, raw in list(ids.items()):
        n = used.get(raw, 0) + 1
        used[raw] = n
        if n > 1:
            ids[name] = f"{raw}-{n}"

    nodes = []
    for name in switches:
        role = "spine" if name == spine_name else "leaf"
        nodes.append(
            {
                "id": ids[name],
                "name": ids[name],
                "label": name,
                "role": role,
                "hall_id": None,
                "hall_name": None if role == "spine" else "IB",
                "row": 1,
                "ports": len(by_local[name]),
            }
        )
    for name in hosts:
        nodes.append(
            {
                "id": ids[name],
                "name": ids[name],
                "label": name,
                "role": "rack",
                "hall_id": None,
                "hall_name": "IB",
                "row": 1,
                "ports": len(by_local[name]),
                "power_state": "on",
            }
        )

    master: dict[str, int] = {}
    for name, group in by_local.items():
        if name not in switches:
            continue
        active_nums = []
        for row in group:
            if row.get("state") != "Active" or not row.get("peer_system"):
                continue
            try:
                active_nums.append(int(row["local_port"]))
            except ValueError:
                continue
        if active_nums:
            master[name] = max(active_nums)

    ports = []
    links = []
    seen_links: set[tuple[str, str]] = set()
    speeds = []
    for row in rows:
        local = row["local_system"]
        peer = row.get("peer_system") or ""
        local_id = ids.get(local, local)
        peer_id = ids.get(peer, peer) if peer else ""
        state = row.get("state") or "Down"
        speed = row.get("speed") or "N/A"
        local_switch = local in switches
        peer_switch = peer in switches
        if local_switch and peer_switch:
            role = "uplink"
        elif local_switch:
            role = "downlink"
        else:
            role = "host"
        try:
            logical = int(row["local_port"])
        except ValueError:
            logical = -1
        is_master = local in master and logical == master[local]
        physical = f"QSFP-DD {row['local_port']}" if local_switch else f"HCA {row['local_port']}"
        ports.append(
            {
                "local_system": local_id,
                "local_port": str(row["local_port"]),
                "physical_port": physical,
                "peer_system": peer_id,
                "peer_port": peer_port(local, str(row["local_port"]), peer) if peer else "N/A",
                "state": state,
                "speed": speed if state == "Active" and peer else "N/A",
                "cable_pn": row.get("cable_pn") or "N/A",
                "role": role,
                "hall_name": "IB",
                "master": is_master,
            }
        )
        if state == "Active" and peer and peer in ids and local in ids and local_id != peer_id:
            pair = tuple(sorted((local_id, peer_id)))
            if pair not in seen_links:
                seen_links.add(pair)
                if speed and speed != "N/A":
                    speeds.append(speed)
                from_id, to_id = (local_id, peer_id) if local_switch else (peer_id, local_id)
                from_port = str(row["local_port"]) if from_id == local_id else peer_port(local, str(row["local_port"]), peer)
                to_port = peer_port(local, str(row["local_port"]), peer) if from_id == local_id else str(row["local_port"])
                link_role = "uplink" if local_switch and peer_switch else "downlink"
                links.append(
                    {
                        "id": f"{from_id}:{from_port}->{to_id}:{to_port}",
                        "from_id": from_id,
                        "to_id": to_id,
                        "from_name": from_id,
                        "to_name": to_id,
                        "from_port": from_port,
                        "to_port": to_port,
                        "role": link_role,
                        "speed": speed,
                        "state": "Active",
                        "hall_id": None,
                    }
                )

    active_ports = [row for row in ports if row["state"] == "Active" and row["peer_system"]]
    stamped = str(scan.get("timestamp") or "")
    return {
        "nodes": nodes,
        "links": links,
        "ports": ports,
        "measured": False,
        "summary": {
            "spines": sum(1 for node in nodes if node["role"] == "spine"),
            "leaves": sum(1 for node in nodes if node["role"] == "leaf"),
            "racks": sum(1 for node in nodes if node["role"] == "rack"),
            "total_ports": len(ports),
            "active_ports": len(active_ports),
            "speed": speeds[0] if speeds else "N/A",
            "source": scan.get("source") or "iblinkinfo",
            "scanned_at": stamped,
        },
    }


def current_fabric(rescan: bool = False) -> dict | None:
    """Real IB fabric. A fresh iblinkinfo wins; otherwise the last scan file."""
    key = ""
    scan = None
    if rescan:
        scan = try_iblinkinfo()
        if scan and scan.get("ports"):
            write_scan(scan)
            key = f"live:{scan.get('timestamp')}"
    if scan is None:
        scan = read_scan()
        if scan is None:
            return None
        try:
            key = f"file:{SCAN_PATH.stat().st_mtime_ns}"
        except OSError:
            key = "file"
    now = time.time()
    if _CACHE["fabric"] is not None and _CACHE["key"] == key and now - float(_CACHE["at"]) < 300 and not rescan:
        return _CACHE["fabric"]
    fabric = fabric_from_scan(scan)
    _CACHE["at"] = now
    _CACHE["key"] = key
    _CACHE["fabric"] = fabric
    return fabric

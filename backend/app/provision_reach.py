"""Live BMC and OS reachability for the provision list.

OS starts from Argus alive/unalive (the node heartbeat). BMC and OS are then
checked from that node's PXE: TCP 443 for the BMC, TCP 22 for the OS. A closed
port replaces a stale heartbeat. A missed check keeps the previous answer.
"""

from __future__ import annotations

import threading
import time

_LOCK = threading.Lock()
_CACHE: dict[str, tuple[str, str]] = {}
_WATCH: threading.Thread | None = None
_WATCH_LOCK = threading.Lock()
_REFRESH_LOCK = threading.Lock()
_INTERVAL_S = 15.0
_PORT_BMC = 443
_PORT_OS = 22

_KEEP_WHEN_UP = ("sol", "pxe", "imaging", "failed")
_OFFLINE_WHEN_PARTIAL = ("ready", "offline", "dhcp", "registered")


def peek(node_id: str) -> tuple[str, str]:
    with _LOCK:
        return _CACHE.get(node_id, ("unknown", "unknown"))


def display_status(stored: str, bmc: str, os_reach: str) -> str:
    """Status the list shows. A node with no live BMC and no live OS is offline."""
    stored = stored or "registered"
    if bmc == "down" and os_reach == "down":
        return "offline"
    if bmc == "up" or os_reach == "up":
        if stored in _KEEP_WHEN_UP:
            return stored
        return "ready"
    if os_reach == "down" and bmc != "up" and stored in _OFFLINE_WHEN_PARTIAL:
        return "offline"
    if bmc == "down" and os_reach != "up" and stored in ("ready", "offline"):
        return "offline"
    return stored


def ensure_watch() -> None:
    global _WATCH
    with _WATCH_LOCK:
        thread = _WATCH
        if thread is not None and thread.is_alive():
            return
        thread = threading.Thread(target=_loop, name="provision-reach", daemon=True)
        _WATCH = thread
        thread.start()


def _loop() -> None:
    while True:
        started = time.time()
        try:
            _refresh()
        except Exception:
            pass
        remain = _INTERVAL_S - (time.time() - started)
        if remain > 0:
            time.sleep(remain)


def _refresh() -> None:
    if not _REFRESH_LOCK.acquire(blocking=False):
        return
    try:
        rows = _load_rows()
        alive, unalive = _liveness()
        probed: dict[tuple[str, int], bool] = {}
        _store(_states(rows, alive, unalive, probed))
        by_host: dict[str, list[dict[str, str]]] = {}
        for row in rows:
            host = row["pxe"]
            if host:
                by_host.setdefault(host, []).append(row)
        for host, group in by_host.items():
            got = _probe(host, group)
            if not got:
                continue
            probed.update(got)
            _store(_states(rows, alive, unalive, probed))
    finally:
        _REFRESH_LOCK.release()


def _load_rows() -> list[dict[str, str]]:
    from .db import SessionLocal
    from .provision import _live_nodes

    db = SessionLocal()
    try:
        nodes = _live_nodes(db)
        return [
            {
                "id": node.id,
                "mac": (node.bmc_mac or "").strip().lower(),
                "bmc_ip": (node.bmc_ip or "").strip(),
                "os_ip": (node.os_ip or "").strip(),
                "pxe": (node.pxe_server or "").strip(),
            }
            for node in nodes
        ]
    finally:
        db.close()


def _liveness() -> tuple[set[str], set[str]]:
    from . import cluster_controller
    from .db import SessionLocal
    from .pxe_servers import controller_sources

    alive: set[str] = set()
    unalive: set[str] = set()
    db = SessionLocal()
    try:
        sources = controller_sources(db)
    finally:
        db.close()
    for src in sources:
        try:
            up, down = cluster_controller.node_liveness(src.base)
        except Exception:
            continue
        alive |= up
        unalive |= down
    unalive -= alive
    return alive, unalive


def _states(
    rows: list[dict[str, str]],
    alive: set[str],
    unalive: set[str],
    probed: dict[tuple[str, int], bool],
) -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    for row in rows:
        mac = row["mac"]
        if mac and mac in alive:
            os_reach = "up"
        elif mac and mac in unalive:
            os_reach = "down"
        else:
            os_reach = "unknown"
        bmc = "unknown"
        os_ip = row["os_ip"]
        bmc_ip = row["bmc_ip"]
        if os_ip and (os_ip, _PORT_OS) in probed:
            os_reach = "up" if probed[(os_ip, _PORT_OS)] else "down"
        if bmc_ip and (bmc_ip, _PORT_BMC) in probed:
            bmc = "up" if probed[(bmc_ip, _PORT_BMC)] else "down"
        out[row["id"]] = (bmc, os_reach)
    return out


def _probe(host: str, rows: list[dict[str, str]]) -> dict[tuple[str, int], bool] | None:
    from . import pxe_hop

    pairs: list[str] = []
    seen: set[tuple[str, int]] = set()
    for row in rows:
        for ip, port in ((row["bmc_ip"], _PORT_BMC), (row["os_ip"], _PORT_OS)):
            if not ip or (ip, port) in seen:
                continue
            seen.add((ip, port))
            pairs.append(f"{ip} {port}")
    if not pairs:
        return {}
    if not pxe_hop.ensure_host(host):
        return None
    script = (
        "import socket\n"
        "from concurrent.futures import ThreadPoolExecutor\n"
        f"items = {pairs!r}\n"
        "def chk(it):\n"
        "    ip, port = it.split()\n"
        "    s = socket.socket()\n"
        "    s.settimeout(0.6)\n"
        "    try:\n"
        "        s.connect((ip, int(port)))\n"
        "        print(ip + ' ' + port + ' up', flush=True)\n"
        "    except Exception:\n"
        "        print(ip + ' ' + port + ' down', flush=True)\n"
        "    finally:\n"
        "        s.close()\n"
        "with ThreadPoolExecutor(max_workers=32) as ex:\n"
        "    list(ex.map(chk, items))\n"
    )
    try:
        with pxe_hop.on_host(host):
            code, out, _err = pxe_hop.run("python3 -", timeout=25.0, stdin_data=script)
    except Exception:
        return None
    found: dict[tuple[str, int], bool] = {}
    for line in (out or "").splitlines():
        parts = line.split()
        if len(parts) != 3 or parts[2] not in ("up", "down"):
            continue
        try:
            port = int(parts[1])
        except ValueError:
            continue
        found[(parts[0], port)] = parts[2] == "up"
    if code != 0 and not found:
        return None
    return found


def _store(states: dict[str, tuple[str, str]]) -> None:
    with _LOCK:
        _CACHE.clear()
        _CACHE.update(states)

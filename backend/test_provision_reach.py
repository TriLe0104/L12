"""Reachability shown on the provision node list."""

from datetime import datetime, timedelta, timezone

from app.provision_argus import _status
from app.provision_reach import _states, display_status


def test_stale_heartbeat_is_offline():
    old = (datetime.now(timezone.utc) - timedelta(hours=20)).isoformat()
    assert _status({"test_status": "idle", "last_alive": old, "bmc_ip": "10.0.0.1"}) == "offline"


def test_fresh_heartbeat_is_ready():
    fresh = datetime.now(timezone.utc).isoformat()
    assert _status({"test_status": "idle", "last_alive": fresh, "bmc_ip": "10.0.0.1"}) == "ready"


def test_running_test_stays_sol_until_ports_say_otherwise():
    old = (datetime.now(timezone.utc) - timedelta(hours=20)).isoformat()
    assert _status({"test_status": "running", "last_alive": old}) == "sol"


def test_no_heartbeat_with_bmc_stays_dhcp():
    assert _status({"test_status": "idle", "bmc_ip": "10.0.0.1"}) == "dhcp"


def test_both_ports_down_is_offline():
    assert display_status("ready", "down", "down") == "offline"
    assert display_status("sol", "down", "down") == "offline"


def test_one_side_up_stays_reachable():
    assert display_status("ready", "up", "down") == "ready"
    assert display_status("sol", "up", "down") == "sol"
    assert display_status("offline", "down", "up") == "ready"


def test_os_down_without_a_bmc_answer_is_offline():
    assert display_status("ready", "unknown", "down") == "offline"


def test_unknown_keeps_the_stored_status():
    assert display_status("ready", "unknown", "unknown") == "ready"
    assert display_status("dhcp", "unknown", "unknown") == "dhcp"


def test_open_port_overrides_a_dead_heartbeat():
    rows = [{"id": "n", "mac": "aa", "bmc_ip": "10.0.0.2", "os_ip": "10.0.0.3", "pxe": "h"}]
    assert _states(rows, set(), {"aa"}, {("10.0.0.2", 443): True, ("10.0.0.3", 22): False})["n"] == ("up", "down")
    assert _states(rows, set(), {"aa"}, {})["n"] == ("unknown", "down")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(name)
    print("ok")

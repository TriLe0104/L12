"""Temperature and PSU history, and the hold that keeps an empty BMC read from blanking the last values."""

import app.bmc_health as health


def _rich_node():
    return {
        "bmc_ip": "10.1.1.1",
        "via": "hop",
        "status": "ok",
        "thermal": {"status": "ok", "hottest_c": 46.5, "temps": [{"name": "GPU 0", "celsius": 46.5}], "gpu_temps": []},
        "power": {"status": "ok", "watts": 1800.0, "psus": [{"id": "PSU1", "watts": 1800.0}], "psu_count": 1},
        "fans": {"status": "ok", "rpm_avg": 3000, "items": [{"name": "FAN 1"}]},
        "leak": {"status": "ok", "detectors": [{"label": "Leak 1", "status": "ok"}]},
        "held": {"thermal": 1_000.0, "power": 1_000.0, "fans": 1_000.0, "leak": 1_000.0},
    }


def _thin_node():
    return {
        "bmc_ip": "10.1.1.1",
        "via": "hop",
        "status": "ok",
        "thermal": {"status": "unknown", "hottest_c": None, "temps": [], "gpu_temps": []},
        "power": {"status": "unknown", "watts": None, "psus": [], "psu_count": 0},
        "fans": {"status": "unknown", "items": []},
        "leak": {"status": "unknown", "detectors": []},
    }


def test_gpu_die_temps_come_from_the_platform_report_not_the_nic():
    temps = [
        {"name": "BlueField_0_Temp_0", "celsius": 53.0},
        {"name": "ProcessorModule_0_MemCntl_0_Mem0OvertTemp_0", "celsius": 105.0},
        {"name": "ProcessorModule_0_Inlet_Temp_0", "celsius": 31.0},
        {"name": "HGX_GPU_0_DRAM_0_Temp_0", "celsius": 40.0},
    ]
    report = {
        "MetricValues": [
            {"MetricId": "HGX_GPU_0_TEMP_0", "MetricValue": "62.5"},
            {"MetricId": "HGX_GPU_1_TEMP_0", "MetricValue": "64"},
            {"MetricId": "HGX_GPU_0_Power_0", "MetricValue": "1400"},
            {"MetricId": "HGX_GPU_0_DRAM_0_Temp_0", "MetricValue": "40"},
            {"MetricProperty": "/redfish/v1/Chassis/HGX_GPU_2/Sensors/HGX_GPU_2_TEMP_0", "MetricValue": "61"},
            {"MetricId": "HGX_GPU_3_TEMP_0", "MetricValue": "90", "Oem": {"Nvidia": {"MetricValueStale": True}}},
        ]
    }
    got = {row["index"]: row["celsius"] for row in health._gpu_temps(temps, report)}
    assert got == {0: 62.5, 1: 64.0, 2: 61.0}
    kept = health._cap_temps(temps + health._report_readings(report))
    names = [row["name"] for row in kept]
    assert "HGX_GPU_0_TEMP_0" in names
    assert "ProcessorModule_0_MemCntl_0_Mem0OvertTemp_0" not in names


def test_one_based_gpu_temp_sensors_land_on_gpu_0_through_3():
    report = {
        "MetricValues": [
            {"MetricId": f"HGX_GPU_{i}_TEMP_0", "MetricValue": str(40 + i)} for i in range(1, 5)
        ]
    }
    got = health._gpu_temps([], report)
    assert [row["index"] for row in got] == [0, 1, 2, 3]
    assert [row["celsius"] for row in got] == [41.0, 42.0, 43.0, 44.0]


def test_inlet_proxy_still_maps_four_gpus_when_the_die_sensor_is_absent():
    temps = [
        {"name": "ProcessorModule_0_Inlet_Temp_0", "celsius": 30.0},
        {"name": "ProcessorModule_0_Inlet_Temp_1", "celsius": 31.0},
        {"name": "ProcessorModule_1_Inlet_Temp_0", "celsius": 32.0},
        {"name": "ProcessorModule_1_Inlet_Temp_1", "celsius": 33.0},
        {"name": "ProcessorModule_0_Exhaust_Temp_0", "celsius": 48.0},
    ]
    got = health._gpu_temps(temps)
    assert [row["celsius"] for row in got] == [30.0, 31.0, 32.0, 33.0]


def test_empty_read_keeps_temperature_and_psu_inside_the_hold():
    kept = health._keep_attrs(_thin_node(), _rich_node(), now=1_050.0)
    assert kept["thermal"]["hottest_c"] == 46.5
    assert kept["power"]["watts"] == 1800.0
    assert kept["power"]["psu_count"] == 1
    assert kept["fans"]["rpm_avg"] == 3000
    assert kept["leak"]["status"] == "ok"
    assert kept["held"]["thermal"] == 1_000.0


def test_empty_read_clears_attributes_after_the_hold():
    kept = health._keep_attrs(_thin_node(), _rich_node(), now=1_000.0 + health._ATTR_HOLD_S + 1)
    assert kept["thermal"]["hottest_c"] is None
    assert kept["power"]["watts"] is None
    assert kept["fans"].get("items") == []


def test_fresh_reading_replaces_the_held_value():
    fresh = _thin_node()
    fresh["thermal"] = {"status": "ok", "hottest_c": 51.0, "temps": [{"name": "GPU 0", "celsius": 51.0}]}
    fresh["power"] = {"status": "ok", "watts": 2100.0, "psus": [{"id": "PSU1"}], "psu_count": 1}
    kept = health._keep_attrs(fresh, _rich_node(), now=1_050.0)
    assert kept["thermal"]["hottest_c"] == 51.0
    assert kept["power"]["watts"] == 2100.0
    assert kept["held"]["thermal"] == 1_050.0
    assert kept["held"]["power"] == 1_050.0


def test_partial_store_does_not_drop_the_other_node():
    saved = dict(health._SNAP)
    hist = list(health._HIST)
    hist_nodes = list(health._NODE_HIST)
    hist_status = list(health._STATUS_HIST)
    loaded = health._HIST_LOADED
    last = health._last_sample
    last_node = health._last_node_sample
    write = health._write_sample
    health._write_sample = lambda *a, **k: None
    try:
        health._SNAP["nodes"] = [
            {"bmc_ip": "10.1.1.1", "status": "ok", "error": None, "thermal": {"hottest_c": 40, "temps": [{"celsius": 40}]}},
            {"bmc_ip": "10.1.1.2", "status": "ok", "error": None, "thermal": {"hottest_c": 42, "temps": [{"celsius": 42}]}},
        ]
        health._store(
            [{"bmc_ip": "10.1.1.1", "status": "ok", "thermal": {"hottest_c": 41, "temps": [{"celsius": 41}]}}],
            "hop",
            [],
        )
        ips = {n["bmc_ip"] for n in health._SNAP["nodes"]}
        assert ips == {"10.1.1.1", "10.1.1.2"}
        health._store(
            [{"bmc_ip": "10.1.1.1", "status": "ok", "thermal": {"hottest_c": 41, "temps": [{"celsius": 41}]}}],
            "hop",
            [],
            final=True,
        )
        ips = {n["bmc_ip"] for n in health._SNAP["nodes"]}
        assert ips == {"10.1.1.1"}
    finally:
        health._write_sample = write
        health._SNAP.clear()
        health._SNAP.update(saved)
        health._HIST[:] = hist
        health._NODE_HIST[:] = hist_nodes
        health._STATUS_HIST[:] = hist_status
        health._HIST_LOADED = loaded
        health._last_sample = last
        health._last_node_sample = last_node


def test_bucket_uses_the_hottest_temp_and_skips_empty_gaps():
    start = 0.0
    end = 100.0
    rows = [
        (10.0, 40.0, 1000.0),
        (20.0, 70.0, 3000.0),
        (80.0, 50.0, 2000.0),
        (250.0, 99.0, 9.0),
    ]
    out = health.bucket_telemetry(rows, start, end, points=2)
    assert len(out) == 2
    assert out[0]["temp_c"] == 70.0
    assert out[0]["psu_w"] == 2000.0
    assert out[1]["temp_c"] == 50.0
    assert all(p["t"] <= end for p in out)


def test_node_bucket_keeps_the_hottest_temp_and_average_watts():
    rows = [
        (
            10.0,
            [
                ["10.1.1.2", 2, "rack-a", 30.0, 500.0],
                ["10.1.1.1", 1, "rack-a", 40.0, 1000.0],
            ],
        ),
        (20.0, [["10.1.1.1", 1, "rack-a", 70.0, 3000.0]]),
        (80.0, [["10.1.1.1", 1, "rack-a", 50.0, 2000.0]]),
        (250.0, [["10.1.1.1", 1, "rack-a", 99.0, 9.0]]),
        (40.0, []),
    ]
    out = health.bucket_node_telemetry(rows, 0.0, 100.0, points=2)
    assert [row["bmc_ip"] for row in out] == ["10.1.1.1", "10.1.1.2"]
    assert out[0]["points"][0]["temp_c"] == 70.0
    assert out[0]["points"][0]["psu_w"] == 2000.0
    assert out[0]["points"][1]["temp_c"] == 50.0
    assert out[0]["points"][1]["psu_w"] == 2000.0
    assert len(out[1]["points"]) == 1
    assert out[1]["points"][0]["temp_c"] == 30.0
    assert out[1]["points"][0]["psu_w"] == 500.0
    assert all(point["t"] <= 100.0 for row in out for point in row["points"])


def test_status_blob_needs_a_known_sensor():
    assert health._status_blob({"leak": {"status": "unknown"}}) is None
    assert health._status_blob(None) is None
    blob = health._status_blob(
        {
            "leak": {"status": "ok"},
            "temperature": {"status": "warning"},
            "system": {"status": "ok"},
            "power_shelf": {"status": "critical"},
            "psu": {"status": "ok"},
            "fans": {"status": "critical"},
        }
    )
    assert blob == {
        "leak": "ok",
        "temperature": "warning",
        "system": "ok",
        "power_shelf": "critical",
        "psu": "ok",
        "fans": "critical",
    }


def test_status_attaches_to_history_buckets():
    saved = list(health._HIST)
    saved_status = list(health._STATUS_HIST)
    loaded = health._HIST_LOADED
    snap = dict(health._SNAP)
    now = 3_000_000.0
    try:
        health._HIST_LOADED = True
        health._HIST[:] = [(now - 100, 40.0, 1000.0)]
        health._STATUS_HIST[:] = [
            (
                now - 100,
                {
                    "leak": "ok",
                    "temperature": "warning",
                    "system": "ok",
                    "power_shelf": "ok",
                    "psu": "ok",
                    "fans": "critical",
                },
            )
        ]
        health._SNAP["summary"] = {}
        health._SNAP["t"] = 0
        start, end, _key, points = health.telemetry_window("1d", now=now)
        series = health.telemetry_series(start, end, points=points)
        marked = [point for point in series if point.get("leak")]
        assert marked
        assert marked[0]["leak"] == "ok"
        assert marked[0]["fans"] == "critical"
        assert marked[0]["temperature"] == "warning"
        assert marked[0]["power_shelf"] == "ok"
        assert all(start <= point["t"] <= end for point in series)
    finally:
        health._HIST[:] = saved
        health._STATUS_HIST[:] = saved_status
        health._HIST_LOADED = loaded
        health._SNAP.clear()
        health._SNAP.update(snap)


def test_telemetry_window_is_one_day_three_days_and_one_week():
    start, end, key, points = health.telemetry_window("1d", now=1_000_000.0)
    assert key == "1d" and end - start == 86400 and points == health.TELEM_POINTS["1d"]
    start, end, key, _points = health.telemetry_window("3d", now=1_000_000.0)
    assert key == "3d" and end - start == 3 * 86400
    start, end, key, _points = health.telemetry_window("1w", now=1_000_000.0)
    assert key == "1w" and end - start == 7 * 86400
    _start, _end, key, _points = health.telemetry_window("nope", now=1_000_000.0)
    assert key == "1d"


def test_series_stays_inside_the_requested_window():
    saved = list(health._HIST)
    loaded = health._HIST_LOADED
    snap = dict(health._SNAP)
    now = 2_000_000.0
    try:
        health._HIST_LOADED = True
        health._HIST[:] = [
            (now - 2 * 86400, 30.0, 100.0),
            (now - 3600, 44.0, 1500.0),
            (now - 8 * 86400, 90.0, 9.0),
        ]
        health._SNAP["summary"] = {}
        health._SNAP["t"] = 0
        start, end, _key, points = health.telemetry_window("1d", now=now)
        series = health.telemetry_series(start, end, points=points)
        assert series
        assert all(start <= p["t"] <= end for p in series)
        assert max(p["temp_c"] for p in series if p["temp_c"] is not None) == 44.0
        week_start, week_end, _key, week_points = health.telemetry_window("1w", now=now)
        week = health.telemetry_series(week_start, week_end, points=week_points)
        temps = [p["temp_c"] for p in week if p["temp_c"] is not None]
        assert 44.0 in temps and 30.0 in temps
        assert 90.0 not in temps
    finally:
        health._HIST[:] = saved
        health._HIST_LOADED = loaded
        health._SNAP.clear()
        health._SNAP.update(snap)


def test_health_script_waits_and_retries_empty_attributes():
    import app.pxe_hop as hop

    src = hop._HOP_HEALTH
    assert "ATTR_WAIT = 2.0" in src
    assert "temps_ready" in src
    assert "watts_ready" in src
    compile(src, "l12-bmc-health.py", "exec")

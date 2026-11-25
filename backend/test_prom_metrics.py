"""Prometheus exposition and rollup merge. No server required."""

import app.prom as prom


def setup_function():
    prom.reset()


def teardown_function():
    prom.reset()


def test_render_keeps_real_samples_and_skips_empty_ones():
    prom.observe_health(41.5, 1800.0, [["10.1.1.8", 15, "GB300-POC3", 41.5, None]])
    prom.observe_gpus([("rack-n15-g0", 900.0)])
    text = prom.render()
    assert "l12_cluster_temp_celsius 41.5" in text
    assert "l12_cluster_psu_watts 1800" in text
    assert 'l12_node_temp_celsius{bmc="10.1.1.8",node="15",rack="GB300-POC3"} 41.5' in text
    assert "l12_node_psu_watts{" not in text
    assert 'l12_gpu_watts{gpu="rack-n15-g0"} 900' in text


def test_render_quotes_label_characters():
    prom.observe_gpus([('gpu"a\\b', 1.0)])
    text = prom.render()
    assert r'gpu="gpu\"a\\b"' in text


def test_merge_pairs_temperature_and_watts_on_the_same_stamps():
    out = prom._merge_pair(
        [(100.0, 40.0), (200.0, 51.25)],
        [(100.0, 1000.0), (300.0, 20.0)],
        "temp_c",
        "psu_w",
        temp_digits=2,
        psu_digits=1,
    )
    assert out == [
        {"t": 100.0, "temp_c": 40.0, "psu_w": 1000.0},
        {"t": 200.0, "temp_c": 51.25, "psu_w": None},
        {"t": 300.0, "temp_c": None, "psu_w": 20.0},
    ]


def test_step_is_at_least_the_scrape_interval():
    assert prom._step(0, 10, 100) == prom.SCRAPE_S
    assert prom._step(0, 86400, 288) == 300


def test_named_sensors_render_and_a_down_shelf_drops_off():
    prom.observe_sensors(
        "shelf",
        [
            {
                "sensor": "TotalPowerOut",
                "unit": "watts",
                "value": 1600.0,
                "mac": "AA:BB",
                "bmc": "10.1.1.1",
                "rack": "GB300-POC3",
                "shelf": "1",
            }
        ],
    )
    prom.observe_sensors(
        "node",
        [{"sensor": "GPU 0", "unit": "celsius", "value": 46.5, "bmc": "10.1.1.8", "node": "15"}],
        replace=True,
    )
    text = prom.render()
    assert 'l12_sensor_reading{sensor="TotalPowerOut",unit="watts",mac="aa:bb",bmc="10.1.1.1",rack="GB300-POC3",shelf="1"} 1600' in text
    assert 'l12_sensor_reading{sensor="GPU 0",unit="celsius",bmc="10.1.1.8",node="15"} 46.5' in text
    prom.drop_sensors("shelf", bmc="10.1.1.1", shelf="1")
    assert "TotalPowerOut" not in prom.render()
    assert "GPU 0" in prom.render()


def test_latest_sensors_reads_the_last_prometheus_point():
    seen: dict[str, str] = {}

    def fake(path: str):
        seen["path"] = path
        return {
            "status": "success",
            "data": {
                "result": [
                    {"metric": {"mac": "aa:bb", "sensor": "TotalPowerOut"}, "value": [1000, "1600"]},
                    {"metric": {"mac": "cc:dd", "sensor": "TotalPowerOut"}, "value": [1001, "4100"]},
                    {"metric": {"mac": "ee:ff", "sensor": "TotalPowerOut"}, "value": [1002, "1"]},
                ]
            },
        }

    original = prom._get
    prom._get = fake
    try:
        out = prom.latest_sensors("TotalPowerOut", ["AA:BB", "cc:dd"], seconds_ago=180)
    finally:
        prom._get = original
    assert out == {"aa:bb": 1600.0, "cc:dd": 4100.0}
    assert "last_over_time" in seen["path"]
    assert "TotalPowerOut" in seen["path"]
    assert prom._promql_re("a.b") == "a\\\\.b"


def test_latest_sensor_does_not_call_argus():
    import app.cluster_controller as cc

    saved = cc._authed
    saved_cache = dict(cc._sensor_cache)
    cc._sensor_cache.clear()

    def boom(*_a, **_k):
        raise AssertionError("argus graphdata")

    cc._authed = boom
    original = prom.latest_sensors
    prom.latest_sensors = lambda *_a, **_k: {"aa:bb": 1600.0}
    try:
        assert cc.latest_sensor("TotalPowerOut", ["AA:BB"]) == {"aa:bb": 1600.0}
        assert cc.latest_sensor("TotalPowerOut", []) == {}
    finally:
        prom.latest_sensors = original
        cc._authed = saved
        cc._sensor_cache.clear()
        cc._sensor_cache.update(saved_cache)


def test_health_snapshot_sensors_keep_their_names():
    import app.bmc_health as health

    saved = dict(health._SNAP)
    macs = health._MAC_CACHE
    health._MAC_CACHE = (10**12, {"10.1.1.8": "aa:bb:cc:dd:ee:ff"})
    health._SNAP["nodes"] = [
        {
            "bmc_ip": "10.1.1.8",
            "rack_id": "GB300-POC3",
            "node_index": 15,
            "thermal": {"temps": [{"name": "HGX_GPU_0_TEMP_0", "celsius": 46.5}, {"celsius": 1.0}]},
            "power": {"psus": [{"id": "PSU1", "watts": 900.0}, {"id": "PSU2"}]},
            "fans": {"items": [{"name": "FAN1", "rpm": 3000}, {"name": "FAN2", "pct": 40}]},
        }
    ]
    try:
        prom.observe_sensors("node", health._named_sensor_rows(), replace=True)
        text = prom.render()
    finally:
        health._SNAP.clear()
        health._SNAP.update(saved)
        health._MAC_CACHE = macs
    assert 'sensor="HGX_GPU_0_TEMP_0",unit="celsius",mac="aa:bb:cc:dd:ee:ff"' in text
    assert 'sensor="PSU1",unit="watts"' in text
    assert "PSU2" not in text
    assert 'sensor="FAN1",unit="rpm"' in text
    assert "FAN2" not in text


def test_shelf_power_out_is_published_as_total_power_out():
    import app.gpu_power as gp

    gp._publish_shelf_sensor(
        {"rack_id": "GB300-POC3", "index": 1, "mac": "AA:BB", "bmc_ip": "10.1.1.1"},
        kw=1.6,
        down=False,
        sensor_name="total_power_out",
        bmc_ip="10.1.1.1",
    )
    text = prom.render()
    assert 'sensor="TotalPowerOut",unit="watts",mac="aa:bb"' in text
    assert " 1600" in text
    gp._publish_shelf_sensor(
        {"rack_id": "GB300-POC3", "index": 1, "mac": "aa:bb", "bmc_ip": "10.1.1.1"},
        kw=0,
        down=True,
        sensor_name="total_power_out",
        bmc_ip="10.1.1.1",
    )
    assert "TotalPowerOut" not in prom.render()

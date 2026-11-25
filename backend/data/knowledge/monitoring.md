# Monitoring pipeline

Continuous Redfish polling of component BMCs in every active rack, plus BMC
event-log ingestion, into MongoDB time-series collections, with live websocket
push to the UI. Two services: `sensor_monitor/` (the poller) and the backend
(ingest + query + push).

## The poller (`sensor_monitor/`)

Configured by `env/sensor-monitor.env`: `BMC_TYPE` and `FASTAPI_IP` (the
backend host; port and full URLs can be overridden with `FASTAPI_PORT`,
`FASTAPI_URL`, `FASTAPI_POST_URL`), plus optional `MAX_CONCURRENT_BMCS`
(default 32). The poll interval is a constant, 30s
(`COLLECTION_INTERVAL` in the poller module).

`app/start.py` selects the poller by `BMC_TYPE`: `openbmc` →
`redfish_monitor_docker_openbmc_v1.py` (the one in use); anything else → the
legacy SMC poller (`redfish_monitor_docker_v1.py`).

The OpenBMC poller loop:

1. **Target list** — `GET {backend}/api/monitor-nodes-list`. The backend walks
   every non-`finalized` rack and returns, per component: BMC IP, Redfish
   credentials, `component_type` (`compute_node` / `nvl_switch` /
   `power_shelf` / `cdu`), `rack_type`, and the **Redfish paths to poll**,
   which come from the rack type profile (`redfish:` section of
   `rack_types/*.yaml`) so a new rack type needs no monitor changes. Compute
   trays are included only if they are alive (heartbeat within
   `ALIVE_THRESHOLD_SECONDS`); switches, power shelves and CDUs have no
   heartbeat and are included whenever they have a BMC IP and credentials.
   Power shelf paths are nested per vendor; the backend derives the vendor
   from the BMC MAC OUI (`24:*` = Liteon, else Delta). Duplicate IPs are
   dropped.
2. **Poll** — each target is logged into over Redfish (session auth, at most
   `MAX_CONCURRENT_BMCS` at a time) and its paths are fetched asynchronously.
   Compute trays report power/voltages/thermals/fans (incl. leak detectors)
   and their BMC event log; switches expose one sensor collection per NVSwitch
   ASIC whose members are read one by one; power shelves and CDUs report
   PSU/coolant-loop telemetry. A CDU whose session login fails is retried with
   HTTP basic auth. If the backend sent no paths for a component the poller
   falls back to its built-in defaults (`redfish_endpoints.json` for compute,
   module constants for the rest).
3. **Events** — only *new* BMC event-log entries are forwarded: the poller
   keeps the newest `Created` timestamp seen per BMC IP in
   `last_event_check.json` (inside the container; lost on rebuild) and sends
   entries newer than that.
4. **Upload** — batches are POSTed per component type:
   - `/api/ingest/sensordata/nodes`
   - `/api/ingest/sensordata/nvlswitches`
   - `/api/ingest/sensordata/powershelves`
   - `/api/ingest/sensordata/cdus`
   - `/api/ingest/eventsdata` (new BMC event-log entries)
5. Sleep 30s and repeat.

Writing each batch to local `sensor_logs/*.json` files is present in the code
but commented out. A legacy "overheat protection" pass (`OVERHEAT_PROTECT` in
the SMC-era `auto.env`) that would IPMI-power-off a node on high temperatures
is still called, but it keys on SMC sensor names (`CPU1 Temp`, `GPU0 Temp`,
...) that OpenBMC trays do not report, so it is inert on GB300.

## Backend ingest

The per-type endpoints (unauthenticated, like all ingest routes) normalize
their payloads into a common shape and forward to `POST /api/sensor-data`,
which:

- maps `bmc_ip` → `bmc_mac` (the stable identity) per component type and drops
  readings from IPs that match no known component,
- inserts into the **`sensors`** time-series collection (metaField `bmc_mac`,
  90-day TTL, created by `mongo/init_mongodb.py`),
- pushes the new points to any subscribed UI websockets.

Events (`/api/ingest/eventsdata`) are mapped to compute trays by BMC IP,
deduplicated by (`bmc_mac`, `timestamp`) and land in the **`events`**
time-series collection (same TTL). Unlike sensor readings, events from an IP
that matches no compute tray are not dropped: the lookup returns `None` and
the whole batch fails with a 500, so one stale or unknown BMC IP in a poll
cycle loses every tray's new events for that cycle (the poller has already
advanced its `last_event_check.json` marker). Critical events are queryable per fleet /
rack / node set via `GET /api/events/critical`,
`.../critical/{sn}/{name}`, `.../critical/{sn}/{name}/{bmc_macs}`; the
fleet-wide endpoint requires a login and is filtered to the user's racks.

## Querying & live charts

- `GET /api/sensors/sensor-names-list/{type}` — the sensor names available per
  component type (`compute`/`switch`/`powershelf`/`cdu`). This list is
  hardcoded in `routers/sensors.py`, not derived from the profile or the data;
  it is what the UI offers in its dropdowns, and a name is a dotted path into
  the stored document (e.g. `Temperatures.HGX_GPU_0_TEMP_0`).
- `GET /api/sensors/graphdata?sensor_name=...&bmc_mac=...[&bmc_mac=...]` —
  historical series per component, with optional `start_time`/`end_time` or
  `seconds_ago` and `max_points` downsampling (last reading per time bucket).
  The UI requests 100 points; the `GRAPH_DATA_MAX_POINTS` setting is required
  by config but not currently applied by the endpoint.
- `WS /ws/sensors/{rack_sn}/{rack_name}/{bmc_macs}/{sensor_name}` — live push:
  the connection manager (`core/ws_manager.py`) tracks which nodes/sensor each
  UI client is watching, and each ingested batch is reformatted and broadcast
  to matching subscribers. Only compute-tray MACs are accepted on this socket.

## Aliveness

Separately from sensors, the UDP heartbeats (see
[rack-onboarding.md](rack-onboarding.md)) maintain each compute tray's
`last_alive`; the backend considers a tray alive when `last_alive` is within
`ALIVE_THRESHOLD_SECONDS` (`GET /api/nodes/alive`, `.../unalive`,
`.../alive_status`). Aliveness gates which compute trays the poller is given
and which racks count as offline for the IP wipe; switches, power shelves and
CDUs have no aliveness signal.

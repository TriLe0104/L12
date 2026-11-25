# Argus / L12CM — Architecture

This document describes how the system is put together. For what it is, what
the name means, and how to run it, see [README.md](../README.md).

## System overview

The work falls into five pipelines, each documented in detail in its own file
in this directory:

1. **Rack onboarding** — an operator registers a rack by serial number; the
   system pulls build data (component serials, BMC MACs) from the factory SPM
   database, discovers component BMC/OS addresses from the head node's dnsmasq
   DHCP leases (plus arp-scan), then collects hardware/firmware inventory per
   component over Redfish, SSH, and `nvfwupd`, comparing against expected
   BOM/firmware manifests. Details: [rack-onboarding.md](rack-onboarding.md).
2. **Configuration** — IMEX/NVLink fabric setup across compute trays, fabric
   manager config on NVSwitch trays, BMC user/BIOS provisioning for diags,
   rack power operations. Details: [rack-configuration.md](rack-configuration.md).
3. **Testing** — runs catalogued tests (NCCL single/multi-node, DCGM diag,
   gpu-burn, stress-ng, lspci, nvidia-smi, NVL mapper, L10/L11 partner diags)
   on whole racks; logs are uploaded by the nodes and classified pass/fail by a
   dedicated classifier service; PDF/Excel reports are generated per test run.
   Details: [testing.md](testing.md).
4. **Firmware management** — phased, Ansible-driven firmware updates (BMC,
   switch, compute bundle, BIOS, ConnectX-8, BlueField-3) with per-rack locking
   and live progress streaming, plus on-demand firmware verification from the
   settings page. Details:
   [firmware-update.md](firmware-update.md).
5. **Monitoring** — continuous Redfish sensor polling (power, thermals, fans,
   leak detectors, CDU coolant loop) and BMC event-log ingestion into time
   series collections, with live websocket charts in the UI. Details:
   [monitoring.md](monitoring.md).
6. **BMC console** — HTML5 KVM / SOL / BMC web UI for a compute tray, proxied
   through an SSH hop to the head node so the browser never talks to BMC IPs.
   Details: [bmc-console.md](bmc-console.md).

## Services

Eight containers orchestrated by `docker-compose.yml` (bridge network
`l12cm_net`, subnet `10.199.253.0/24`; two services use host networking). All
state lives in MongoDB (`l12cm_db`).

| Service | Container | Port | Role |
|---|---|---|---|
| `backend/` | `l12cm-backend` | 8000 | Central FastAPI controller: REST + WS API, test orchestration, firmware engine, collection pipeline, report generation, auth |
| `mongo/` | `l12cm-mongo` | 27018→27017 | MongoDB with custom entrypoint (`init_mongodb.py`) creating indexes, time-series collections (`sensors`, `events`, 90-day TTL), and a default `admin` user |
| `frontend/` | `l12cm-frontend` | 3000 | React 19 SPA (CRA, Tailwind, ApexCharts/Recharts, served by `serve`): racks, node/switch/powershelf/CDU detail pages, test runner, live sensor charts, firmware jobs, power ops, reports |
| `udp/` | `l12cm-udp-server` | UDP 10000/10001, WS 8765 (host net) | Node discovery (broadcast), heartbeat collection and relay to the backend, and test-command dispatch relay to on-node agents |
| `test_classifier/` | `l12cm-test-classifier` | 6767 | FastAPI pass/fail classification of uploaded test logs (per-test parsers + thresholds, e.g. NCCL bus bandwidth minimums) |
| `sensor_monitor/` | `sensor-monitor` | 10000→8000 (published, but the poller serves no API) | Redfish poller: gets its target list from the backend, polls BMCs, bulk-uploads sensor readings and event-log entries |
| `spm_client/` | `spm-client` | 14000→8000 | Proxy in front of the factory SPM SQL Server (`ProductDetail` table). With `FAKE_SPM=true` it answers from pickle files under `PKLS_DIR` instead (written by its `.../save` endpoints) after a simulated delay; the committed `env/spm-client.env` ships with `FAKE_SPM=true` and the image contains no pickles, so out of the box every SPM lookup returns an empty result |
| `backend/head-node-agent/` | `head-node-agent` | 9001 (host net) | Privileged command runner on the head node (root, `/dev/ipmi0`, host SSH keys), guarded by a shared-secret header and a program allowlist |

The two host-network services (`udp-server`, `head-node-agent`) reach the
backend on the host's published port (`http://localhost:8000`), not by compose
service name; the backend reaches the head-node-agent via
`host.docker.internal:9001`.

On each compute node under test, `udp_client.py` runs as the systemd service
`l12cm-udp-client`: it discovers the UDP server via broadcast, heartbeats its
BMC/OS MAC+IP every ~30s, and executes test commands received over UDP,
uploading stdout as a log file to the backend (on port 8000 of the host it
discovered the UDP server on).

## Request/data flows

- **Heartbeat / aliveness**: node agent → UDP heartbeat → udp-server buffers
  and every 30s `POST /api/ingest/heartbeat` → backend stores the latest
  heartbeat per BMC MAC on the `systems` document (`last_alive`, OS MAC/IP). A
  node whose first heartbeat arrives, or that was offline longer than
  `ALIVE_THRESHOLD_SECONDS`, is collected in full (SPM → Redfish → SSH →
  nvfwupd) inside the heartbeat request, so that POST outlives the
  udp-server's 5s client timeout. See [rack-onboarding.md](rack-onboarding.md).
- **Test run**: `POST /api/tests/run-test` (racks with the OS IPs of the nodes
  to test) → per-rack run document in `tests` (the rack `status` is claimed
  atomically; the intended partial-unique-index backstop is currently not
  created, see [testing.md](testing.md)) → commands fan out per catalog entry `runner`: `per_node` via
  WS→udp-server→node agent; `multinode` (NCCL) launched once from the
  lowest-slot node; `l11` and `nvl_mapper` executed on the head node via
  head-node-agent. Nodes POST logs to `/api/upload_test_logs` → backend calls
  test-classifier (`POST /api/classify`) → result stored in `test_logs` → PDF
  (`cluster_report_generator.py`, WeasyPrint) and Excel
  (`hardware_inventory_excel_generator.py`) reports generated in a background
  thread once every requested rack has finished. The HTTP request stays open
  for the whole run. See [testing.md](testing.md).
- **Firmware update**: `POST /api/fw/jobs` with rack + phases → inventory built
  from Mongo + the rack type profile (`fw/inventory.py`; secrets go only to
  ansible-runner extravars, whose `env/` directory in the job's artifacts is
  deleted as soon as each run ends) → `fw/runner.py`
  drives `ansible-runner` over `ansible/fw_update.yml`, persisting every task
  result to
  `fw_jobs` and fanning out over SSE (`/api/fw/jobs/{id}/events`). The rack is
    locked (`claim_rack`) for the job's lifetime; orphaned jobs are reaped at
  backend startup. Firmware verification is separate from jobs: `POST
  /api/racks/{sn}/{name}/verify-firmware` (settings page) runs
  `ansible/fw_verify.yml` read-only via `fw/verify.py` and returns
  per-component results in the response. See
  [firmware-update.md](firmware-update.md).
- **Sensor monitoring**: sensor-monitor polls `GET /api/monitor-nodes-list`
  (which includes per-rack-type Redfish paths from the rack profile) → posts
  batches to the per-type `POST /api/ingest/sensordata/*` endpoints and events
  to `/api/ingest/eventsdata` (a batch containing an event from a BMC IP that
  matches no compute tray is rejected whole with a 500) → stored in
  time-series collections and pushed to
  subscribed UI websockets (`/ws/sensors/...`). See
  [monitoring.md](monitoring.md).
- **BMC console**: `POST /api/nodes/{bmc_mac}/kvm?view=kvm|sol|bmc` (JWT) opens
  a hop tunnel to that tray's BMC and returns `/api/kvm/{token}/`. The iframe on
  the node and rack pages loads KVM, SOL, or the BMC UI through that prefix
  (HTTP + WebSocket). Hop connect is `POST /api/console/hop`; a dropped hop
  reconnects with the last login. Sessions are in memory and expire after 4 h
  idle. See [bmc-console.md](bmc-console.md).
- **Collection**: rack/component "collect" endpoints schedule background steps
  (SPM → DHCP → Redfish → SSH → nvfwupd). For compute trays each step runs
  through `utils/systems/steps.py` and its failure is recorded on the component
  document under `collect_errors`; switch/power shelf/CDU steps only log
  failures. Firmware is compared against the expected manifests
  (`firmware_check`) and tray serial numbers against SPM (`bom_check`); those
  match flags feed the "bad nodes" views. See
  [rack-onboarding.md](rack-onboarding.md).

## Rack type profiles — the central abstraction

`backend/app/rack_types/*.yaml` (loaded/validated at startup by
`core/rack_types.py`; the filename must equal the profile `id`) declare, per
rack type: topology (component counts and location types), which test catalog
applies (`backend/app/test_catalogs/`), L11 diag support and spec paths,
firmware packages with Redfish targets / mst devices, expected
firmware/hardware manifests (`rack_types/expected/`; the hardware manifest is
not currently used by any comparison), and the Redfish
sensor/event paths to poll. Aliases (e.g. `gb` → `gb300`) keep old DB documents
working; `scripts/migrate_rack_types.py` rewrites them for real. **Adding a
rack type is a YAML-only change** — no Python or frontend edits.

Shipped profiles: `gb300` (NVL72: 18 compute, 9 switch, 8 power shelves, 1
CDU), `nvl4` (21 compute, 8 power shelves, 1 CDU, no switches — so no `switch`
firmware phase and no IMEX; its test catalog nevertheless still lists the NVL
Mapper and the L11 switch/cable diags, which need switches), `gbn` (a single
bench tray; the only type whose catalog carries the L10 partner diag).

The frontend renders topology and available tests/firmware components from
`GET /api/rack-types` and `GET /api/rack-types/{id}` (`routers/rack_types.py`)
rather than from a copy of its own.

## Identity and addressing model

- Components are identified by **BMC MAC**, normalized by `utils.mac2mac` to
  lowercase colon-separated form (`aa:bb:cc:dd:ee:ff`); racks by
  `serial_number` + `name`.
- BMC/OS **IPs are ephemeral**, discovered from `dnsmasq.leases` (expiry-aware)
  and arp-scan, refreshed by heartbeats; IPs of finalized/offline racks are
  wiped.
- Per-node `test_status` (`idle`/`running`/`completed`/`failed`/`timeout`)
  gates test dispatch; rack-level `status` (`idle`/`running`/`completed`/
  `failed`/`finalized`; `failed` is set when a firmware job is reaped after a
  restart) is the rack lock shared by tests, power ops, and firmware jobs.
  Anything other than `running` counts as unlocked.
  `finalized` racks are hidden from `GET /api/racks`, excluded from monitoring,
  and have their component IPs wiped once offline.

## Authentication and authorization

- `POST /api/login` checks the username/password against the `users`
  collection (plaintext comparison) and returns a JWT signed with
  `SECRET_KEY`/`ALGORITHM`, valid for `ACCESS_TOKEN_EXPIRE_HOURS`. The UI
  stores it in `localStorage` and sends `Authorization: Bearer`.
- Routes that declare the `require_usr` dependency (`core/dependencies.py`)
  need a valid token. Users have a `role` (`admin` or anything else) and a list
  of racks (`{sn, name}` entries) they may see. For non-admins this works in
  the node list (`GET /api/nodes...`), fleet critical-events and the rack
  status PATCH (403 on racks not in the list), but is **currently broken
  elsewhere**: `GET /api/racks` and `GET /api/racks/all` compare the serial
  number against the entry objects and so always return an empty list, and
  `GET /api/logs/all` / `GET /api/reports/all` treat the entries as serial
  strings and return nothing. Creating a rack as a non-admin fails with a 500
  *after* the rack document is inserted (the `{sn, name}` entry can't be
  encoded into the user document), so the rack exists but gets no system
  documents, no credentials and no initial collect. In practice only `admin`
  accounts are usable today.
- `mongo/init_mongodb.py` seeds a default `admin` user (change its password);
  `POST /api/users` creates more, guarded only by a hardcoded key in
  `routers/dump.py`.
- **Many endpoints are unauthenticated** by design of the current code: all
  service-to-service ingest (`/api/ingest/*`, `/api/sensor-data`,
  `/api/upload_test_logs`, `/api/monitor-nodes-list`), the collect endpoints,
  `POST /api/tests/run-test`, `POST /api/tests/cancel/*`,
  `POST /api/power/operation/*`, rename/delete/swap, `GET .../csv_export`
  (which includes plaintext BMC/OS passwords), most per-rack and per-node
  GETs, and the sensor websocket. `GET /api/logs?path=...` returns **any file
  the backend process can read** (no auth, no restriction to the logs
  directory). The backend is meant to sit on a trusted lab network. The
  head-node-agent is separately protected by `HEADNODE_AGENT_TOKEN` and its
  program allowlist.

## MongoDB collections

| Collection | Contents |
|---|---|
| `racks` | One document per rack: identity, `type`, `status`, component lists (location + BMC MAC), rack-level `spm_data` and `bom_check` |
| `systems` | One document per component keyed by `bmc_mac` (`type`: compute/switch/powershelf/cdu): credentials, addresses, `last_alive`, `test_status`, raw collector outputs (`spm_data`, `dhcp_data`, `redfish_data`, `ssh_data`, `nvfwupd_data`), derived `hardware_data`/`firmware_data`, `collect_errors` |
| `users` | Login accounts with `role` and rack access list |
| `spm` | Local copy of factory SPM `ProductDetail` rows (unique on `SerialNumber`+`SubSeq`) |
| `tests` | Test runs: `test_run_number`, `test_steps`, `status`, log `path`; `unique_rack_run_number` unique index. The `unique_running_rack` partial index is declared in `init_mongodb.py` but never created (see [testing.md](testing.md)) |
| `test_logs` | One document per uploaded log: pass/fail and full classifier output |
| `reports` | Generated PDF/Excel report records with file paths |
| `fw_jobs` | Firmware jobs with per-phase status and every Ansible task result |
| `sensors`, `events` | Time-series (metaField `bmc_mac`, 90-day TTL) |

## Repository layout

```
docs/               This file plus one detailed document per pipeline
                    (onboarding, configuration, testing, firmware, monitoring,
                    BMC console)
backend/            FastAPI backend (app/: routers, models, db, core, fw/,
                    ansible/, playbooks/, scripts/ collectors and helpers,
                    rack_types/, test_catalogs/, l10_subtests.yaml, report
                    generators); tools/nvfwupd is copied into the image
backend/head-node-agent/  Privileged on-host command runner service
frontend/           React SPA (public/config.js sets the backend URL at runtime)
udp/                UDP discovery/heartbeat/command server; ../udp_client.py is
                    the on-node agent (deployed outside this repo's containers)
test_classifier/    Log pass/fail classification service
sensor_monitor/     Redfish sensor/event poller
spm_client/         Factory SPM database proxy/cache
mongo/              MongoDB image + init script (indexes, time series, admin)
env/                Committed per-service env files; *.local.env overrides are
                    gitignored
deploy/             systemd unit (argus.service) that boots the compose stack,
                    plus install-systemd.sh to install it
tests/              Pure-logic pytest suite (no Mongo/rack needed); conftest
                    loads env/backend.env and points container paths at the repo
pxe-sanity-check.sh (+ .service)  Head-node preflight: dnsmasq, ip_forward, WAN
```

Host paths bind-mounted into the backend: `/data/nfs/test-logs` →
`/app/test-logs` (run logs, reports, firmware artifacts),
`/var/lib/misc/dnsmasq.leases` → `/app/dnsmasq.leases`, and
`/data/nfs/l12cm-dependencies` (firmware packages, L11/nvlmapper bundles, rack
work folders) at the same path.

## Configuration

Backend config is env-driven (`core/config.py` ← `env/backend.env`); every
required key must exist or the app refuses to start. Rack profiles and test
catalogs are likewise validated at import time — a malformed YAML is a startup
failure by design. `env/backend.env` groups the keys that legitimately differ
per head node under "SITE-SPECIFIC" (`WS_UDPSERVER_URL`, `DHCP_INTERFACE_NAME`,
`DNSMASQ_LEASES_PATH`, arp-scan settings); `SOURCE_IP` in `env/udp-server.env`
must match the same DHCP interface, and `HEADNODE_AGENT_TOKEN` must match
between `env/backend.env` and `env/head-node-agent.env`. If `SOURCE_IP` is not
an address on the host, `l12cm-udp-server` crash-loops at startup with
`OSError: [Errno 99] Cannot assign requested address` (it binds that address
on host networking).

# Testing pipeline

How a test run goes from a UI click to a classified pass/fail and a report.
Orchestrated by the backend (`routers/dump.py`, `routers/test_runner.py`), with
execution on the nodes (via the UDP agent) or on the head node (via the
head-node-agent), and pass/fail decided by the test-classifier service.

## Test catalogs

Tests are declared per rack type in `backend/app/test_catalogs/*.yaml`
(`gb.yaml` for `gb300`, `nvl4.yaml`, `gbn.yaml`); the rack type profile names
which catalog applies. An entry defines:

- `name`, `description` — shown in the UI
- `command` — run verbatim on the target
- `timeout_seconds`, `log_file_base` (the uploaded file is
  `<log_file_base>_<run_number>.log`), `test_classifier` (the classifier
  service's test type, e.g. `nccl-singlenode`, `dcgm`, `l11-diag`)
- `runner` — how the test is driven: `per_node` (default), `multinode`,
  `l11`, or `nvl_mapper` (below); `l11` entries also carry `type`
  (`compute`/`switch`/`cable`)
- `tags` — free-form; `l10-subtest` marks generated entries (below)

L10 partner diag (`L10 Diagnostic`, `L10 Diagnostic Max Q`) is only in the
`gbn` catalog, since it is a per-tray diag. At load time
`utils/l10_diag.py: expand_test_catalog` reads `l10_subtests.yaml` and adds
one generated catalog entry per allowed subtest (`L10 Diagnostic / <name>`,
tagged `l10-subtest`) plus an `l10_subtests` list on the parent entry; a run of
the parent can select a subset, in which case `--test=<virtual_ids>` is
appended to the `partnerdiag` command.

`GET /api/tests/tests-list` returns the merged catalog, or one rack's catalog
when `rack_serial_number` and `rack_name` are given. Because behavior keys off
`runner`, not the test id, the same runner can back differently named tests
per rack type. Note that `network_ping` is classified with the `nvl-mapper`
type, which always passes.

**Known mismatch:** every catalog sets `test_classifier: "gpu-burn"` for
`GPU-BURN`, but the classifier registers that parser as `"gpu burn"` (with a
space; see `GET :6767/api/test-types`). The classifier therefore answers
"Unknown test type" and every GPU Burn log is stored as failed, regardless
of content.

## Starting a run

`POST /api/tests/run-test` with

```json
{
  "tests": ["NVIDIA-SMI", "DCGM"],
  "racks": [{"rack_id": "<serial>", "rack_name": "<name>", "nodes": [{"ip": "<os ip>"}, ...]}],
  "l10_subtests": {"L10 Diagnostic": ["inforom", "pcie"]}
}
```

The caller chooses which nodes take part by OS IP (the UI sends the selected
nodes that currently have one); `nodes` is not looked up from the rack.

1. Every requested test id is validated against every requested rack's catalog
   (unknown test or unsupported L10 subtest → 400).
2. Per rack, `run_tests_on_rack` claims the rack by flipping the rack
   document's `status` to `running` (atomic `find_one_and_update`, matched on
   serial number only), then creates a run document in the `tests`
   collection: next `test_run_number`, a log directory
   `TEST_LOGS_DIR/<sn>/<run_number>/`, per-test `test_steps`, and status
   `running`. A busy rack reports `locked`; the request is a 409 only if
   *all* requested racks are busy.

   The Mongo partial unique index `unique_running_rack` (one `running` run
   per serial number) is meant to be the backstop if the status claim races,
   but **it is not actually created**: `ensure_index` in
   `mongo/init_mongodb.py` skips any index whose key pattern already exists,
   and the plain `serial_number` index on `tests` is created just before it
   (the Mongo log shows "Index already exists on tests: [('serial_number',
   1)]" twice). Only the status claim prevents concurrent runs today.
3. Racks run in parallel; within a rack, tests run sequentially. L11 diags are
   moved to the end — they take the whole rack for hours.
4. **The request does not return until every rack's run has finished** (which
   for L11 can be hours); the response carries per-rack, per-test results.
   Progress is visible meanwhile through `GET /api/tests/active-runs` and the
   node `test_status` fields.

## Runners

### `per_node` (default)

Fanned out to all of the rack's nodes in parallel:

1. `try_start_node_test` flips the node's `test_status` to `running` only from
   an allowed pre-test state (`idle`/`completed`/`failed`/`timeout`); otherwise
   the node is skipped.
2. The command is sent over a websocket to the udp-server
   (`WS_UDPSERVER_URL`), which relays it as a UDP datagram to the node agent.
3. `wait_for_node_completion` polls the node's `test_status`. On timeout the
   node is marked `timeout` and its `l12cm-udp-client` service is restarted
   over SSH to unstick it.

### `multinode`

NCCL multi-node: the lowest-slot node is found (`find_lowest_slot`) and the
host list of the nodes in the request (not the whole rack) is appended to its
command; the leader runs the test once on behalf of them. All other nodes are marked `running` for the
duration (with rollback if any can't be claimed).

### `l11`

Whole-rack partner diagnostics (compute / switch / cable cartridge), executed
on the head node through the head-node-agent:

1. Preconditions from the rack profile: L11 supported, full rack present
   (`required_node_count`), and a rendered spec for the diag `type`.
2. Untar the L11 bundle into the rack folder, write hostfiles (compute OS/BMC,
   switch OS, with passwords).
3. For the `compute` and `cable` diags, provision uniform BMC users and apply
   then check BIOS settings (see [rack-configuration.md](rack-configuration.md));
   the `switch` diag skips this.
4. Generate the run spec JSON (`L11_GEN_SPEC_JSON_PY`). GDM and IMEX ports come
   from two small port pools (`AtomicQueue`, 5 ports each starting at
   8800/5000) so concurrent L11 runs don't collide; a run that finds a pool
   empty aborts. Ports go back to the pool once the diag command returns,
   whatever its exit code; only an exception between taking and returning
   them (e.g. a head-node-agent timeout) leaks the pair until the backend
   restarts.
5. Copy the diag tarball to the nodes (`dgx_aarch64.tgz`, compute/cable) and/or
   switches (`dgx_amd64.tgz`, switch/cable) over `sshpass`+`scp`.
6. Run `partnerdiag` with the rendered spec (up to `timeout_seconds`, 4h in
   the shipped catalogs), upload `dgx/latest_log/run.log` against the rack's
   first node, copy the newest file under the diag's `logs/` into
   `<rack folder>/logs`, delete the unpacked diag folder.

### `nvl_mapper`

NVLink cable mapping verification, run on the head node (all nodes are marked
`running` for the duration): write the switch hostfile, generate an nvlmapper
config from the rack's switches (`generate_nvlmapper_config.py` in the
`nvlmapper` folder under `/data/nfs/l12cm-dependencies`, a path hardcoded in
`test_runner.py`), run the `nvlmapper` binary, and — only if it exits 0 —
upload either the stdout log (no `FAIL` in the output) or the generated
port-map Excel file (`FAIL` present — the upload endpoint treats `.xlsx`
files as failures without consulting the classifier). A non-zero exit or
timeout uploads nothing, so no `test_logs` record is written for that run.

## The on-node agent

`udp_client.py` (systemd service `l12cm-udp-client` on each compute node):

- Listens on UDP 10001 for the udp-server's broadcast to discover it (gives up
  after 2 min and lets systemd restart it).
- Heartbeats its BMC/OS MAC+IP (read via `ipmitool` / `ip`) every ~30s to
  UDP 10000 on the server (interval comes from the server's broadcast).
- On a command datagram (UDP 10000): runs it via shell, captures
  stdout/stderr, and POSTs stdout as a file to `http://<udp-server
  host>:8000/api/upload_test_logs` with `run_id` + `bmc_mac`. This assumes the
  backend is published on port 8000 of the same host as the udp-server, which
  is how the compose stack runs.

## Log upload & classification

`POST /api/upload_test_logs` (multipart: `file` + JSON `metadata` with
`run_id` and `bmc_mac`; unauthenticated):

1. Saves the file under `<run_path>/<BMC MAC without separators>/`.
2. Resolves which test produced it — from the run's currently-running step,
   else its last completed step, else by matching `log_file_base` — and its
   display name (including the L10 subtest selection).
3. Calls the test-classifier service (`POST {CLASSIFIER_URI}/api/classify`,
   6s timeout) with the catalog entry's `test_classifier` type and the log
   text. The classifier has per-test parsers and thresholds
   (`test_classifier/config/thresholds.py`: NCCL bus-bandwidth minimums for
   single-node and full-rack, lspci device counts, expected GPU count, DCGM
   "Pass" detection); `nvl-mapper` always passes (it is special-cased in the
   route, so it doesn't appear in `/api/test-types`); an unknown type is a
   fail.
   `.xlsx` uploads auto-fail without calling the service. If the classifier
   times out or errors, the log is stored with `test_passed: null`.
4. Stores a `test_logs` document (pass/fail + full classifier output) and marks
   the node `completed`, which is what the runner's completion poll is waiting
   for.

## Querying results

- `GET /api/logs/all[?serial_number=&name=]` — all log records the caller may
  see, newest first, annotated with slot; `GET /api/logs/racks/{sn}`,
  `GET /api/logs/nodes/{bmc_mac}` — per rack / per node.
- `GET /api/logs?path=...` — serve a stored log file. There is no auth and no
  check that `path` is under `TEST_LOGS_DIR`: it returns any file the backend
  can read.
- `GET /api/racks/{sn}/{name}/test_results` — `{test name: passed}` for one
  of the rack's runs. The intent (and the route summary) is the most recent
  run, but the code sorts newest-first and then pops the last element, so it
  actually returns the **oldest** run.
- `GET /api/tests/active-runs` — run documents currently `running`.

## Reports

Once every rack in the request has finished, the `run-test` handler submits a
single worker thread that, for each rack whose run `completed`, generates:

- a **PDF cluster report** (`cluster_report_generator.py`, WeasyPrint; reads
  only Mongo — racks, systems, sensors, test logs — never the hardware), and
- an **Excel hardware inventory** (`hardware_inventory_excel_generator.py`).

Both connect to Mongo directly with the compose hostname
(`mongodb://mongodb:27017`, the PDF generator's default and passed literally
to the Excel generator in `dump.py`, rather than read from `MONGO_URI`),
write under `TEST_LOGS_DIR/<sn>/reports/`, and record each file
in the `reports` collection. Reports are listed via `GET /api/reports/all` and
the latest PDF via `GET /api/racks/{sn}/{name}/latest_report`.

## Cancellation & cleanup

- `POST /api/tests/cancel/{serial_number}` — restarts `l12cm-udp-client` on
  every node of the rack over SSH via the head-node-agent (killing whatever
  the node agent is running), marks nodes `idle`, and cancels the run
  document. It does not stop head-node work (L11, NVL mapper). If the
  head-node-agent call itself raises (e.g. the agent is unreachable), the
  endpoint returns a 500 before marking anything, and the run stays
  `running`.
- Every run ends with `complete_test_run` in a `finally`, which marks the run
  and the rack `completed` (unlocked) and resets the nodes that were in the
  request to `idle`, so a failed run never wedges the rack.

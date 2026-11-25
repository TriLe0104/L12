# Firmware update (and downgrade)

Job-based, Ansible-driven firmware management. A **job** targets one rack and a
list of *phases*, runs as one or more ansible-runner invocations, and reports
through its Mongo document (`fw_jobs`) and a live SSE stream. Code:
`backend/app/routers/fw_update.py`, `backend/app/fw/`, `backend/app/ansible/`.

There is no separate downgrade path — downgrades are the same machinery with
older packages/expected versions (see "Downgrades" below).

## Phases

Fixed execution order (`fw/inventory.py: PHASE_ORDER`):

| Phase | Target group | Needs | What it does |
|---|---|---|---|
| `bmc` | `compute_bmc` | `bmc_ip` | Flash BMC over Redfish |
| `switch` | `switch_os` | `os_ip` | NVOS + platform firmware on NVSwitch trays |
| `compute` | `compute_bmc` | `bmc_ip` | Flash compute tray bundle over Redfish |
| `bios` | `compute_bmc` | `bmc_ip` | Flash both CPU BIOSes over Redfish |
| `nic_mode` | `compute_os` | `os_ip` | `mlxconfig`: BlueField out of DPU mode |
| `nic` | `compute_os` | `os_ip` | `flint` burn for ConnectX-8, `bfb-install` for BlueField-3 |

Because each phase declares the address it needs, BMC-side phases can run while
node OSes are still installing. A rack type only offers the phases that make
sense for it (e.g. no `switch` phase on `nvl4`). Verifying the result is not a
phase — see "Verification (settings page)" below.

## Creating a job

`POST /api/fw/jobs` with rack SN/name, `phases` (any order — re-sorted into
`PHASE_ORDER` and deduped), optional `bmc_ips`/`os_ips`/`switch_os_ips` to
narrow the job to specific components (e.g. retry two failed trays), and
optional per-component package `overrides`. A job stays within one component
group (`PHASE_COMPONENT_GROUP` in `fw/inventory.py`): the `switch` phase acts
on switches, every other phase acts on compute nodes, and mixing phases of
both groups in one job is rejected (422) — run them as separate jobs. Within a
group, narrowing must match: the `switch` phase takes `switch_os_ips` only,
the other phases take `bmc_ips`/`os_ips` only. The firmware page enforces the
same rule with per-group checkbox panels and explicit selection (nothing
ticked, nothing runs).

1. The rack, its merged component data, and its rack type profile are loaded;
   unsupported phases → 400.
2. `build_inventory()` builds an Ansible inventory (`compute_bmc`,
   `compute_os`, `switch_os` groups) from Mongo + the profile. Components
   missing a requested phase's address are collected into `missing` → 409 with
   a per-phase explanation of which slot lacks which address.
3. **Secrets**: passwords never enter the inventory. They go to ansible-runner
   as a `fw_credentials` extravar keyed by host; `ansible_password` is a
   per-host template lookup. The runner deletes the `env/` extravars directory
   from the job's artifacts as soon as each run ends.
4. The rack is locked (`db.claim_rack`; 409 if busy), the job document is
   written, and the runner starts it.

`GET /api/fw/racks/{sn}/{name}/phases` reports per-phase readiness (which hosts
each phase would touch, and what blocks it) so the UI can gate phases on the
selected components.
`GET /api/fw/jobs[?rack_serial_number=&rack_name=&active=true]` lists jobs
newest first and `GET /api/fw/jobs/{id}` returns one. All `/api/fw` routes
require a login token; the job records who created it.

## Execution (`fw/runner.py`)

- `plan_runs()` orders the requested phases and runs them as a single
  ansible-runner invocation of `ansible/fw_update.yml`, selected by tags (play
  order in the playbook is the required phase order).
- At most `FW_MAX_CONCURRENT_JOBS` (default 4) jobs run concurrently. Ansible
  runs in a worker thread; events flow through a queue to a single async
  consumer that persists each task result (`FWJobTask`) to the job document and
  fans out to SSE subscribers. Play names map to phases (`PLAY_PHASES`), which
  is how phase status is tracked (tags aren't in the event stream).
- `GET /api/fw/jobs/{id}/events` is the SSE stream: it opens with a snapshot of
  the job (so late/reconnected clients see the whole run), then live task
  events, with keep-alive comments every 15s.
- `POST /api/fw/jobs/{id}/cancel` sets a threading event that ansible-runner
  polls between tasks — a cancel takes effect at the next task boundary
  (Ansible can't abort a task mid-flash). Cancelling a job that no runner in
  this process owns (e.g. one left by a previous process) marks it `cancelled`
  and frees its rack immediately.
- For a job the runner owns, the rack lock is released in the runner's
  `finally`: the rack `status` becomes `completed` after a successful job and
  `idle` otherwise. The lock is also released (`idle`) if writing or
  submitting the job fails in `POST /api/fw/jobs`, and when cancelling a job
  no runner owns (above). At backend startup `reap_orphans()` fails any jobs
  left mid-run by a restart and frees their racks (`status` → `failed`).
- Job states: `queued` → `running` → `completed` | `failed` | `cancelled`
  (with `cancelling` in between when a cancel is pending); each phase inside
  the job is `pending`/`running`/`completed`/`failed`. A run that Ansible
  exits non-zero on marks its phases and the job `failed` and skips the
  remaining runs.
- Each job gets an artifact dir (`FW_ARTIFACTS_DIR/<job_id>`) with
  ansible-runner's full output; the job document stores a trimmed message per
  task. `DELETE /api/fw/jobs/{id}` removes a finished job and its artifacts.

## What each phase does on the hardware

- **bmc / compute / bios** (`redfish_fw` role, `connection: local` — the
  backend talks Redfish directly): log in to the BMC, then raw multipart POST
  to `/redfish/v1/UpdateService/update-multipart` via
  `roles/redfish_fw/files/redfish_multipart_upload.py` (Ansible's `uri`
  base64-encodes the file and OpenBMC rejects it with HTTP 500). Targets come
  from the profile — BMC → `FW_BMC_0`, compute bundle → chassis
  `HGX_Chassis_0`, BIOS → `HGX_FW_CPU_0` then `HGX_FW_CPU_1` (targets of one
  component share a BMC, so they're sequential). A busy BMC's
  `UpdateInProgress` is retried (20 × 30s); task-reporting components are
  polled via the Redfish task (up to 60 min); components marked
  `reboots_bmc: true` (the BMC drops off the network to flash) are handled by
  waiting for port 443 to drop and return, plus a settle pause. Uploads are
  throttled (8 concurrent) so a rack's worth of multi-hundred-MB packages
  doesn't starve itself.
- **switch** (`switch_fw` role, SSH to NVOS): read running firmware; for NVOS,
  point `boot-next` at an already-present image partition or install the image,
  then reboot; then platform firmware in order (BMC, FPGA, EROT, CPLD, BIOS),
  **skipping any component already at the expected version**, rebooting again
  if anything changed. NVOS isn't a POSIX shell, so the inventory disables
  ControlMaster/pipelining for switch hosts.
- **nic_mode** (`nic_mode` role): `mlxconfig -d <mst> s
  INTERNAL_CPU_OFFLOAD_ENGINE=1` so the BlueField presents as a plain NIC
  before flashing.
- **nic** (`nic_fw` role): `mst start`; copy packages up; `flint -d <mst_dev>
  -i <pkg> -y burn` for each ConnectX-8 device ("already updated on flash,
  pending reset" counts as success); `bfb-install --bfb <bundle> --rshim
  rshim0` for the BlueField; clean up staging dir.
## Verification (settings page)

Firmware verification is not a job phase. The settings page runs it on demand
per rack (`POST /api/racks/{sn}/{name}/verify-firmware`, login required, 409
while the rack is `running`), which executes `ansible/fw_verify.yml` — the
`fw_verify` role — read-only and without taking the rack lock. The request
stays open for the whole run (like `POST /api/tests/run-test`) and returns
per-component `match`/`mismatch`/`failed`/`unreachable` results, plus a
`skipped` list for components missing the address their check needs (compute
trays need a BMC IP, switches an OS IP). The playbook runs as two
`--limit`-ed invocations (compute, then switch) because Ansible abandons a
playbook once every host of a play has failed — a rack whose compute trays are
all down must still get its switches verified. `fw/verify.py` folds the
ansible-runner events into that response; artifacts land in
`FW_ARTIFACTS_DIR/verify_*` with the `env/` extravars directory deleted as soon
as the run ends.

The role reads the actual inventory (`nvfwupd show_version` for compute, `nv
show platform firmware` for switch) and reports, per host, every expected
id+version pair from the manifest that does not appear on one line of the
output. By default (`fw_verify_strict: false`, not overridden by the playbook)
mismatches are only reported; setting `fw_verify_strict` makes a mismatch fail
the play. The authoritative comparison remains the collectors'
`firmware_check` on the component documents.

## Packages and expected versions

- Packages resolve to `<FW_BASE_DIR>/<FW_VERSION>/<subdir>/<filename>` (e.g.
  `/data/nfs/l12cm-dependencies/fwupdate/1.0.5/compute/...`). Filenames come
  from the rack type profile, falling back to the deployment-wide
  `FW_*_FILENAME` settings.
- Expected versions come from the profile's manifests
  (`rack_types/expected/*.json`); for switches, from the switch config JSON
  (`config-gb300_1.0.5.json`: `fw_files` maps NVOS/BMC/FPGA/EROT/CPLD/BIOS to
  binaries, `expected_fw` declares their versions).

## Downgrades

Three mechanisms make flashing *older* firmware work:

1. **Redfish `ForceUpdate: true`** is always sent
   (`redfish_force_update: true` default), so the BMC accepts older images over
   newer ones.
2. **Inequality, not version comparison** — the switch role's skip logic and
   the standalone verification compare running vs expected with `!=`; neither
   knows which side is newer. Pointing the expected manifests at older versions
   turns the same pipeline into a downgrade.
3. **Package selection** — per-job `overrides` (e.g. `{"compute":
   "/path/to/older.fwpkg"}`) downgrade one rack without changing the
   deployment-wide `FW_VERSION`; changing the profile/manifests downgrades the
   fleet definition.

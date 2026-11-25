# Rack onboarding & collection

How a rack goes from a serial number to a fully inventoried, addressable set of
components. All of this is orchestrated by the backend (`backend/app/`), with
state in MongoDB.

## Creating a rack

`POST /api/racks` with a `NewRackPayload`: `serial_number`, `name`, `type`
(a rack type profile id, e.g. `gb300`), and component lists (`nodes`,
`switches`, `powershelves`, `cdus`) with location indices and — when known —
BMC MACs and credentials.

Validation and normalization, in order:

1. **Duplicate serial number** — if a rack with the same SN already exists, the
   old rack's serial number *and* name are suffixed with a timestamp
   (`<sn>_<ts>`, `<name>_<ts>`) so only one active rack carries the serial;
   reports and operations never have to disambiguate. Creating a rack requires
   a login token.
2. **Profile validation** — the payload is checked against the rack type
   profile: groups the type does not have (e.g. `switches` on `nvl4`) are
   rejected with 422, as are lists longer than the topology allows. An
   unknown `type` is meant to be a 422 too, but the profile lookup error
   escapes validation and the client gets a 500.
3. **SPM population mode** — for multi-node rack types, if component BMC MACs
   were not supplied, the backend pulls the rack's build data from the factory
   SPM database (via the spm-client service) into the local `spm` collection
   and fills in node/switch/powershelf BMC MACs from it. Single-tray "racks"
   (`gbn`) skip this — they have no rack-level SPM data. With the committed
   `FAKE_SPM=true` and no pickle fixtures, SPM returns nothing, so supply the
   BMC MACs in the payload.
4. **Storage split** — the rack document (`racks` collection) holds identity
   and topology only; credentials are stripped from it and written to the
   per-component system documents instead.
5. **System documents** — for every new BMC MAC, a component document is
   created in the `systems` collection (keyed by normalized `bmc_mac`), and any
   supplied credentials (BMC/OS username+password, power shelf vendor) are
   applied to it.
6. **Initial collect** — a full collection pass (below) is scheduled in the
   background. For a non-admin creator the backend tries to add the rack to
   their access list *before* steps 5 and 6; that write currently fails
   (500), leaving the rack document without system documents or a collect.
   See "Authentication and authorization" in
   [ARCHITECTURE.md](ARCHITECTURE.md).

## Address discovery

IPs are ephemeral; BMC MACs are the stable identity. Addresses come from:

- **dnsmasq leases** — the head node's leases file is bind-mounted into the
  backend (`/var/lib/misc/dnsmasq.leases` → `/app/dnsmasq.leases`) and parsed
  expiry-aware (expired leases are never handed out; epoch 0 = infinite).
  `utils/dhcp.py` caches the MAC→IP mapping and refreshes it when stale.
- **arp-scan** — a slower sweep of the DHCP interface, used by full collects as
  a fallback.
- **Heartbeats** — the on-node UDP agent reports BMC/OS MAC+IP every ~30s to
  the udp-server, which batches them and every 30s POSTs them to
  `POST /api/ingest/heartbeat`. The backend keeps the latest heartbeat per BMC
  MAC (ignoring nodes it has no document for), refreshes `last_alive` and the
  OS-side addressing, and — when a node heartbeats for the first time or comes
  back after being offline longer than `ALIVE_THRESHOLD_SECONDS` — runs a full
  collect on it (all steps except DHCP). That collect runs inside the
  heartbeat request, not in the background: the heartbeat itself is stored
  first, but the response only returns once the collect finishes (minutes
  against unreachable hardware), so the udp-server's POST (5s timeout) logs a
  `[POST ERROR]` for that batch. See [testing.md](testing.md) for the agent
  itself.

`POST /api/racks/{sn}/{name}/discover-bmc` is the cheap, lock-free path: it
reads only the leases file (no ARP sweep, no hardware contact, no rack lock)
and promotes leased BMC IPs onto the component documents. It exists so
Redfish-side firmware phases can run seconds after racking, while OSes are
still installing. It requires a login token. Known limitation: it writes
dotted `dhcp_data.*` keys, which fails (500) on any component whose
`dhcp_data` is still `null` — i.e. one that has not yet completed a DHCP
collect step, such as a tray created moments ago.

When a rack is **finalized** and fully offline (judged by compute-tray
heartbeats only; switches, power shelves and CDUs are not checked), its
component IPs are wiped
(`POST /api/racks/all/wipe-ips`, also triggered in the background by
`GET /api/racks/all`), so stale addresses are never reused by the next rack.
Orphaned (rackless) offline nodes get the same treatment.

## Collection

Collect endpoints schedule background steps per component:

- `POST /api/racks/{sn}/{name}/collect` — everything
- `.../nodes/collect`, `.../switches/collect`, `.../powershelves/collect`,
  `.../cdus/collect` — per component group
- `.../rack_level/collect` — rack-level data: refresh the rack's SPM record,
  propagate part numbers from it onto the compute tray documents (and re-run
  their SPM step), and recompute the rack-level `bom_check`. (It also builds
  the CSV table in the background but discards it; only `GET .../csv_export`
  writes the file.)
- `.../rack_level/imex/collect` — just the IMEX fabric configuration (see
  [rack-configuration.md](rack-configuration.md))

All of these return `202` immediately; the work runs as FastAPI background
tasks, none of them takes the rack lock, and none requires a login token.

**Compute trays** are populated by an ordered sequence of independent steps —
SPM → DHCP → Redfish → SSH → `nvfwupd` — each run through `run_collect_step`
(`utils/systems/steps.py`), followed by the derived hardware/firmware
documents and their BOM/firmware checks. A step failure does not abort the
rest: expected operational failures (unreachable host, timeout, bad payload)
are logged as warnings, anything else is logged with a traceback as a defect,
and either way the failure is recorded on the tray's document under
`collect_errors.<step>` (and cleared when the step next succeeds), so an
operator can see on the component itself why a field is empty.

**Switch trays, power shelves and CDUs** use the older pattern: each step is
wrapped in a try/except that logs and continues, but nothing is written to the
document, so an empty field there has to be explained from the backend log.

What each step gathers, per component type:

- **Compute tray** — SPM build record (serial number, default BMC password);
  DHCP/ARP addresses; Redfish hardware inventory (system/chassis/motherboard
  PN+SN, BIOS/BMC/CPLD versions, memory, disks, NICs, PSUs, fans); SSH data
  (network interfaces, fabric manager / IMEX sanity, GPU/CPU/OS details, NVLink
  topology image); `nvfwupd` firmware inventory.
- **Switch tray** — configuration channel over the BMC (see
  [rack-configuration.md](rack-configuration.md)) yields the internal OS
  MAC/IP; then SSH collection of NICs, firmware versions, and cluster-apps
  sanity (the first switch is expected to run the NMX controller). The
  switches collect schedules the first switch (lowest location index) with
  `configure_nmx_controller=True` / `expect_nmxc=True` and the rest without.
- **Power shelf / CDU** — DHCP address and Redfish inventory only.

## Expected-manifest checks

Collected data is compared against SPM and against the rack type profile's
firmware manifests (`rack_types/expected/*_firmware.json`, with the
deployment-wide `expected_fw.json` as fallback):

- `hardware_data.bom_check` (per compute tray) — the tray's collected serial
  number vs the serial in its SPM record. Despite the name, no component-level
  hardware comparison is done: `rack_types/expected/gb300_hardware.json` and
  `EXPECTED_HARDWARE_DATA_PATH` are not read by any check.
- `firmware_data.firmware_check` (per compute tray and switch tray) — firmware
  versions vs the expected manifest
- rack-level `bom_check` (on the rack document) — the serial number found in
  each slot vs the serial SPM says should be there

The per-tray match flags, together with aliveness and the compute trays' SSH
sanity flags (fabric manager / IMEX controller), power the "bad nodes"
endpoints (`GET /api/nodes/hw_mismatching`, `.../fw_mismatching`,
`.../sanity_failing`, `.../three-way`) and the corresponding UI views.
`sanity_failing` counts a tray with no sanity data yet as failing. The
switches' cluster-apps sanity is collected but only exposed through
`GET /api/switches/sanity`, not the bad-nodes views.

## Rack lifecycle operations

- `GET /api/racks` lists racks visible to the caller **excluding**
  `finalized` ones; `GET /api/racks/all` includes them (and kicks off the IP
  wipe described above in the background). Both require a token; for
  non-admins both currently return an empty list (see "Authentication and
  authorization" in [ARCHITECTURE.md](ARCHITECTURE.md)).
  `GET /api/racks/{sn}/{name}` (unauthenticated) returns the rack merged with
  its component documents.
- `PATCH /api/racks/{sn}/{name}/status/{value}` — set status. The value is
  not validated; the code uses `idle`, `running`, `completed`, `failed` and
  `finalized`. `status` doubles as the rack lock for tests, power ops, and
  firmware jobs, so setting it by hand can unlock a rack. Non-admin users may
  only touch racks on their access list (403 otherwise).
- `PATCH .../rename?new_serial_number=...&new_name=...`,
  `DELETE .../{sn}/{name}` — what they say. Deleting a rack does not delete its
  component documents.
- `PATCH .../swap?mac_a=...&mac_b=...` — swap two components' BMC MACs within
  one group (e.g. two trays physically swapped), then re-run IMEX config
  (scheduled after a swap in any group, not only compute trays).
- `GET .../csv_export` — rack details CSV for internal record keeping, written
  under `TEST_LOGS_DIR/<sn>/csvs/` and returned in the response. It includes
  every component's BMC/OS usernames and **plaintext passwords**, and the
  endpoint is unauthenticated.

Rename, delete, swap and the rack/component GETs do not require a login
token; create, list, `discover-bmc` and the status PATCH do.

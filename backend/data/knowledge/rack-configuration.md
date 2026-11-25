# Rack configuration & power operations

Configuration steps that run on rack components after onboarding, plus
rack-level power control. All driven by the backend. Two execution paths are
used:

- **Ansible from inside the backend container** — the IMEX and power playbooks
  are run with `ansible-playbook` directly by the backend
  (`utils/systems/computes.py: run_ansible_playbook`, forks=18), authenticating
  to compute OSes with the deployment-wide key `COMPUTE_SSH_KEY_PATH` and to
  BMCs/switches with the passwords stored on their documents.
- **The head-node-agent** — for anything that has to run on the head node
  itself (arp-scan, the L11 provisioning scripts, partnerdiag, nvlmapper).

## IMEX / NVLink fabric (compute trays)

IMEX spans the NVLink fabric, so it only applies to rack types with switch
trays (`gb300`; skipped on `nvl4`/`gbn`).

`POST /api/racks/{sn}/{name}/rack_level/imex/collect` →
`configure_imex_compute_trays` → `run_imex_playbook_for_rack_nodes`
(`utils/systems/computes.py`):

1. Collect the OS IPs of all compute trays in the rack (trays without an OS IP
   yet are skipped, with a warning; no OS IPs at all is an error).
2. Write a `nodes_config.cfg` (one OS IP per line) and a temporary Ansible
   inventory (`[imex_nodes]`).
3. Run `playbooks/deploy_imex.yml` against all of them with
   `COMPUTE_SSH_KEY_PATH`.
4. Whether or not the playbook succeeded (a failure is logged, not raised),
   re-read the IMEX/fabric-manager sanity over SSH on every tray so the
   `sanity_failing` view reflects the new state.

IMEX is also re-run automatically after a component swap, since the fabric
membership changed, and as part of the full rack collect.

## Switch trays

`configure_switch_tray` (`utils/systems/switches.py`) runs during the switches
collect. The switch OS is not directly reachable at first, so configuration
goes **through the BMC** (`scripts/double_ssh.py`: SSH to the BMC, then from
there to the internal OS at its factory address). The BMC login is attempted
with the factory default credentials first (answering the forced
password-change prompt) and then with the provisioned ones, so the same code
path works on a fresh switch and on one that was configured before.

- Sets the BMC and OS passwords to the values stored on the switch document
  (with hardcoded defaults in `switches.py` when none were provided at rack
  creation). The BMC login user is always `root`; a `bmc_username` stored on
  the switch document is ignored here.
- Copies the fabric manager config onto the switch. The file follows the rack
  type (`testing.switch_fm_config` in the profile, default
  `fm_config_72_gb300.cfg`, read from `L12CM_FOLDER`), because the fabric
  layout depends on rack size.
- The first switch (lowest location index) is additionally configured as the
  **NMX controller** (`configure_nmx_controller=True`); the rest are configured
  without it.
- Records the discovered internal OS MAC/IP under `internal_ssh_data`, which is
  then promoted onto the document's `os_mac`/`os_ip` fields (the newer of the
  internal-SSH and DHCP sources wins).

## L11 pre-provisioning (BMC users & BIOS)

Before the L11 partner diag for the **compute** or **cable** trays can run (see
[testing.md](testing.md)), the rack is provisioned from the head node via the
head-node-agent; the switch diag skips this:

- `SETUP_BMC_USER_SH` / `CHECK_BMC_USER_SH` — create and verify a uniform BMC
  user (`L11_BMC_USER`) on every compute tray; the run aborts if the user
  count doesn't match the node count.
- `L11_SET_BIOS_SH` / `L11_CHECK_BIOS_SH` — apply and verify BIOS settings; a
  shortfall only warns (the diag may still pass).

## SSH known-hosts preloading

`POST /api/racks/{sn}/{name}/ssh-preload` writes a hostfile of every BMC/OS IP
in the rack and runs `/app/ssh-preload.sh` on it, so later SSH/Ansible steps
don't stall on host-key prompts. **That script is not part of this repository
or the backend image**; unless it is provided at that path the endpoint fails
with a 500. The Ansible and asyncssh code paths already disable strict host key
checking, so in practice this endpoint is optional.

## Power operations

`POST /api/power/operation/{serial_number}/{rack_name}` with an optional JSON
body `{operation, limit}`. `operation` is one of the `PowerOperation` values
(each maps to a set of playbook tags); `limit` is an optional list of hosts to
restrict the play to (Ansible `--limit`). No `operation` runs the whole
playbook.

| `operation` | Tags | Effect |
|---|---|---|
| `check_all` | `checkCompute,checkSwitch` | Wait for BMC SSH, wait for compute OSes and `nvidia-smi`, check cluster apps on the master switch |
| `reboot_compute` | `rebootCompute` | BMC SSH sanity check → `powerctrl.sh power_off` on every BMC, wait for drain → wait for BMCs, `powerctrl.sh power_on`, confirm ON → wait for compute OSes (up to 30 min) and `nvidia-smi` |
| `reboot_switch` | `rebootSwitch` | `nv action reboot system` on every switch, wait for SSH to return, check cluster apps on the master switch |
| `aux_cycle` | `rebootCompute,auxcycle` | As `reboot_compute`, plus `stbypowerctrl.sh aux_cycle` between power-off and power-on |

Flow:

1. Claims the rack atomically (`status` → `running` unless it already is). If
   the rack is busy a `RackLockedError` is raised; it is not translated to an
   HTTP status, so the client sees a 500.
2. Builds an Ansible inventory from current Mongo state via
   `playbooks/inventory_template.j2`: compute OS IPs, compute BMCs (with
   passwords), switch OS addresses, and `master_switch_ip` — the
   lowest-numbered reachable switch, where the fabric manager runs.
3. Runs `playbooks/fireup_rack.yaml` with the requested tags.
4. Releases the rack lock (`status` → `idle`) in a `finally`, so a failed cycle
   never leaves a rack stuck as `running` (the release matches on serial
   number only, while the claim matched serial number and name). A successful
   run returns `{"status": "completed"}`; a non-zero Ansible exit raises a
   500 with the playbook's stderr (the `"failed"` response in the code is
   unreachable).

The endpoint is unauthenticated.

The same playbook drives the `power` phase of firmware jobs (tags
`rebootCompute,auxcycle`, run through ansible-runner rather than a subprocess);
see [firmware-update.md](firmware-update.md).

# Argus team knowledge

Mona reads these documents before answering how Argus onboards a rack, flashes firmware, runs tests, polls sensors, or opens a BMC console.

The requested GitLab tree is `kteam/argus-team-docs` at `0289d4df8b297ec2399db4e680a5fc76d456c258` on `http://172.31.33.133:5000`. That project requires a sign-in from this machine. The pages here are the Argus team documents shipped with the service that is live at `http://10.40.141.3:8000` (admin login). They describe the same controller: rack onboarding, configuration, testing, firmware jobs, monitoring, and the BMC console.

## Which document

- Architecture: how the pipelines fit together.
- Rack onboarding: register a rack, pull SPM build data, discover BMC and OS addresses, collect hardware and firmware.
- Rack configuration: IMEX and NVLink fabric, fabric manager, BMC users, rack power.
- Testing: catalog tests, logs, the classifier, reports.
- Firmware update: job phases, what each phase flashes, how progress is reported, cancel and verify.
- Monitoring: Redfish sensors, leak and thermal polls, event logs.
- BMC console: KVM, SOL, and the BMC web UI through the SSH hop.

## Firmware phases

Fixed order: `bmc`, `switch`, `compute`, `bios`, `nic_mode`, `nic`.

`switch` flashes NVSwitch trays. Every other phase flashes compute trays. One job stays in one of those groups. Narrow a job with `bmc_ips`, `os_ips`, or `switch_os_ips` to retry a single tray. `POST /api/fw/jobs` starts a job. `GET /api/fw/jobs` lists them. `GET /api/fw/racks/{serial}/{name}/phases` says which phases can run and which hosts they would touch.

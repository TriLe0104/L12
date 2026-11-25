export type FwPhaseInfo = {
  name: string;
  requires?: string | null;
  component_group?: string | null;
  hosts: string[];
  blocked_by: string[];
  status?: string;
};

export type FwTask = {
  phase?: string | null;
  task: string;
  host?: string | null;
  status: string;
  message?: string | null;
  at?: string | null;
};

export type FwJobPhase = {
  name: string;
  hosts: string[];
  status: string;
};

export type FwJob = {
  job_id: string;
  rack_serial_number: string;
  rack_name: string;
  rack_type?: string | null;
  phases: FwJobPhase[];
  status: string;
  created_by?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
  tasks_total?: number;
  tasks?: FwTask[];
};

export type FwSlot = {
  id: string;
  label: string;
  in_use?: string | null;
  in_use_exists?: boolean | null;
  files: string[];
};

export type FwVersion = {
  version: string;
  active: boolean;
  slots: FwSlot[];
};

export type FwCatalog = {
  active_version?: string | null;
  components: { id: string; label: string }[];
  versions?: FwVersion[];
};

export type FwArgusRack = {
  serial_number: string;
  name: string;
  status?: string | null;
  type?: string | null;
};

export type FwOverview = {
  jobs: FwJob[];
  catalog: FwCatalog | null;
  racks: FwArgusRack[];
  error?: string | null;
};

export type FwComponent = {
  group: string;
  location_index?: string | null;
  bmc_mac?: string | null;
  bmc_ip?: string | null;
  os_ip?: string | null;
};

export type FwRackDetail = {
  rack_serial_number: string;
  rack_name: string;
  rack_type?: string | null;
  phases: FwPhaseInfo[];
  components: FwComponent[];
};

export type FloorNode = {
  id: string;
  label: string;
  kind: "compute" | "switch";
  index: number;
  bmcIp: string;
  osIp: string;
  bmcMac: string;
};

export const PHASE_ORDER = ["bmc", "switch", "compute", "bios", "nic_mode", "nic"] as const;

export const PHASE_LABEL: Record<string, string> = {
  bmc: "BMC",
  switch: "NVSwitch",
  compute: "Compute bundle",
  bios: "BIOS",
  nic_mode: "NIC mode",
  nic: "NIC flash",
};

export function nodesFromComponents(rows: FwComponent[]): FloorNode[] {
  return rows
    .map((row) => {
      const index = Number(row.location_index);
      const kind: FloorNode["kind"] = row.group === "switches" ? "switch" : "compute";
      const n = Number.isFinite(index) ? index : 0;
      return {
        id: `${kind}-${row.location_index || row.bmc_mac || row.bmc_ip || row.os_ip || n}`,
        label: `${kind === "switch" ? "SW" : "N"}${row.location_index ?? "?"}`,
        kind,
        index: n,
        bmcIp: row.bmc_ip || "",
        osIp: row.os_ip || "",
        bmcMac: row.bmc_mac || "",
      };
    })
    .sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));
}

export function matchArgusRack(
  rack: { serial?: string | null; name: string },
  racks: FwArgusRack[],
): FwArgusRack | null {
  const serial = (rack.serial || "").trim().toLowerCase();
  const name = rack.name.trim().toLowerCase();
  return (
    racks.find(
      (row) =>
        (serial && String(row.serial_number || "").toLowerCase() === serial) ||
        String(row.name || "").toLowerCase() === name,
    ) || null
  );
}

function ipsOf(node: FloorNode): Set<string> {
  return new Set([node.bmcIp, node.osIp].filter(Boolean));
}

export function firmwareLights(
  jobs: FwJob[],
  nodes: FloorNode[],
): { progress: Record<string, number>; lit: Record<string, string[]> } {
  const progress: Record<string, number> = {};
  const lit: Record<string, string[]> = {};
  const ranked = [...jobs].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  for (const node of nodes) {
    const ips = ipsOf(node);
    const job = ranked.find((row) =>
      (row.phases || []).some((phase) => (phase.hosts || []).some((host) => ips.has(host))),
    );
    if (!job) continue;
    const phases = job.phases.filter((phase) => (phase.hosts || []).some((host) => ips.has(host)));
    if (!phases.length) continue;
    let score = 0;
    const done: string[] = [];
    for (const phase of phases) {
      if (phase.status === "completed" || phase.status === "skipped") {
        score += 1;
        done.push(phase.name);
      } else if (phase.status === "running" || job.status === "running") {
        score += phase.status === "running" ? 0.5 : 0.15;
      } else if (phase.status === "failed") {
        score += 0.15;
      }
    }
    progress[node.id] = Math.max(0, Math.min(1, score / phases.length));
    lit[node.id] = done;
  }
  return { progress, lit };
}

export function phaseForNode(phase: FwPhaseInfo, node: FloorNode): "ready" | string {
  const ips = ipsOf(node);
  if ((phase.hosts || []).some((host) => ips.has(host))) return "ready";
  if (node.kind === "switch" && phase.component_group && phase.component_group !== "switches") return "compute trays";
  if (node.kind === "compute" && phase.component_group === "switches") return "switch trays";
  const blocked = (phase.blocked_by || []).filter((line) => [...ips].some((ip) => line.includes(ip)));
  if (blocked.length) return blocked[0];
  return "not on this tray";
}

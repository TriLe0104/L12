import {
  RACK_KW,
  catalogItem,
  cellName,
  daisyRacks,
  itemRole,
  type CatalogItem,
  type Hall,
  type PlacedRack,
  type PxeServer,
} from "@/lib/planner";

export type SimPower = "off" | "up" | "run";
export type SimJob = "idle" | "train" | "infer" | "burn";
export type SimFault = "none" | "hot" | "drop" | "dark";
export type RackPhase = "off" | "pxe" | "boot" | "up" | "hot" | "down";

/** First rack on a PXE chain starts booting, then each hop follows. */
export const SIM_CHAIN_START = 280;
export const SIM_CHAIN_STEP = 480;
export const SIM_BOOT_WINDOW = 420;
const LOCAL_START = 2200;
const LOCAL_STEP = 320;
const LEAF_AT = 1100;
const SPINE_AT = 1700;

const JOB_LOAD: Record<SimJob, number> = { idle: 0.18, train: 0.92, infer: 0.55, burn: 1 };

export type SimFrame = {
  power: SimPower;
  job: SimJob;
  fault: SimFault;
  /** Changes when the phase map changes, so the view can skip repeat work. */
  mark: string;
  phases: Record<string, RackPhase>;
  online: number;
  booting: number;
  hot: number;
  down: number;
  waiting: number;
  drawKw: number;
  /** Every placed rack at nameplate. The meter compares live draw with this. */
  nameplateKw: number;
  /** Live draw divided by nameplate. */
  util: number;
  /** Share of racks that have finished booting. */
  progress: number;
  /** Game score. Hot compute still draws power and delivers 70% of the job. */
  throughput: number;
  line: string;
};

function byPlace(hallOrder: Map<string, number>) {
  return (a: PlacedRack, b: PlacedRack) =>
    (hallOrder.get(a.hallId) ?? 0) - (hallOrder.get(b.hallId) ?? 0) ||
    a.row - b.row ||
    a.col - b.col ||
    a.id.localeCompare(b.id);
}

function jobLoad(job: SimJob) {
  return JOB_LOAD[job];
}

function drawOf(phase: RackPhase, job: SimJob) {
  if (phase === "boot") return RACK_KW * 0.22;
  if (phase === "up" || phase === "hot") return RACK_KW * jobLoad(job);
  return 0;
}

export function formatSimDraw(kw: number) {
  if (kw >= 1000) return `${(kw / 1000).toFixed(2)} MW`;
  return `${Math.round(kw)} kW`;
}

/**
 * Boot and load for the current layout.
 * Cooling health is an input from coolingNeed; this does not recompute that table.
 * A PXE chain walks one row in daisy order. Rows with no PXE wait, unless the
 * incident lets them boot from a local image later.
 */
export function simFrame(input: {
  halls: Hall[];
  racks: PlacedRack[];
  pxes: PxeServer[];
  items: CatalogItem[];
  power: SimPower;
  job: SimJob;
  fault: SimFault;
  elapsedMs: number;
  coolingMet: boolean;
}): SimFrame {
  const { halls, racks, pxes, items, power, job, fault, coolingMet } = input;
  const elapsed = power === "run" ? 1_000_000 : power === "off" ? 0 : Math.max(0, input.elapsedMs);
  const hallOrder = new Map(halls.map((hall, index) => [hall.id, index]));
  const delay = new Map<string, number>();
  const chained = new Set<string>();

  for (const hall of halls) {
    const onHall = pxes.filter((pxe) => pxe.hallId === hall.id);
    for (const pxe of onHall) {
      const chain = daisyRacks(racks, items, pxe);
      chain.forEach((rack, index) => {
        delay.set(rack.id, SIM_CHAIN_START + index * SIM_CHAIN_STEP);
        chained.add(rack.id);
      });
    }
    let local = 0;
    const floor = racks
      .filter((rack) => rack.hallId === hall.id && itemRole(catalogItem(rack.itemId, items)) === "floor" && !chained.has(rack.id))
      .sort(byPlace(hallOrder));
    for (const rack of floor) {
      delay.set(rack.id, fault === "dark" ? Number.POSITIVE_INFINITY : LOCAL_START + local * LOCAL_STEP);
      local += 1;
    }
    for (const rack of racks) {
      if (rack.hallId !== hall.id || delay.has(rack.id)) continue;
      const role = itemRole(catalogItem(rack.itemId, items));
      if (role === "leaf") delay.set(rack.id, LEAF_AT);
      else if (role === "spine") delay.set(rack.id, SPINE_AT);
    }
  }

  const compute = racks
    .filter((rack) => catalogItem(rack.itemId, items)?.kind === "compute")
    .sort(byPlace(hallOrder));
  const victim = fault === "drop" ? compute[0]?.id ?? "" : "";
  const phases: Record<string, RackPhase> = {};
  let online = 0;
  let booting = 0;
  let hot = 0;
  let down = 0;
  let waiting = 0;
  let drawKw = 0;
  let work = 0;
  let victimCell = "";

  for (const rack of racks) {
    let phase: RackPhase = "off";
    const kind = catalogItem(rack.itemId, items)?.kind;
    if (power !== "off") {
      const at = delay.get(rack.id) ?? LOCAL_START;
      if (!Number.isFinite(at)) phase = "pxe";
      else if (elapsed < at - SIM_BOOT_WINDOW) phase = "pxe";
      else if (elapsed < at) phase = "boot";
      else phase = "up";
      if (phase === "up" && kind === "compute" && (fault === "hot" || !coolingMet)) phase = "hot";
      if (rack.id === victim && (phase === "up" || phase === "hot")) {
        phase = "down";
        victimCell = cellName(rack.col, rack.row);
      }
    }
    phases[rack.id] = phase;
    drawKw += drawOf(phase, job);
    if (kind === "compute") {
      if (phase === "up") work += jobLoad(job);
      else if (phase === "hot") work += jobLoad(job) * 0.7;
    }
    if (phase === "up") online += 1;
    else if (phase === "boot") booting += 1;
    else if (phase === "hot") hot += 1;
    else if (phase === "down") down += 1;
    else if (phase === "pxe") waiting += 1;
  }

  let line = "Dark hall. Boot it and the PXE chain walks each row.";
  const settled = power !== "off" && booting === 0 && waiting === 0;
  if (power !== "off" && fault === "drop" && victimCell) line = `${victimCell} is down. The rest of the hall stays in service.`;
  else if (power !== "off" && fault === "dark" && waiting > 0) line = "Rows with no PXE stay on the amber wait.";
  else if (power !== "off" && (fault === "hot" || (!coolingMet && hot > 0))) line = "The liquid loop is short. Compute is running hot.";
  else if (power === "up" && !settled) line = "Booting. The PXE chain hands off rack by rack.";
  else if (power !== "off" && job === "burn") line = "Burn-in. Every rack is at nameplate.";
  else if (power !== "off" && job === "train") line = "Training across the floor.";
  else if (power !== "off" && job === "infer") line = "Serving inference across the floor.";
  else if (power === "run") line = "The hall is up and quiet.";
  else if (power === "up") line = "The hall is up.";

  const nameplateKw = racks.length * RACK_KW;
  const util = nameplateKw > 0 ? Math.min(1, drawKw / nameplateKw) : 0;
  const involved = online + booting + hot + down + waiting;
  const progress = power === "off" || involved === 0 ? 0 : (online + hot + down) / involved;
  const throughput = Math.round(work * 100);
  const mark = `${power}|${job}|${fault}|${coolingMet ? 1 : 0}|${online}|${booting}|${hot}|${down}|${waiting}`;
  return {
    power,
    job,
    fault,
    mark,
    phases,
    online,
    booting,
    hot,
    down,
    waiting,
    drawKw,
    nameplateKw,
    util,
    progress,
    throughput,
    line,
  };
}

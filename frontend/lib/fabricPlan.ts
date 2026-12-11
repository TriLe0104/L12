import {
  catalogItem,
  itemPorts,
  itemRole,
  planCatalog,
  type Hall,
  type PlannerState,
  type PlacedRack,
} from "@/lib/planner";

export const SWITCH_PORTS = 64;
/** Ports one rack uses on its own leaf. Both stay on that leaf, so the switch's port count is the cap. */
export const RACK_UPLINKS = 2;

export type FabricPlan = {
  endpoints: number;
  downlinks: number;
  racksPerLeaf: number;
  leaves: number;
  spines: number;
  linksPerSpine: number;
  leafDownUsed: number;
  spinePortsUsed: number;
  leafPorts: number;
  spinePorts: number;
  leafDown: number;
  leafUp: number;
  fits: boolean;
};

export type FabricStatus = {
  fabric: FabricPlan;
  haveLeaves: number;
  haveSpines: number;
  missingLeaves: number;
  missingSpines: number;
  alert: string | null;
};

/** Racks one leaf can feed when every port is a downlink. */
export function racksPerLeaf(leafPorts: number) {
  const ports = Math.max(1, Math.floor(leafPorts) || SWITCH_PORTS);
  return Math.max(1, Math.floor(ports / RACK_UPLINKS));
}

/**
 * Fewest leaves and spines that still join every rack into one fabric.
 * A single leaf needs no spine. A second leaf keeps one uplink. Two uplinks
 * are used only when one spine cannot touch every leaf.
 */
export function suggestFabric(endpoints: number, leafPorts = SWITCH_PORTS, spinePorts = SWITCH_PORTS): FabricPlan {
  const leafCount = Math.max(1, Math.floor(leafPorts) || SWITCH_PORTS);
  const spineCount = Math.max(1, Math.floor(spinePorts) || SWITCH_PORTS);
  const racksOn = (uplinks: number) => Math.floor((leafCount - uplinks) / RACK_UPLINKS);
  const alone = racksOn(0);
  const empty: FabricPlan = {
    endpoints: 0,
    downlinks: 0,
    racksPerLeaf: Math.max(1, alone),
    leaves: 0,
    spines: 0,
    linksPerSpine: 0,
    leafDownUsed: 0,
    spinePortsUsed: 0,
    leafPorts: leafCount,
    spinePorts: spineCount,
    leafDown: 0,
    leafUp: 0,
    fits: true,
  };
  if (endpoints <= 0) return empty;
  if (alone >= 1 && endpoints <= alone) {
    const used = endpoints * RACK_UPLINKS;
    return {
      ...empty,
      endpoints,
      downlinks: used,
      racksPerLeaf: alone,
      leaves: 1,
      leafDown: used,
      leafDownUsed: used,
      fits: true,
    };
  }
  for (let uplinks = 1; uplinks < leafCount; uplinks += 1) {
    const perLeaf = racksOn(uplinks);
    if (perLeaf < 1) break;
    const leaves = Math.ceil(endpoints / perLeaf);
    if (leaves < 2) continue;
    const demand = leaves * uplinks;
    const spines = Math.ceil(demand / spineCount);
    // Spines are not wired to each other, so one uplink would leave islands.
    if (spines > 1 && uplinks < 2) continue;
    const busiest = Math.ceil(demand / spines);
    return {
      endpoints,
      downlinks: endpoints * RACK_UPLINKS,
      racksPerLeaf: perLeaf,
      leaves,
      spines,
      linksPerSpine: demand / spines,
      leafDownUsed: perLeaf * RACK_UPLINKS,
      spinePortsUsed: busiest,
      leafPorts: leafCount,
      spinePorts: spineCount,
      leafDown: perLeaf * RACK_UPLINKS,
      leafUp: uplinks,
      fits: busiest <= spineCount,
    };
  }
  const perLeaf = Math.max(1, alone);
  const leaves = Math.ceil(endpoints / perLeaf);
  return {
    endpoints,
    downlinks: endpoints * RACK_UPLINKS,
    racksPerLeaf: perLeaf,
    leaves,
    spines: 0,
    linksPerSpine: 0,
    leafDownUsed: Math.min(perLeaf, endpoints) * RACK_UPLINKS,
    spinePortsUsed: 0,
    leafPorts: leafCount,
    spinePorts: spineCount,
    leafDown: Math.min(leafCount, perLeaf * RACK_UPLINKS),
    leafUp: 0,
    fits: false,
  };
}

function isEndpoint(itemId: string, items: ReturnType<typeof planCatalog>) {
  const item = catalogItem(itemId, items);
  return item?.kind === "compute" || item?.kind === "storage";
}

function roleRacks(racks: PlacedRack[], hallId: string, role: "leaf" | "spine", items: ReturnType<typeof planCatalog>) {
  return racks
    .filter((rack) => rack.hallId === hallId && itemRole(catalogItem(rack.itemId, items)) === role)
    .sort((a, b) => a.row - b.row || a.col - b.col || a.id.localeCompare(b.id));
}

function inHall(col: number, row: number, cols: number, rows: number) {
  return col >= 0 && row >= 0 && col < cols && row < rows;
}

function findSpot(col: number, row: number, cols: number, rows: number, used: Set<string>) {
  const key = (c: number, r: number) => `${c}:${r}`;
  if (inHall(col, row, cols, rows) && !used.has(key(col, row))) return { col, row };
  const limit = cols + rows;
  for (let radius = 1; radius <= limit; radius += 1) {
    for (let dc = -radius; dc <= radius; dc += 1) {
      for (const dr of [-radius, radius]) {
        const c = col + dc;
        const r = row + dr;
        if (inHall(c, r, cols, rows) && !used.has(key(c, r))) return { col: c, row: r };
      }
    }
    for (let dr = -radius + 1; dr <= radius - 1; dr += 1) {
      for (const dc of [-radius, radius]) {
        const c = col + dc;
        const r = row + dr;
        if (inHall(c, r, cols, rows) && !used.has(key(c, r))) return { col: c, row: r };
      }
    }
  }
  return null;
}

function average(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function leafTargets(hall: Hall, ends: PlacedRack[], fabric: FabricPlan) {
  const spots: { col: number; row: number }[] = [];
  const per = fabric.racksPerLeaf;
  for (let group = 0; group < fabric.leaves; group += 1) {
    const chunk = ends.slice(group * per, (group + 1) * per);
    const col = chunk.length ? Math.round(average(chunk.map((rack) => rack.col))) : Math.floor((hall.cols - 1) / 2);
    const row = chunk.length ? Math.round(average(chunk.map((rack) => rack.row))) : Math.min(group, hall.rows - 1);
    spots.push({
      col: Math.max(0, Math.min(hall.cols - 1, col)),
      row: Math.max(0, Math.min(hall.rows - 1, row)),
    });
  }
  return spots;
}

function spineTargets(hall: Hall, ends: PlacedRack[], fabric: FabricPlan) {
  if (fabric.spines <= 0) return [];
  const cols = ends.length ? ends.map((rack) => rack.col) : [Math.floor((hall.cols - 1) / 2)];
  const rows = ends.length ? ends.map((rack) => rack.row) : [Math.floor((hall.rows - 1) / 2)];
  const minCol = Math.min(...cols);
  const maxCol = Math.max(...cols);
  const ordered = rows.slice().sort((a, b) => a - b);
  const row = ordered[Math.floor((ordered.length - 1) / 2)] ?? 0;
  const spots: { col: number; row: number }[] = [];
  for (let index = 0; index < fabric.spines; index += 1) {
    const col =
      fabric.spines === 1 ? Math.round((minCol + maxCol) / 2) : Math.round(minCol + ((maxCol - minCol) * index) / (fabric.spines - 1));
    spots.push({
      col: Math.max(0, Math.min(hall.cols - 1, col)),
      row: Math.max(0, Math.min(hall.rows - 1, row)),
    });
  }
  return spots;
}

function layoutRole(
  racks: PlacedRack[],
  hall: Hall,
  role: "leaf" | "spine",
  itemId: string,
  targets: { col: number; row: number }[],
  items: ReturnType<typeof planCatalog>,
  seq: number,
) {
  const switches = roleRacks(racks, hall.id, role, items);
  const extras = switches.filter((rack) => rack.extra);
  const pool = switches.filter((rack) => !rack.extra);
  const used = new Set(extras.map((rack) => `${rack.col}:${rack.row}`));
  const placed: PlacedRack[] = [];
  const claimed = new Set<string>();
  for (const target of targets) {
    const spot = findSpot(target.col, target.row, hall.cols, hall.rows, used);
    if (!spot) continue;
    used.add(`${spot.col}:${spot.row}`);
    const stay = pool.find((rack) => !claimed.has(rack.id) && rack.col === spot.col && rack.row === spot.row);
    if (stay) {
      claimed.add(stay.id);
      placed.push(stay);
      continue;
    }
    const donor = pool.find((rack) => !claimed.has(rack.id));
    if (donor) {
      claimed.add(donor.id);
      placed.push({ ...donor, col: spot.col, row: spot.row });
      continue;
    }
    placed.push({ id: `r${seq}`, hallId: hall.id, itemId, col: spot.col, row: spot.row, facing: 0 });
    seq += 1;
  }
  const roleRows = [...placed, ...extras];
  const rest = racks.filter((rack) => rack.hallId !== hall.id || itemRole(catalogItem(rack.itemId, items)) !== role);
  return { racks: [...rest, ...roleRows], seq };
}

export type FabricWire = { fromId: string; toId: string; kind: "downlink" | "uplink" };

export type FabricLoad = {
  id: string;
  role: "leaf" | "spine";
  used: number;
  ports: number;
};

/**
 * Rack-to-leaf and leaf-to-spine links for one hall.
 * Each switch uses only its own port count: a rack takes RACK_UPLINKS on its leaf,
 * and each uplink takes one port on the leaf and one on the spine.
 */
export function fabricLinks(plan: PlannerState, hallId: string): { wires: FabricWire[]; load: FabricLoad[] } {
  const items = planCatalog(plan);
  const ends = plan.racks
    .filter((rack) => rack.hallId === hallId && isEndpoint(rack.itemId, items))
    .sort((a, b) => a.row - b.row || a.col - b.col || a.id.localeCompare(b.id));
  const leaves = roleRacks(plan.racks, hallId, "leaf", items);
  const spines = roleRacks(plan.racks, hallId, "spine", items);
  const leafItemPorts = itemPorts(catalogItem("leaf", items));
  const spineItemPorts = itemPorts(catalogItem("spine", items));
  const fabric = suggestFabric(ends.length, leafItemPorts, spineItemPorts);
  const wires: FabricWire[] = [];
  const leafUsed = new Map<string, number>();
  const spineUsed = new Map<string, number>();
  const leafCap = new Map<string, number>();
  const spineCap = new Map<string, number>();
  for (const leaf of leaves) {
    leafUsed.set(leaf.id, 0);
    leafCap.set(leaf.id, itemPorts(catalogItem(leaf.itemId, items)) || leafItemPorts);
  }
  for (const spine of spines) {
    spineUsed.set(spine.id, 0);
    spineCap.set(spine.id, itemPorts(catalogItem(spine.itemId, items)) || spineItemPorts);
  }
  const uplinkHold = spines.length > 0 && fabric.spines > 0 ? Math.min(Math.max(fabric.leafUp, 1), spines.length) : 0;

  if (leaves.length && ends.length) {
    let leafIndex = 0;
    for (const rack of ends) {
      let found = -1;
      for (let step = 0; step < leaves.length; step += 1) {
        const index = (leafIndex + step) % leaves.length;
        const leaf = leaves[index];
        const used = leafUsed.get(leaf.id) ?? 0;
        const cap = leafCap.get(leaf.id) ?? 0;
        if (used + RACK_UPLINKS + uplinkHold <= cap) {
          found = index;
          break;
        }
      }
      if (found < 0) break;
      const leaf = leaves[found];
      wires.push({ fromId: rack.id, toId: leaf.id, kind: "downlink" });
      leafUsed.set(leaf.id, (leafUsed.get(leaf.id) ?? 0) + RACK_UPLINKS);
      leafIndex = found;
    }
  }

  const linked = new Set<string>();
  const linkKey = (leafId: string, spineId: string) => `${leafId}>${spineId}`;
  const connect = (leafId: string, spineId: string) => {
    const key = linkKey(leafId, spineId);
    if (linked.has(key)) return false;
    if ((leafUsed.get(leafId) ?? 0) + 1 > (leafCap.get(leafId) ?? 0)) return false;
    if ((spineUsed.get(spineId) ?? 0) + 1 > (spineCap.get(spineId) ?? 0)) return false;
    linked.add(key);
    wires.push({ fromId: leafId, toId: spineId, kind: "uplink" });
    leafUsed.set(leafId, (leafUsed.get(leafId) ?? 0) + 1);
    spineUsed.set(spineId, (spineUsed.get(spineId) ?? 0) + 1);
    return true;
  };

  if (uplinkHold > 0) {
    leaves.forEach((leaf, index) => {
      if ((leafUsed.get(leaf.id) ?? 0) <= 0) return;
      let attached = 0;
      for (let step = 0; step < spines.length && attached < uplinkHold; step += 1) {
        if (connect(leaf.id, spines[(index + step) % spines.length].id)) attached += 1;
      }
    });
  }

  for (const spine of spines) {
    if ((spineUsed.get(spine.id) ?? 0) > 0) continue;
    let best: PlacedRack | undefined;
    let bestFree = 0;
    for (const leaf of leaves) {
      if ((leafUsed.get(leaf.id) ?? 0) <= 0) continue;
      if (linked.has(linkKey(leaf.id, spine.id))) continue;
      const free = (leafCap.get(leaf.id) ?? 0) - (leafUsed.get(leaf.id) ?? 0);
      if (free > bestFree) {
        bestFree = free;
        best = leaf;
      }
    }
    if (best) connect(best.id, spine.id);
  }

  return {
    wires,
    load: [
      ...leaves.map((leaf) => ({
        id: leaf.id,
        role: "leaf" as const,
        used: leafUsed.get(leaf.id) ?? 0,
        ports: leafCap.get(leaf.id) ?? 0,
      })),
      ...spines.map((spine) => ({
        id: spine.id,
        role: "spine" as const,
        used: spineUsed.get(spine.id) ?? 0,
        ports: spineCap.get(spine.id) ?? 0,
      })),
    ],
  };
}

export function fabricWires(plan: PlannerState, hallId: string): FabricWire[] {
  return fabricLinks(plan, hallId).wires;
}

/** Place or slide leaf and spine switches onto the cells their port groups cover. */
export function alignFabric(plan: PlannerState): PlannerState {
  const items = planCatalog(plan);
  const leafPorts = itemPorts(catalogItem("leaf", items));
  const spinePorts = itemPorts(catalogItem("spine", items));
  let racks = plan.racks;
  let seq = plan.seq;
  for (const hall of plan.halls) {
    const ends = racks
      .filter((rack) => rack.hallId === hall.id && isEndpoint(rack.itemId, items))
      .sort((a, b) => a.row - b.row || a.col - b.col || a.id.localeCompare(b.id));
    const fabric = suggestFabric(ends.length, leafPorts, spinePorts);
    const leaves = layoutRole(racks, hall, "leaf", "leaf", leafTargets(hall, ends, fabric), items, seq);
    racks = leaves.racks;
    seq = leaves.seq;
    const spines = layoutRole(racks, hall, "spine", "spine", spineTargets(hall, ends, fabric), items, seq);
    racks = spines.racks;
    seq = spines.seq;
  }
  return { ...plan, racks, seq };
}

/** Place one extra leaf or spine. Later aligns keep it. */
export function addFabricSwitch(plan: PlannerState, hallId: string, role: "leaf" | "spine"): PlannerState | null {
  const items = planCatalog(plan);
  const hall = plan.halls.find((row) => row.id === hallId);
  const itemId = role === "spine" ? "spine" : "leaf";
  if (!hall || !catalogItem(itemId, items)) return null;
  const used = new Set(
    plan.racks
      .filter((rack) => rack.hallId === hall.id && itemRole(catalogItem(rack.itemId, items)) === role)
      .map((rack) => `${rack.col}:${rack.row}`),
  );
  const spot = findSpot(Math.floor((hall.cols - 1) / 2), Math.floor((hall.rows - 1) / 2), hall.cols, hall.rows, used);
  if (!spot) return null;
  return {
    ...plan,
    seq: plan.seq + 1,
    racks: [
      ...plan.racks,
      { id: `r${plan.seq}`, hallId: hall.id, itemId, col: spot.col, row: spot.row, facing: 0, extra: true },
    ],
  };
}

/** Drop one leaf or spine. An added extra goes first, then the last switch in the hall. */
export function removeFabricSwitch(plan: PlannerState, hallId: string, role: "leaf" | "spine"): PlannerState | null {
  const switches = roleRacks(plan.racks, hallId, role, planCatalog(plan));
  if (!switches.length) return null;
  const extras = switches.filter((rack) => rack.extra);
  const victim = extras.length ? extras[extras.length - 1] : switches[switches.length - 1];
  return { ...plan, racks: plan.racks.filter((rack) => rack.id !== victim.id) };
}

/** Endpoint cells, hall size, and switch port counts. Switch positions are not part of it. */
export function fabricSignature(plan: PlannerState) {
  const items = planCatalog(plan);
  const leafPorts = itemPorts(catalogItem("leaf", items));
  const spinePorts = itemPorts(catalogItem("spine", items));
  return plan.halls
    .map((hall) => {
      const ends = plan.racks
        .filter((rack) => rack.hallId === hall.id && isEndpoint(rack.itemId, items))
        .map((rack) => `${rack.col},${rack.row}`)
        .sort()
        .join(".");
      return `${hall.id}:${hall.cols}x${hall.rows}:${leafPorts}/${spinePorts}:${ends}`;
    })
    .join("|");
}

function countWords(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "es"}`;
}

export function fabricStatus(
  plan: PlannerState,
  hallId: string,
  ports?: { leafPorts?: number; spinePorts?: number },
): FabricStatus {
  const items = planCatalog(plan);
  const hall = plan.halls.find((row) => row.id === hallId) ?? plan.halls[0];
  const inHall = plan.racks.filter((rack) => rack.hallId === hall.id);
  const endpoints = inHall.filter((rack) => isEndpoint(rack.itemId, items)).length;
  const leafPorts = ports?.leafPorts ?? itemPorts(catalogItem("leaf", items));
  const spinePorts = ports?.spinePorts ?? itemPorts(catalogItem("spine", items));
  const fabric = suggestFabric(endpoints, leafPorts, spinePorts);
  const haveLeaves = inHall.filter((rack) => itemRole(catalogItem(rack.itemId, items)) === "leaf").length;
  const haveSpines = inHall.filter((rack) => itemRole(catalogItem(rack.itemId, items)) === "spine").length;
  const missingLeaves = Math.max(0, fabric.leaves - haveLeaves);
  const missingSpines = Math.max(0, fabric.spines - haveSpines);
  let alert: string | null = null;
  if (endpoints > 0 && (missingLeaves > 0 || missingSpines > 0)) {
    const parts: string[] = [];
    if (missingLeaves > 0) parts.push(countWords(missingLeaves, "leaf switch"));
    if (missingSpines > 0) parts.push(countWords(missingSpines, "spine switch"));
    alert = `Add ${parts.join(" and ")}. A ${fabric.leafPorts}-port leaf covers ${fabric.racksPerLeaf} racks.`;
  } else if (endpoints > 0 && !fabric.fits) {
    alert = "These port counts cannot connect the racks. Raise the leaf or spine port count.";
  }
  return { fabric, haveLeaves, haveSpines, missingLeaves, missingSpines, alert };
}

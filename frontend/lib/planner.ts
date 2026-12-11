export const RACK_KW = 135;
export const HALL_PITCH_X = 1.48;
export const HALL_PITCH_Z = 1.22;
export const HALL_GAP = 5.5;
export const HALL_COLS = 12;
export const HALL_ROWS = 6;
export const HALL_COLS_MIN = 2;
export const HALL_COLS_MAX = 30;
export const HALL_ROWS_MIN = 2;
export const HALL_ROWS_MAX = 20;

export type RackKind = "compute" | "storage" | "network" | "cooling" | "power";
export type RackRole = "floor" | "leaf" | "spine";

export const PORTS_MIN = 8;
export const PORTS_MAX = 512;
export const CUSTOM_RACK_MAX = 24;

export type CatalogItem = {
  id: string;
  kind: RackKind;
  name: string;
  detail: string;
  ports?: number;
  role?: RackRole;
};

export const KINDS: { id: RackKind; label: string }[] = [
  { id: "compute", label: "Compute" },
  { id: "storage", label: "Storage" },
  { id: "network", label: "Network" },
  { id: "cooling", label: "Cooling" },
  { id: "power", label: "Power" },
];

export const CATALOG: CatalogItem[] = [
  { id: "gb300", kind: "compute", name: "GB300", detail: "GPU compute rack" },
  { id: "cpu", kind: "compute", name: "CPU", detail: "General compute rack" },
  { id: "gpu-dense", kind: "compute", name: "GPU dense", detail: "High-density GPU rack" },
  { id: "nvme", kind: "storage", name: "NVMe", detail: "Flash storage rack" },
  { id: "hdd", kind: "storage", name: "HDD", detail: "Dense disk rack" },
  { id: "object", kind: "storage", name: "Object", detail: "Object storage rack" },
  { id: "leaf", kind: "network", name: "Leaf", detail: "Leaf switch", ports: 64, role: "leaf" },
  { id: "spine", kind: "network", name: "Spine", detail: "Spine switch", ports: 64, role: "spine" },
  { id: "fabric", kind: "network", name: "Fabric", detail: "Fabric aggregation rack", ports: 64, role: "floor" },
  { id: "cdu", kind: "cooling", name: "CDU", detail: "Coolant distribution" },
  { id: "crah", kind: "cooling", name: "CRAH", detail: "Room air handler" },
  { id: "rear-door", kind: "cooling", name: "Rear door", detail: "Rear-door heat exchanger" },
  { id: "pdu", kind: "power", name: "PDU", detail: "Rack power distribution" },
  { id: "ups", kind: "power", name: "UPS", detail: "Ride-through power rack" },
  { id: "busway", kind: "power", name: "Busway", detail: "Overhead bus drop" },
];

const CATALOG_BY_ID = new Map(CATALOG.map((item) => [item.id, item]));

export const KIND_COLOR: Record<RackKind, number> = {
  compute: 0x2563eb,
  storage: 0xb45309,
  network: 0x0e7490,
  cooling: 0x0f766e,
  power: 0xc2410c,
};

export const ITEM_COLOR: Record<string, number> = {
  gb300: 0x1d4ed8,
  cpu: 0x2563eb,
  "gpu-dense": 0x1e3a8a,
  nvme: 0xb45309,
  hdd: 0xc2410c,
  object: 0x9a3412,
  leaf: 0x0e7490,
  spine: 0x1e3a8a,
  fabric: 0x155e75,
  cdu: 0x0f766e,
  crah: 0x0f766e,
  "rear-door": 0x115e59,
  pdu: 0xc2410c,
  ups: 0xb45309,
  busway: 0x9a3412,
};

export function catalogItem(id: string, items: CatalogItem[] = CATALOG): CatalogItem | undefined {
  return items.find((item) => item.id === id);
}

export function itemRole(item: CatalogItem | undefined): RackRole {
  if (!item) return "floor";
  if (item.role === "leaf" || item.role === "spine" || item.role === "floor") return item.role;
  if (item.id === "leaf") return "leaf";
  if (item.id === "spine") return "spine";
  return "floor";
}

export function itemColor(item: CatalogItem): number {
  const known = ITEM_COLOR[item.id];
  if (known) return known;
  const role = itemRole(item);
  if (role === "leaf") return ITEM_COLOR.leaf;
  if (role === "spine") return ITEM_COLOR.spine;
  return KIND_COLOR[item.kind];
}

export type Hall = { id: string; name: string; cols: number; rows: number; x?: number; z?: number };
export type HallCell = { hallId: string; col: number; row: number; role?: RackRole };
/** West sits before column 1 (−X). East sits after the last column (+X). */
export type PxeEnd = "west" | "east";
export type PxeServer = {
  id: string;
  hallId: string;
  name: string;
  row: number;
  end: PxeEnd;
};
export type RackFacing = 0 | 1 | 2 | 3;
export type PlacedRack = {
  id: string;
  hallId: string;
  itemId: string;
  col: number;
  row: number;
  facing?: RackFacing;
  /** Kept when the fabric shrinks to the minimum. Set by Add leaf / Add spine. */
  extra?: boolean;
};

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampHallCols(value: unknown) {
  return clampInt(value, HALL_COLS, HALL_COLS_MIN, HALL_COLS_MAX);
}

export function clampHallRows(value: unknown) {
  return clampInt(value, HALL_ROWS, HALL_ROWS_MIN, HALL_ROWS_MAX);
}

export function clampPorts(value: unknown) {
  return clampInt(value, 64, PORTS_MIN, PORTS_MAX);
}

export function clampHallPos(value: unknown, fallback = 0) {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(400, Math.max(-400, n));
}

/** World origin of each hall. Halls without x/z stay in a row, left to right. */
export function hallOrigins(halls: Hall[]) {
  let cursor = 0;
  return halls.map((hall) => {
    const cols = clampHallCols(hall.cols);
    const autoX = cursor;
    cursor += Math.max(0, cols - 1) * HALL_PITCH_X + HALL_GAP;
    return {
      x: typeof hall.x === "number" && Number.isFinite(hall.x) ? clampHallPos(hall.x, autoX) : autoX,
      z: typeof hall.z === "number" && Number.isFinite(hall.z) ? clampHallPos(hall.z, 0) : 0,
    };
  });
}

export function nextHallSpot(halls: Hall[]) {
  const origins = hallOrigins(halls);
  let x = 0;
  halls.forEach((hall, index) => {
    const w = Math.max(0, clampHallCols(hall.cols) - 1) * HALL_PITCH_X;
    x = Math.max(x, origins[index].x + w + HALL_GAP);
  });
  return { x, z: 0 };
}

export function itemPorts(item: CatalogItem | undefined): number {
  if (!item || item.kind !== "network") return 0;
  return clampPorts(item.ports);
}

/** Spreadsheet row letters: 0 → A, 25 → Z, 26 → AA. */
export function rowLabel(row: number) {
  let n = Math.max(0, Math.floor(row)) + 1;
  let label = "";
  while (n > 0) {
    n -= 1;
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26);
  }
  return label;
}

export function cellName(col: number, row: number) {
  return `${rowLabel(row)}${col + 1}`;
}

export function rackFacing(value: unknown): RackFacing {
  return value === 1 || value === 2 || value === 3 ? value : 0;
}

/**
 * PXE box center. Columns grow toward +X and rows toward +Z, the same frame as a hall cell.
 * West is before column 1. A 1-column hall with a west server sits at originX − 1.55.
 */
export function pxeAnchor(originX: number, originZ: number, cols: number, pxe: Pick<PxeServer, "row" | "end">) {
  const span = Math.max(0, cols - 1) * HALL_PITCH_X;
  const x = pxe.end === "east" ? originX + span + 1.55 : originX - 1.55;
  return { x, y: 0.46, z: originZ + pxe.row * HALL_PITCH_Z };
}

/** Floor racks on the PXE row, nearest the server first. Leaf and spine stay on the fabric. */
export function daisyRacks(racks: PlacedRack[], items: CatalogItem[], pxe: PxeServer): PlacedRack[] {
  const chain = racks.filter((rack) => {
    if (rack.hallId !== pxe.hallId || rack.row !== pxe.row) return false;
    return itemRole(catalogItem(rack.itemId, items)) === "floor";
  });
  chain.sort((a, b) => a.col - b.col || a.id.localeCompare(b.id));
  if (pxe.end === "east") chain.reverse();
  return chain;
}

function nextPxeName(pxes: PxeServer[]) {
  const used = new Set(pxes.map((pxe) => pxe.name));
  let n = 1;
  while (used.has(`PXE ${n}`)) n += 1;
  return `PXE ${n}`;
}

/** Put one PXE on a row. A second click on that row moves it to the other end. */
export function attachPxe(plan: PlannerState, hallId: string, row: number, end: PxeEnd): PlannerState {
  const hall = plan.halls.find((item) => item.id === hallId);
  if (!hall) return plan;
  const rowN = Math.floor(row);
  if (rowN < 0 || rowN >= clampHallRows(hall.rows)) return plan;
  const occupant = plan.pxes.find((pxe) => pxe.hallId === hallId && pxe.row === rowN);
  if (occupant) {
    if (occupant.end === end) return plan;
    return {
      ...plan,
      activeId: hallId,
      pxes: plan.pxes.map((pxe) => (pxe.id === occupant.id ? { ...pxe, end } : pxe)),
    };
  }
  return {
    ...plan,
    seq: plan.seq + 1,
    activeId: hallId,
    pxes: [...plan.pxes, { id: `x${plan.seq}`, hallId, name: nextPxeName(plan.pxes), row: rowN, end }],
  };
}

export function removePxe(plan: PlannerState, id: string): PlannerState {
  if (!plan.pxes.some((pxe) => pxe.id === id)) return plan;
  return { ...plan, pxes: plan.pxes.filter((pxe) => pxe.id !== id) };
}

function hallCopyName(name: string, taken: string[]) {
  const names = new Set(taken);
  const base = name.trim() || "Data hall";
  const first = `${base} copy`.slice(0, 40);
  if (!names.has(first)) return first;
  let index = 2;
  while (names.has(`${base} copy ${index}`.slice(0, 40))) index += 1;
  return `${base} copy ${index}`.slice(0, 40);
}

/** Duplicate one hall’s floor, switches, and PXE row links. The copy sits in the next open spot. */
export function copyHall(plan: PlannerState, hallId: string): PlannerState {
  if (plan.halls.length >= 16) return plan;
  const source = plan.halls.find((hall) => hall.id === hallId);
  if (!source) return plan;
  let seq = plan.seq;
  const id = `h${seq}`;
  seq += 1;
  const hall: Hall = {
    id,
    name: hallCopyName(source.name, plan.halls.map((row) => row.name)),
    cols: source.cols,
    rows: source.rows,
    ...nextHallSpot(plan.halls),
  };
  const racks = plan.racks
    .filter((rack) => rack.hallId === source.id)
    .map((rack) => {
      const copy: PlacedRack = {
        id: `r${seq}`,
        hallId: id,
        itemId: rack.itemId,
        col: rack.col,
        row: rack.row,
        facing: rack.facing,
      };
      if (rack.extra) copy.extra = true;
      seq += 1;
      return copy;
    });
  const copiedPxes = plan.pxes
    .filter((pxe) => pxe.hallId === source.id)
    .map((pxe) => {
      const copy: PxeServer = { id: `x${seq}`, hallId: id, name: "", row: pxe.row, end: pxe.end };
      seq += 1;
      return copy;
    });
  const named: PxeServer[] = [];
  for (const pxe of copiedPxes) {
    named.push({ ...pxe, name: nextPxeName([...plan.pxes, ...named]) });
  }
  return {
    ...plan,
    seq,
    activeId: id,
    halls: [...plan.halls, hall],
    racks: [...plan.racks, ...racks],
    pxes: [...plan.pxes, ...named],
  };
}

export type PlannerState = {
  halls: Hall[];
  racks: PlacedRack[];
  seq: number;
  activeId: string;
  catalog?: CatalogItem[];
  /** One server per hall row. The racks on that row daisy-chain to it. */
  pxes: PxeServer[];
};

const LEGACY_KEY = "l12-planner";
const LIB_KEY = "l12-planner-projects";
export const MAX_PROJECTS = 24;

export function emptyPlanner(): PlannerState {
  return { halls: [{ id: "h1", name: "Data hall 1", cols: HALL_COLS, rows: HALL_ROWS }], racks: [], pxes: [], seq: 2, activeId: "h1" };
}

export function formatPlannerKw(kw: number): string {
  if (kw >= 1000) return `${(kw / 1000).toFixed(2)} MW`;
  return `${Math.round(kw).toLocaleString()} kW`;
}

/** Megawatts for the cost headline. Three decimals under 1 MW so 135 kW stays 0.135. */
export function formatPlannerMw(kw: number): string {
  const mw = kw / 1000;
  if (mw >= 10) return `${mw.toFixed(1)} MW`;
  if (mw >= 1) return `${mw.toFixed(2)} MW`;
  return `${mw.toFixed(3)} MW`;
}

export function totals(racks: PlacedRack[], items: CatalogItem[] = CATALOG) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const byKind: Record<RackKind, number> = {
    compute: 0,
    storage: 0,
    network: 0,
    cooling: 0,
    power: 0,
  };
  let count = 0;
  for (const rack of racks) {
    const item = byId.get(rack.itemId);
    if (!item) continue;
    byKind[item.kind] += 1;
    count += 1;
  }
  return { count, kw: count * RACK_KW, byKind };
}

export function planCatalog(plan: { catalog?: CatalogItem[] }): CatalogItem[] {
  if (!plan.catalog) return CATALOG.map((item) => ({ ...item }));
  return plan.catalog.map((item) => ({ ...item }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function kindOf(value: unknown): RackKind | null {
  return KINDS.some((kind) => kind.id === value) ? (value as RackKind) : null;
}

function readCatalog(raw: unknown): CatalogItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const patches = new Map<string, Record<string, unknown>>();
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== "string") continue;
    patches.set(entry.id, entry);
  }
  const items: CatalogItem[] = CATALOG.map((base) => {
    const patch = patches.get(base.id);
    if (!patch || typeof patch.name !== "string") return { ...base };
    const name = patch.name.trim().slice(0, 32);
    if (!name) return { ...base };
    const detail = typeof patch.detail === "string" ? patch.detail.trim().slice(0, 80) : base.detail;
    const item: CatalogItem = { ...base, name, detail: detail || base.detail };
    if (base.kind === "network") {
      item.ports = clampPorts(patch.ports);
      item.role = patch.role === "spine" || patch.role === "leaf" || patch.role === "floor" ? patch.role : itemRole(base);
    }
    return item;
  });
  for (const patch of patches.values()) {
    if (typeof patch.id !== "string" || CATALOG_BY_ID.has(patch.id)) continue;
    if (!/^c[a-z0-9]+$/i.test(patch.id)) continue;
    const kind = kindOf(patch.kind);
    if (!kind || typeof patch.name !== "string") continue;
    const name = patch.name.trim().slice(0, 32);
    if (!name) continue;
    const detail = typeof patch.detail === "string" ? patch.detail.trim().slice(0, 80) : "Custom rack";
    const item: CatalogItem = { id: patch.id, kind, name, detail: detail || "Custom rack", role: "floor" };
    if (kind === "network") {
      item.ports = clampPorts(patch.ports);
      item.role = patch.role === "spine" || patch.role === "leaf" || patch.role === "floor" ? patch.role : "leaf";
    }
    items.push(item);
    if (items.length >= CATALOG.length + CUSTOM_RACK_MAX) break;
  }
  return items;
}

function readPxes(raw: unknown, halls: Hall[]): PxeServer[] {
  if (!Array.isArray(raw)) return [];
  const hallById = new Map(halls.map((hall) => [hall.id, hall]));
  const pxes: PxeServer[] = [];
  const seen = new Set<string>();
  const rows = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.id !== "string" || !/^x[a-z0-9]+$/i.test(entry.id)) continue;
    if (typeof entry.hallId !== "string" || typeof entry.name !== "string") continue;
    const hall = hallById.get(entry.hallId);
    if (!hall || seen.has(entry.id)) continue;
    const name = entry.name.trim().slice(0, 24);
    if (!name) continue;
    const row = Math.floor(typeof entry.row === "number" ? entry.row : -1);
    if (row < 0 || row >= hall.rows) continue;
    const key = `${hall.id}:${row}`;
    if (rows.has(key)) continue;
    rows.add(key);
    seen.add(entry.id);
    pxes.push({ id: entry.id, hallId: hall.id, name, row, end: entry.end === "east" ? "east" : "west" });
    if (pxes.length >= 64) break;
  }
  return pxes;
}

export function parsePlannerState(parsed: unknown): PlannerState | null {
  if (!isRecord(parsed) || !Array.isArray(parsed.halls)) return null;
  const halls: Hall[] = [];
  for (const hall of parsed.halls) {
    if (!isRecord(hall) || typeof hall.id !== "string" || typeof hall.name !== "string") continue;
    const name = hall.name.trim().slice(0, 40);
    if (!name || halls.some((row) => row.id === hall.id)) continue;
    const next: Hall = {
      id: hall.id,
      name,
      cols: clampHallCols(hall.cols),
      rows: clampHallRows(hall.rows),
    };
    if (typeof hall.x === "number" && Number.isFinite(hall.x)) next.x = clampHallPos(hall.x, 0);
    if (typeof hall.z === "number" && Number.isFinite(hall.z)) next.z = clampHallPos(hall.z, 0);
    halls.push(next);
    if (halls.length >= 16) break;
  }
  if (!halls.length) return null;
  const catalog = readCatalog(parsed.catalog);
  const known = new Set((catalog ?? CATALOG).map((item) => item.id));
  const hallById = new Map(halls.map((hall) => [hall.id, hall]));
  const racks: PlacedRack[] = [];
  const seen = new Set<string>();
  if (Array.isArray(parsed.racks)) {
    for (const rack of parsed.racks) {
      if (!isRecord(rack)) continue;
      if (typeof rack.id !== "string" || typeof rack.hallId !== "string" || typeof rack.itemId !== "string") continue;
      if (typeof rack.col !== "number" || typeof rack.row !== "number") continue;
      const home = hallById.get(rack.hallId);
      if (!home || !known.has(rack.itemId)) continue;
      const col = Math.floor(rack.col);
      const row = Math.floor(rack.row);
      if (col < 0 || row < 0 || col >= home.cols || row >= home.rows) continue;
      const role = itemRole((catalog ?? CATALOG).find((item) => item.id === rack.itemId));
      const cell = `${rack.hallId}:${role}:${col}:${row}`;
      if (seen.has(cell)) continue;
      seen.add(cell);
      const placed: PlacedRack = { id: rack.id, hallId: rack.hallId, itemId: rack.itemId, col, row, facing: rackFacing(rack.facing) };
      if (rack.extra === true && (role === "leaf" || role === "spine")) placed.extra = true;
      racks.push(placed);
    }
  }
  const activeId = typeof parsed.activeId === "string" && hallById.has(parsed.activeId) ? parsed.activeId : halls[0].id;
  const seq = typeof parsed.seq === "number" && parsed.seq > 1 ? Math.floor(parsed.seq) : racks.length + halls.length + 2;
  const pxes = readPxes(parsed.pxes, halls);
  return catalog ? { halls, racks, seq, activeId, catalog, pxes } : { halls, racks, seq, activeId, pxes };
}

export function loadPlanner(): PlannerState {
  if (typeof window === "undefined") return emptyPlanner();
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    if (!raw) return emptyPlanner();
    return parsePlannerState(JSON.parse(raw) as unknown) ?? emptyPlanner();
  } catch {
    return emptyPlanner();
  }
}

export type PlannerProject = {
  id: string;
  name: string;
  updatedAt: number;
  plan: PlannerState;
};

export type PlannerLibrary = {
  activeId: string;
  projects: PlannerProject[];
};

export function samePlan(a: PlannerState, b: PlannerState) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function newProjectId() {
  return `p${Math.random().toString(36).slice(2, 10)}`;
}

export function emptyLibrary(): PlannerLibrary {
  return {
    activeId: "p1",
    projects: [{ id: "p1", name: "Untitled layout", updatedAt: 0, plan: emptyPlanner() }],
  };
}

export function projectFreshName(taken: string[]) {
  const names = new Set(taken);
  if (!names.has("Untitled layout")) return "Untitled layout";
  let index = 2;
  while (names.has(`Untitled layout ${index}`)) index += 1;
  return `Untitled layout ${index}`;
}

export function projectCopyName(name: string, taken: string[]) {
  const names = new Set(taken);
  const first = `${name} copy`.slice(0, 48);
  if (!names.has(first)) return first;
  let index = 2;
  while (names.has(`${name} copy ${index}`)) index += 1;
  return `${name} copy ${index}`.slice(0, 48);
}

function legacyTitle(plan: PlannerState) {
  const custom = plan.racks.length > 0 || plan.halls.length > 1 || plan.halls[0].name !== "Data hall 1";
  return custom ? "Saved layout" : "Untitled layout";
}

export function loadLibrary(): PlannerLibrary {
  if (typeof window === "undefined") return emptyLibrary();
  try {
    const raw = window.localStorage.getItem(LIB_KEY);
    if (raw) {
      const parsed = parseLibrary(JSON.parse(raw) as unknown);
      if (parsed) return parsed;
    }
  } catch {
    /* migrate from the single layout */
  }
  const legacy = loadPlanner();
  return {
    activeId: "p1",
    projects: [{ id: "p1", name: legacyTitle(legacy), updatedAt: Date.now(), plan: legacy }],
  };
}

function parseLibrary(parsed: unknown): PlannerLibrary | null {
  if (!isRecord(parsed) || !Array.isArray(parsed.projects)) return null;
  const projects: PlannerProject[] = [];
  for (const entry of parsed.projects) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") continue;
    const plan = parsePlannerState(entry.plan);
    if (!plan || projects.some((project) => project.id === entry.id)) continue;
    const name = entry.name.trim().slice(0, 48) || "Untitled layout";
    const updatedAt = typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0;
    projects.push({ id: entry.id, name, updatedAt, plan });
    if (projects.length >= MAX_PROJECTS) break;
  }
  if (!projects.length) return null;
  const activeId = typeof parsed.activeId === "string" && projects.some((project) => project.id === parsed.activeId)
    ? parsed.activeId
    : projects[0].id;
  return { activeId, projects };
}

export function saveLibrary(library: PlannerLibrary) {
  try {
    window.localStorage.setItem(LIB_KEY, JSON.stringify(library));
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* private mode */
  }
}

"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { PlannerSimHud } from "@/components/PlannerSimHud";
import PlannerNetwork from "@/components/PlannerNetwork";
import PlannerProjects from "@/components/PlannerProjects";
import type { HallTool } from "@/components/PlannerHall";
import { coolingNeed } from "@/lib/coolingPlan";
import type { SimFault, SimFrame, SimJob, SimPower } from "@/lib/hallSim";
import { addFabricSwitch, alignFabric, fabricLinks, fabricSignature, fabricStatus, removeFabricSwitch, RACK_UPLINKS } from "@/lib/fabricPlan";

const PlannerHall = dynamic(() => import("@/components/PlannerHall"), {
  ssr: false,
  loading: () => (
    <div className="planner-view" aria-busy="true">
      <div className="planner-alert" role="status">
        <b>Loading hall</b>
        <span>Spinning up the 3D planner…</span>
      </div>
    </div>
  ),
});
import {
  CATALOG,
  CUSTOM_RACK_MAX,
  HALL_COLS,
  HALL_COLS_MAX,
  HALL_COLS_MIN,
  HALL_ROWS,
  HALL_ROWS_MAX,
  HALL_ROWS_MIN,
  KINDS,
  MAX_PROJECTS,
  PORTS_MAX,
  PORTS_MIN,
  RACK_KW,
  attachPxe,
  catalogItem,
  cellName,
  copyHall,
  clampHallCols,
  clampHallPos,
  clampHallRows,
  clampPorts,
  daisyRacks,
  hallOrigins,
  nextHallSpot,
  emptyLibrary,
  formatPlannerKw,
  formatPlannerMw,
  emptyPlanner,
  itemColor,
  itemPorts,
  itemRole,
  loadLibrary,
  newProjectId,
  planCatalog,
  projectCopyName,
  projectFreshName,
  rackFacing,
  removePxe,
  rowLabel,
  samePlan,
  saveLibrary,
  totals,
  type CatalogItem,
  type HallCell,
  type PlannerLibrary,
  type PlannerState,
  type PxeEnd,
  type RackFacing,
  type RackKind,
  type RackRole,
} from "@/lib/planner";

import "../network/network.css";
import "./planner.css";

const HAND: HallTool = { mode: "hand" };

function draftPorts(text: string, fallback: number) {
  const parsed = Number(text);
  if (!text.trim() || !Number.isFinite(parsed)) return fallback;
  return Math.min(PORTS_MAX, Math.max(1, Math.floor(parsed)));
}

type RackDraft = {
  mode: "add" | "edit";
  id?: string;
  kind: RackKind;
  name: string;
  detail: string;
  ports: string;
  role: RackRole;
};

function modelHex(item: CatalogItem) {
  return `#${itemColor(item).toString(16).padStart(6, "0")}`;
}

function layerName(role: RackRole) {
  if (role === "spine") return "Spine layer";
  if (role === "leaf") return "Leaf layer";
  return "Floor";
}
function SwitchStepper({
  label,
  racks,
  load,
  onAdd,
  onRemove,
}: {
  label: string;
  racks: { id: string; col: number; row: number }[];
  load: Map<string, { used: number; ports: number }>;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const ordered = racks.slice().sort((a, b) => a.row - b.row || a.col - b.col || a.id.localeCompare(b.id));
  return (
    <div className="planner-switch">
      <div className="planner-switch-row">
        <span>{label}</span>
        <b>{ordered.length}</b>
        <button type="button" className="planner-step" aria-label={`Remove ${label}`} onClick={onRemove} disabled={ordered.length === 0}>
          −
        </button>
        <button type="button" className="planner-step" aria-label={`Add ${label}`} onClick={onAdd}>
          +
        </button>
      </div>
      {ordered.length ? (
        <table className="planner-switch-table" aria-label={`${label} switches`}>
          <thead>
            <tr>
              <th scope="col">Rack</th>
              <th scope="col">Used</th>
              <th scope="col">Ports</th>
              <th scope="col">Open</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((rack) => {
              const ports = load.get(rack.id);
              const used = ports?.used ?? 0;
              const cap = ports?.ports ?? 0;
              return (
                <tr key={rack.id}>
                  <th scope="row">{cellName(rack.col, rack.row)}</th>
                  <td>{ports ? used : "—"}</td>
                  <td>{ports ? cap : "—"}</td>
                  <td>{ports ? Math.max(0, cap - used) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function unitName(item: CatalogItem) {
  const role = itemRole(item);
  if (role === "leaf" || role === "spine") return `${item.name} switch`;
  return item.name;
}

export default function PlannerPage() {
  const [library, setLibrary] = useState<PlannerLibrary>(emptyLibrary);
  const [plan, setPlan] = useState<PlannerState>(emptyPlanner);
  const [ready, setReady] = useState(false);
  const [openKind, setOpenKind] = useState<RackKind | null>(null);
  const [view, setView] = useState<"hall" | "network">("hall");
  const [showNetwork, setShowNetwork] = useState(true);
  const [tool, setTool] = useState<HallTool>(HAND);
  const [fabricNote, setFabricNote] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedPxeId, setSelectedPxeId] = useState<string | null>(null);
  const [hover, setHover] = useState<HallCell | null>(null);
  const [colsField, setColsField] = useState(String(HALL_COLS));
  const [rowsField, setRowsField] = useState(String(HALL_ROWS));
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [hist, setHist] = useState({ past: 0, future: 0 });
  const [editor, setEditor] = useState<RackDraft | null>(null);
  const [leafPortsField, setLeafPortsField] = useState("64");
  const [spinePortsField, setSpinePortsField] = useState("64");
  const [simPower, setSimPower] = useState<SimPower>("off");
  const [simJob, setSimJob] = useState<SimJob>("idle");
  const [simFault, setSimFault] = useState<SimFault>("none");
  const [simRate, setSimRate] = useState<1 | 2 | 4>(1);
  const [bootGen, setBootGen] = useState(0);
  const simRateRef = useRef(simRate);
  const simLive = useRef<SimFrame | null>(null);
  simRateRef.current = simRate;

  const planRef = useRef(plan);
  const libRef = useRef(library);
  const readyRef = useRef(false);
  const toolRef = useRef(tool);
  const libraryOpenRef = useRef(libraryOpen);
  const selectedIdRef = useRef(selectedId);
  const selectedPxeRef = useRef(selectedPxeId);
  const activeIdRef = useRef(plan.activeId);
  const pastRef = useRef<PlannerState[]>([]);
  const futureRef = useRef<PlannerState[]>([]);
  const strokeBase = useRef<PlannerState | null>(null);
  planRef.current = plan;
  libRef.current = library;
  toolRef.current = tool;
  libraryOpenRef.current = libraryOpen;
  selectedIdRef.current = selectedId;
  selectedPxeRef.current = selectedPxeId;
  activeIdRef.current = plan.activeId;

  const undoRef = useRef<() => void>(() => {});
  const redoRef = useRef<() => void>(() => {});
  const rotateRef = useRef<() => void>(() => {});
  const copyRef = useRef<() => void>(() => {});
  const removeSelRef = useRef<() => void>(() => {});
  const colsRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HTMLInputElement>(null);
  const leafPortsRef = useRef<HTMLInputElement>(null);
  const spinePortsRef = useRef<HTMLInputElement>(null);
  const leafPortTimer = useRef<number | null>(null);
  const spinePortTimer = useRef<number | null>(null);
  const itemsRef = useRef(planCatalog(plan));
  const editorRef = useRef(editor);
  editorRef.current = editor;

  useEffect(() => {
    const loaded = loadLibrary();
    const raw = loaded.projects.find((project) => project.id === loaded.activeId)?.plan ?? emptyPlanner();
    const aligned = alignFabric(raw);
    const nextLib = samePlan(aligned, raw)
      ? loaded
      : {
          ...loaded,
          projects: loaded.projects.map((project) =>
            project.id === loaded.activeId ? { ...project, plan: aligned, updatedAt: Date.now() } : project,
          ),
        };
    libRef.current = nextLib;
    planRef.current = aligned;
    setLibrary(nextLib);
    setPlan(aligned);
    readyRef.current = true;
    setReady(true);
    if (nextLib !== loaded) saveLibrary(nextLib);
  }, []);

  useEffect(() => {
    if (selectedId && !plan.racks.some((rack) => rack.id === selectedId)) setSelectedId(null);
    if (selectedPxeId && !plan.pxes.some((pxe) => pxe.id === selectedPxeId)) setSelectedPxeId(null);
  }, [plan, selectedId, selectedPxeId]);

  function remember(next: { past: number; future: number }) {
    setHist(next);
  }

  function persist(nextPlan: PlannerState) {
    const lib = libRef.current;
    const nextLib: PlannerLibrary = {
      ...lib,
      projects: lib.projects.map((project) =>
        project.id === lib.activeId ? { ...project, plan: nextPlan, updatedAt: Date.now() } : project,
      ),
    };
    libRef.current = nextLib;
    setLibrary(nextLib);
    if (readyRef.current) saveLibrary(nextLib);
  }

  function commit(recipe: (current: PlannerState) => PlannerState, record = true) {
    const prev = planRef.current;
    let next = recipe(prev);
    if (fabricSignature(prev) !== fabricSignature(next)) next = alignFabric(next);
    if (samePlan(prev, next)) return;
    if (record && !strokeBase.current) {
      pastRef.current.push(prev);
      if (pastRef.current.length > 80) pastRef.current.shift();
      futureRef.current = [];
      remember({ past: pastRef.current.length, future: 0 });
    }
    planRef.current = next;
    setPlan(next);
    persist(next);
  }

  function beginStroke() {
    if (!strokeBase.current) strokeBase.current = planRef.current;
  }

  function endStroke() {
    const base = strokeBase.current;
    strokeBase.current = null;
    if (!base || samePlan(base, planRef.current)) return;
    if (samePlan({ ...base, activeId: planRef.current.activeId }, planRef.current)) return;
    pastRef.current.push(base);
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    remember({ past: pastRef.current.length, future: 0 });
  }

  function restore(next: PlannerState) {
    planRef.current = next;
    setPlan(next);
    persist(next);
    setFabricNote(null);
    setHover(null);
  }

  function undo() {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(planRef.current);
    remember({ past: pastRef.current.length, future: futureRef.current.length });
    restore(prev);
  }

  function redo() {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(planRef.current);
    remember({ past: pastRef.current.length, future: futureRef.current.length });
    restore(next);
  }

  undoRef.current = undo;
  redoRef.current = redo;

  function applyLibrary(next: PlannerLibrary, nextPlan: PlannerState) {
    pastRef.current = [];
    futureRef.current = [];
    strokeBase.current = null;
    remember({ past: 0, future: 0 });
    setSelectedId(null);
    setSelectedPxeId(null);
    setTool(HAND);
    setOpenKind(null);
    setFabricNote(null);
    setHover(null);
    planRef.current = nextPlan;
    libRef.current = next;
    setPlan(nextPlan);
    setLibrary(next);
    if (readyRef.current) saveLibrary(next);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "Escape") {
        if (typing) {
          target?.blur();
          return;
        }
        if (libraryOpenRef.current) {
          setLibraryOpen(false);
          return;
        }
        if (editorRef.current) {
          setEditor(null);
          return;
        }
        setTool(HAND);
        setOpenKind(null);
        setSelectedId(null);
        setSelectedPxeId(null);
        return;
      }
      if (typing) return;
      const meta = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (meta && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoRef.current();
        else undoRef.current();
        return;
      }
      if (meta && key === "y") {
        event.preventDefault();
        redoRef.current();
        return;
      }
      if (meta && key === "d") {
        event.preventDefault();
        copyRef.current();
        return;
      }
      if (meta || event.altKey) return;
      if (key === "r") {
        rotateRef.current();
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && toolRef.current.mode === "hand" && (selectedIdRef.current || selectedPxeRef.current)) {
        event.preventDefault();
        removeSelRef.current();
        return;
      }
      if (key === "h") setTool(HAND);
      else if (key === "m") setTool({ mode: "move" });
      else if (key === "i") setTool({ mode: "eyedrop" });
      else if (key === "x") setTool((current) => (current.mode === "remove" ? HAND : { mode: "remove" }));
      else if ("12345".includes(event.key)) {
        const kind = KINDS[Number(event.key) - 1];
        if (!kind) return;
        if (kind.id === "network") {
          setOpenKind(null);
          setTool(HAND);
          setView((current) => (current === "network" ? "hall" : "network"));
          return;
        }
        setView("hall");
        setOpenKind((current) => (current === kind.id ? null : kind.id));
        setTool((current) => (current.mode === "place" && catalogItem(current.itemId, itemsRef.current)?.kind !== kind.id ? HAND : current));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const active = plan.halls.find((hall) => hall.id === plan.activeId) ?? plan.halls[0];
  useEffect(() => {
    if (document.activeElement !== colsRef.current) setColsField(String(active.cols));
    if (document.activeElement !== rowsRef.current) setRowsField(String(active.rows));
  }, [active.id, active.cols, active.rows]);
  const project = library.projects.find((entry) => entry.id === library.activeId) ?? library.projects[0];
  const hallRacks = useMemo(
    () => plan.racks.filter((rack) => rack.hallId === active.id),
    [plan.racks, active.id],
  );
  const items = useMemo(() => planCatalog(plan), [plan.catalog]);
  itemsRef.current = items;
  const itemById = (id: string) => catalogItem(id, items);
  const all = useMemo(() => totals(plan.racks, items), [plan.racks, items]);
  const cool = useMemo(() => coolingNeed(plan.racks, items), [plan.racks, items]);
  const here = useMemo(() => totals(hallRacks, items), [hallRacks, items]);
  const selected = plan.racks.find((rack) => rack.id === selectedId) ?? null;
  const selectedPxe = plan.pxes.find((pxe) => pxe.id === selectedPxeId) ?? null;
  const armed = tool.mode === "place" ? itemById(tool.itemId) : undefined;
  const leafItem = itemById("leaf");
  const spineItem = itemById("spine");
  const leafPorts = itemPorts(leafItem);
  const spinePorts = itemPorts(spineItem);

  useEffect(() => {
    if (document.activeElement !== leafPortsRef.current) setLeafPortsField(String(leafPorts));
    if (document.activeElement !== spinePortsRef.current) setSpinePortsField(String(spinePorts));
  }, [leafPorts, spinePorts]);

  const draftLeaf = draftPorts(leafPortsField, leafPorts);
  const draftSpine = draftPorts(spinePortsField, spinePorts);
  const fabricNow = useMemo(
    () => fabricStatus(plan, active.id, { leafPorts: draftLeaf, spinePorts: draftSpine }),
    [plan, active.id, draftLeaf, draftSpine],
  );
  const fabric = fabricNow.fabric;
  const endpoints = fabric.endpoints;
  const missing = fabricNow.missingLeaves + fabricNow.missingSpines;
  const switchLoad = useMemo(() => {
    const assigned = fabricLinks(plan, active.id);
    return new Map(assigned.load.map((row) => [row.id, row]));
  }, [plan, active.id]);

  function focusHall(hallId: string) {
    if (planRef.current.activeId === hallId) return;
    commit((current) => (current.activeId === hallId ? current : { ...current, activeId: hallId }), false);
  }

  function placeAt(cell: HallCell) {
    const armedTool = toolRef.current;
    if (armedTool.mode !== "place") return false;
    const { itemId, facing } = armedTool;
    const armedRole = itemRole(catalogItem(itemId, planCatalog(planRef.current)));
    if (armedRole === "leaf" || armedRole === "spine") return false;
    const hall = planRef.current.halls.find((row) => row.id === cell.hallId);
    if (!hall || cell.col < 0 || cell.row < 0 || cell.col >= hall.cols || cell.row >= hall.rows) return false;
    let placed = false;
    commit((current) => {
      const home = current.halls.find((row) => row.id === cell.hallId);
      if (!home || cell.col >= home.cols || cell.row >= home.rows) return current;
      const list = planCatalog(current);
      const role = itemRole(catalogItem(itemId, list));
      if (current.racks.some((rack) => rack.hallId === cell.hallId && rack.col === cell.col && rack.row === cell.row && itemRole(catalogItem(rack.itemId, list)) === role)) {
        return current.activeId === cell.hallId ? current : { ...current, activeId: cell.hallId };
      }
      placed = true;
      return {
        ...current,
        activeId: cell.hallId,
        seq: current.seq + 1,
        racks: [...current.racks, { id: `r${current.seq}`, hallId: cell.hallId, itemId, facing: rackFacing(facing), col: cell.col, row: cell.row }],
      };
    });
    return placed;
  }

  function removeAt(cell: HallCell) {
    const role = cell.role ?? "floor";
    const listNow = planCatalog(planRef.current);
    const exists = planRef.current.racks.some(
      (rack) => rack.hallId === cell.hallId && rack.col === cell.col && rack.row === cell.row && itemRole(catalogItem(rack.itemId, listNow)) === role,
    );
    if (!exists) {
      if (strokeBase.current) {
        commit((current) => (current.activeId === cell.hallId ? current : { ...current, activeId: cell.hallId }));
      } else focusHall(cell.hallId);
      return;
    }
    commit((current) => {
      const list = planCatalog(current);
      return {
        ...current,
        activeId: cell.hallId,
        racks: current.racks.filter(
          (rack) => !(rack.hallId === cell.hallId && rack.col === cell.col && rack.row === cell.row && itemRole(catalogItem(rack.itemId, list)) === role),
        ),
      };
    });
  }

  function moveRack(from: HallCell, to: HallCell) {
    const rack = planRef.current.racks.find((row) => row.hallId === from.hallId && row.col === from.col && row.row === from.row);
    if (!rack) return;
    setSelectedId(rack.id);
    const dest = planRef.current.halls.find((row) => row.id === to.hallId);
    if (!dest || to.col < 0 || to.row < 0 || to.col >= dest.cols || to.row >= dest.rows) return;
    if (from.hallId === to.hallId && from.col === to.col && from.row === to.row) {
      focusHall(to.hallId);
      return;
    }
    const movingRole = itemRole(catalogItem(rack.itemId, planCatalog(planRef.current)));
    commit((current) => {
      const home = current.halls.find((row) => row.id === to.hallId);
      if (!home || to.col >= home.cols || to.row >= home.rows) return current;
      const list = planCatalog(current);
      if (
        current.racks.some(
          (row) =>
            row.id !== rack.id &&
            row.hallId === to.hallId &&
            row.col === to.col &&
            row.row === to.row &&
            itemRole(catalogItem(row.itemId, list)) === movingRole,
        )
      ) {
        return current;
      }
      return {
        ...current,
        activeId: to.hallId,
        racks: current.racks.map((row) => (row.id === rack.id ? { ...row, hallId: to.hallId, col: to.col, row: to.row } : row)),
      };
    });
  }

  function selectCell(cell: HallCell | null) {
    setSelectedPxeId(null);
    if (!cell) {
      setSelectedId(null);
      return;
    }
    focusHall(cell.hallId);
    const role = cell.role ?? "floor";
    const list = planCatalog(planRef.current);
    const rack = planRef.current.racks.find(
      (row) => row.hallId === cell.hallId && row.col === cell.col && row.row === cell.row && itemRole(catalogItem(row.itemId, list)) === role,
    );
    setSelectedId(rack ? rack.id : null);
  }

  function eyedrop(cell: HallCell) {
    focusHall(cell.hallId);
    const role = cell.role ?? "floor";
    const list = planCatalog(planRef.current);
    const rack = planRef.current.racks.find(
      (row) => row.hallId === cell.hallId && row.col === cell.col && row.row === cell.row && itemRole(catalogItem(row.itemId, list)) === role,
    );
    if (!rack) return;
    const item = catalogItem(rack.itemId, list);
    if (!item) return;
    setOpenKind(item.kind);
    setTool({ mode: "place", itemId: rack.itemId, facing: rack.facing ?? 0 });
  }

  function aimRack(id: string, facing: RackFacing) {
    const rack = planRef.current.racks.find((row) => row.id === id);
    if (!rack || rackFacing(rack.facing) === facing) return;
    commit((current) => ({
      ...current,
      racks: current.racks.map((row) => (row.id === id ? { ...row, facing } : row)),
    }));
  }

  function rotateFacing() {
    const armedTool = toolRef.current;
    if (armedTool.mode === "place") {
      setTool({ ...armedTool, facing: rackFacing(armedTool.facing + 1) });
      return;
    }
    const id = selectedIdRef.current;
    if (!id) return;
    commit((current) => ({
      ...current,
      racks: current.racks.map((rack) => (rack.id === id ? { ...rack, facing: rackFacing((rack.facing ?? 0) + 1) } : rack)),
    }));
  }

  function copySelected() {
    const rack = planRef.current.racks.find((row) => row.id === selectedIdRef.current);
    if (!rack) return;
    const item = catalogItem(rack.itemId, planCatalog(planRef.current));
    if (!item) return;
    setOpenKind(item.kind);
    setTool({ mode: "place", itemId: rack.itemId, facing: rack.facing ?? 0 });
  }

  function removeSelected() {
    const pxeId = selectedPxeRef.current;
    if (pxeId) {
      commit((current) => removePxe(current, pxeId));
      setSelectedPxeId(null);
      return;
    }
    const id = selectedIdRef.current;
    if (!id) return;
    commit((current) => ({ ...current, racks: current.racks.filter((rack) => rack.id !== id) }));
    setSelectedId(null);
  }

  rotateRef.current = rotateFacing;
  copyRef.current = copySelected;
  removeSelRef.current = removeSelected;

  function duplicateHall() {
    commit((current) => copyHall(current, current.activeId));
    setSelectedId(null);
    setSelectedPxeId(null);
    setTool(HAND);
    setFabricNote(null);
  }

  function addHall() {
    commit((current) => {
      if (current.halls.length >= 16) return current;
      const id = `h${current.seq}`;
      return {
        ...current,
        seq: current.seq + 1,
        activeId: id,
        halls: [
          ...current.halls,
          { id, name: `Data hall ${current.halls.length + 1}`, cols: HALL_COLS, rows: HALL_ROWS, ...nextHallSpot(current.halls) },
        ],
      };
    });
    setTool(HAND);
    setSelectedId(null);
    setFabricNote(null);
  }

  function removeHall() {
    const current = planRef.current;
    if (current.halls.length < 2) return;
    const hall = current.halls.find((row) => row.id === current.activeId) ?? current.halls[0];
    const doomed = current.racks.filter((rack) => rack.hallId === hall.id).length;
    if (doomed > 0 && !window.confirm(`Remove ${hall.name} and its ${doomed} rack${doomed === 1 ? "" : "s"}?`)) return;
    commit((latest) => {
      if (latest.halls.length < 2) return latest;
      const target = latest.halls.find((row) => row.id === latest.activeId) ?? latest.halls[0];
      const halls = latest.halls.filter((row) => row.id !== target.id);
      return {
        ...latest,
        halls,
        activeId: halls[0].id,
        racks: latest.racks.filter((rack) => rack.hallId !== target.id),
        pxes: latest.pxes.filter((pxe) => pxe.hallId !== target.id),
      };
    });
    setSelectedId(null);
    setFabricNote(null);
  }

  function placePxe(hallId: string, row: number, end: PxeEnd) {
    commit((current) => attachPxe(current, hallId, row, end));
    const placed = planRef.current.pxes.find((pxe) => pxe.hallId === hallId && pxe.row === row);
    setSelectedPxeId(placed?.id ?? null);
    setSelectedId(null);
    setView("hall");
  }

  function selectPxe(id: string | null) {
    if (!id) {
      setSelectedPxeId(null);
      return;
    }
    const pxe = planRef.current.pxes.find((item) => item.id === id);
    if (!pxe) return;
    focusHall(pxe.hallId);
    setSelectedPxeId(id);
    setSelectedId(null);
  }

  function flipPxe(id: string) {
    commit((current) => ({
      ...current,
      pxes: current.pxes.map((pxe) => (pxe.id === id ? { ...pxe, end: pxe.end === "west" ? "east" : "west" } : pxe)),
    }));
  }

  function moveHall(hallId: string, x: number, z: number) {
    const halls = planRef.current.halls;
    const index = halls.findIndex((hall) => hall.id === hallId);
    if (index < 0) return;
    const origin = hallOrigins(halls)[index];
    const nextX = clampHallPos(x, origin.x);
    const nextZ = clampHallPos(z, origin.z);
    if (Math.abs(origin.x - nextX) < 0.01 && Math.abs(origin.z - nextZ) < 0.01) {
      focusHall(hallId);
      return;
    }
    commit((current) => ({
      ...current,
      activeId: hallId,
      halls: current.halls.map((hall) => (hall.id === hallId ? { ...hall, x: nextX, z: nextZ } : hall)),
    }));
  }

  function resizeHall(hallId: string, cols: number, rows: number) {
    const nextCols = clampHallCols(cols);
    const nextRows = clampHallRows(rows);
    const hall = planRef.current.halls.find((row) => row.id === hallId);
    if (!hall) return;
    if (hall.cols === nextCols && hall.rows === nextRows) {
      if (planRef.current.activeId !== hallId) focusHall(hallId);
      return;
    }
    commit((current) => {
      const row = current.halls.find((item) => item.id === hallId);
      if (!row) return current;
      const colsNow = clampHallCols(cols);
      const rowsNow = clampHallRows(rows);
      if (row.cols === colsNow && row.rows === rowsNow) return current;
      return {
        ...current,
        activeId: hallId,
        halls: current.halls.map((item) => (item.id === hallId ? { ...item, cols: colsNow, rows: rowsNow } : item)),
        racks: current.racks.filter((rack) => rack.hallId !== hallId || (rack.col < colsNow && rack.row < rowsNow)),
        pxes: current.pxes.filter((pxe) => pxe.hallId !== hallId || pxe.row < rowsNow),
      };
    });
  }

  function commitGrid() {
    const hall = planRef.current.halls.find((row) => row.id === planRef.current.activeId) ?? planRef.current.halls[0];
    const colsText = colsRef.current?.value.trim() ?? "";
    const rowsText = rowsRef.current?.value.trim() ?? "";
    const cols = Number(colsText);
    const rows = Number(rowsText);
    if (!colsText || !rowsText || !Number.isFinite(cols) || !Number.isFinite(rows)) {
      setColsField(String(hall.cols));
      setRowsField(String(hall.rows));
      return;
    }
    resizeHall(hall.id, cols, rows);
  }

  function renameHall(name: string) {
    const hallId = activeIdRef.current;
    commit(
      (current) => ({
        ...current,
        halls: current.halls.map((hall) => (hall.id === hallId ? { ...hall, name } : hall)),
      }),
      false,
    );
  }

  function addSwitch(role: "leaf" | "spine") {
    const next = addFabricSwitch(planRef.current, planRef.current.activeId, role);
    if (!next) {
      setFabricNote("No open tile for another switch.");
      return;
    }
    commit(() => next);
    setFabricNote(role === "leaf" ? "Added a leaf." : "Added a spine.");
  }

  function removeSwitch(role: "leaf" | "spine") {
    const next = removeFabricSwitch(planRef.current, planRef.current.activeId, role);
    if (!next) return;
    commit(() => next);
    setFabricNote(role === "leaf" ? "Removed a leaf." : "Removed a spine.");
  }

  function placeFabric() {
    const before = planRef.current;
    const aligned = alignFabric(before);
    if (samePlan(before, aligned)) {
      const status = fabricStatus(before, before.activeId);
      setFabricNote(
        status.missingLeaves + status.missingSpines > 0
          ? "No open tile left on that layer."
          : "Switches already follow the port map.",
      );
      return;
    }
    commit(() => aligned);
    setFabricNote(null);
  }

  function pickItem(item: CatalogItem) {
    setOpenKind(item.kind);
    setTool((current) => (current.mode === "place" && current.itemId === item.id ? HAND : { mode: "place", itemId: item.id, facing: 0 }));
  }

  function openEditor(item?: CatalogItem) {
    const kind = item?.kind ?? openKind ?? "compute";
    if (item) {
      setEditor({
        mode: "edit",
        id: item.id,
        kind: item.kind,
        name: item.name,
        detail: item.detail,
        ports: String(itemPorts(item) || 64),
        role: itemRole(item),
      });
      return;
    }
    setEditor({
      mode: "add",
      kind,
      name: "",
      detail: kind === "network" ? "Custom switch" : "Custom rack",
      ports: "64",
      role: kind === "network" ? "leaf" : "floor",
    });
  }

  function saveEditor() {
    const draft = editor;
    if (!draft) return;
    const name = draft.name.trim().slice(0, 32);
    if (!name) return;
    const detail = draft.detail.trim().slice(0, 80);
    const kind = draft.kind;
    const ports = kind === "network" ? clampPorts(Number(draft.ports)) : undefined;
    const role: RackRole = kind === "network" ? draft.role : "floor";
    commit((current) => {
      const list = planCatalog(current);
      if (draft.mode === "add") {
        if (list.length >= CATALOG.length + CUSTOM_RACK_MAX) return current;
        const id = `c${current.seq}`;
        return {
          ...current,
          seq: current.seq + 1,
          catalog: [...list, { id, kind, name, detail: detail || "Custom rack", ports, role }],
        };
      }
      if (!draft.id) return current;
      return {
        ...current,
        catalog: list.map((item) =>
          item.id === draft.id
            ? { ...item, name, detail: detail || item.detail, ports: item.kind === "network" ? ports : undefined, role: item.kind === "network" ? role : "floor" }
            : item,
        ),
      };
    });
    setEditor(null);
  }

  function deleteCustom(id: string) {
    if (CATALOG.some((item) => item.id === id)) return;
    commit((current) => ({
      ...current,
      catalog: planCatalog(current).filter((item) => item.id !== id),
      racks: current.racks.filter((rack) => rack.itemId !== id),
    }));
    setEditor(null);
    setTool(HAND);
    setSelectedId(null);
  }

  function commitSwitchPorts(id: "leaf" | "spine", text: string) {
    const item = catalogItem(id, planCatalog(planRef.current));
    const parsed = Number(text);
    if (!item || !text.trim() || !Number.isFinite(parsed)) {
      if (id === "leaf") setLeafPortsField(String(itemPorts(item)));
      else setSpinePortsField(String(itemPorts(item)));
      return;
    }
    const ports = clampPorts(parsed);
    if (id === "leaf") setLeafPortsField(String(ports));
    else setSpinePortsField(String(ports));
    commit((current) => ({
      ...current,
      catalog: planCatalog(current).map((row) => (row.id === id ? { ...row, ports } : row)),
    }));
  }

  function queuePortCommit(id: "leaf" | "spine", text: string) {
    const slot = id === "leaf" ? leafPortTimer : spinePortTimer;
    if (slot.current) window.clearTimeout(slot.current);
    slot.current = window.setTimeout(() => {
      slot.current = null;
      commitSwitchPorts(id, text);
    }, 200);
  }

  function flushPortCommit(id: "leaf" | "spine", text: string) {
    const slot = id === "leaf" ? leafPortTimer : spinePortTimer;
    if (slot.current) {
      window.clearTimeout(slot.current);
      slot.current = null;
    }
    commitSwitchPorts(id, text);
  }

  function renameProject(id: string, name: string) {
    const nextLib: PlannerLibrary = {
      ...libRef.current,
      projects: libRef.current.projects.map((entry) =>
        entry.id === id ? { ...entry, name: name.slice(0, 48), updatedAt: Date.now() } : entry,
      ),
    };
    libRef.current = nextLib;
    setLibrary(nextLib);
    if (readyRef.current) saveLibrary(nextLib);
  }

  function openProject(id: string) {
    const entry = libRef.current.projects.find((project) => project.id === id);
    if (!entry) return;
    if (entry.id !== libRef.current.activeId) applyLibrary({ ...libRef.current, activeId: id }, entry.plan);
    setLibraryOpen(false);
  }

  function newProject() {
    if (libRef.current.projects.length >= MAX_PROJECTS) return;
    const entry = {
      id: newProjectId(),
      name: projectFreshName(libRef.current.projects.map((project) => project.name)),
      updatedAt: Date.now(),
      plan: emptyPlanner(),
    };
    applyLibrary({ activeId: entry.id, projects: [...libRef.current.projects, entry] }, entry.plan);
    setLibraryOpen(false);
  }

  function duplicateProject(id: string) {
    const lib = libRef.current;
    if (lib.projects.length >= MAX_PROJECTS) return;
    const entry = lib.projects.find((project) => project.id === id);
    if (!entry) return;
    const copy = {
      id: newProjectId(),
      name: projectCopyName(entry.name, lib.projects.map((project) => project.name)),
      updatedAt: Date.now(),
      plan: structuredClone(entry.plan),
    };
    const next = { ...lib, projects: [...lib.projects, copy] };
    libRef.current = next;
    setLibrary(next);
    if (readyRef.current) saveLibrary(next);
  }

  function deleteProject(id: string) {
    const lib = libRef.current;
    const entry = lib.projects.find((project) => project.id === id);
    if (!entry) return;
    const only = lib.projects.length === 1;
    const ok = window.confirm(
      only
        ? `Delete ${entry.name}? A new empty layout will take its place.`
        : `Delete ${entry.name}? The layout is removed from this browser.`,
    );
    if (!ok) return;
    const deletingActive = lib.activeId === id || lib.projects.length === 1;
    let projects = lib.projects.filter((project) => project.id !== id);
    let activeId = lib.activeId;
    if (!projects.length) {
      const fresh = { id: newProjectId(), name: "Untitled layout", updatedAt: Date.now(), plan: emptyPlanner() };
      projects = [fresh];
      activeId = fresh.id;
    } else if (activeId === id) {
      activeId = projects[0].id;
    }
    const next = { activeId, projects };
    const nextPlan = next.projects.find((project) => project.id === activeId)?.plan ?? emptyPlanner();
    if (!deletingActive) {
      libRef.current = next;
      setLibrary(next);
      if (readyRef.current) saveLibrary(next);
      return;
    }
    applyLibrary(next, nextPlan);
  }

  const catalog = items.filter((item) => item.kind === openKind);
  const hoverRack = hover
    ? plan.racks.find(
        (rack) =>
          rack.hallId === hover.hallId &&
          rack.col === hover.col &&
          rack.row === hover.row &&
          itemRole(itemById(rack.itemId)) === (hover.role ?? itemRole(itemById(rack.itemId))),
      )
    : undefined;
  const hoverItem = hoverRack ? itemById(hoverRack.itemId) : undefined;
  const hoverHall = hover ? plan.halls.find((hall) => hall.id === hover.hallId) : undefined;
  const hoverLabel = hover
    ? plan.halls.length > 1 && hoverHall
      ? `${hoverHall.name} ${cellName(hover.col, hover.row)}`
      : cellName(hover.col, hover.row)
    : null;
  const status = (() => {
    if (tool.mode === "place" && armed) {
      const placed = unitName(armed);
      if (!hoverLabel) return `Place ${placed}. Drag a straight line. R rotates. Esc puts the tool away.`;
      if (hoverRack) return `${hoverLabel} already has a rack.`;
      return `Place ${placed} on ${hoverLabel}. +${RACK_KW} kW. Drag a straight line. R rotates.`;
    }
    if (tool.mode === "remove") {
      if (hoverItem && hoverLabel) return `Remove ${unitName(hoverItem)} from ${hoverLabel}. −${RACK_KW} kW.`;
      return "Click or drag across racks to remove them.";
    }
    if (tool.mode === "move") {
      if (hoverItem && hoverLabel) return `Drag ${unitName(hoverItem)} off ${hoverLabel} onto an empty tile.`;
      return "Drag a rack onto an empty tile.";
    }
    if (tool.mode === "hall") return "Drag a data hall. Drop it where you want it on the floor. Arrow keys nudge it.";
    if (tool.mode === "pxe") {
      if (hover) return `Daisy-chain row ${rowLabel(hover.row)} to a PXE server. The side you click is the end it sits on.`;
      return "Click a row. One PXE server daisy-chains the racks on that row.";
    }
    if (tool.mode === "eyedrop") {
      if (hoverItem) return `Pick ${unitName(hoverItem)} and place more of them.`;
      return "Click a rack to use it as the build tool.";
    }
    if (selected) {
      const item = itemById(selected.itemId);
      const hall = plan.halls.find((row) => row.id === selected.hallId);
      const where = plan.halls.length > 1 && hall ? `${hall.name} ${cellName(selected.col, selected.row)}` : cellName(selected.col, selected.row);
      return `${item ? unitName(item) : "Rack"} on ${where}. Move the mouse to turn the front. Arrow keys nudge it.`;
    }
    return "Click a rack to select it. Scroll zooms. Right-drag pans. Shift+right-drag orbits freely. Hold Q or E to turn. Drag the hall name to move the hall. Drag a gold corner to resize.";
  })();

  return (
    <div className="planner">
      <header className="planner-head">
        <div>
          <h1 className="page-title">Planner</h1>
          <p className="page-sub">Build every data hall on one floor. Drag a hall to move it. A PXE server daisy-chains one row. Network shows each row wired to its leaf and spine. Every rack is {RACK_KW} kW.</p>
          <div className="planner-views">
            <div role="tablist" aria-label="Planner view">
              <button type="button" role="tab" aria-selected={view === "hall"} onClick={() => setView("hall")}>
                Hall
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "network"}
                onClick={() => {
                  setOpenKind(null);
                  setTool(HAND);
                  setView("network");
                }}
              >
                Network
                {fabricNow.alert ? <i className="planner-view-dot" /> : null}
              </button>
            </div>
            <button
              type="button"
              aria-pressed={showNetwork}
              onClick={() => setShowNetwork((current) => !current)}
            >
              {showNetwork ? "Hide 3D network" : "Show 3D network"}
            </button>
          </div>
        </div>
        <div className="planner-project">
          <span>Project</span>
          <input
            aria-label="Project name"
            value={project.name}
            maxLength={48}
            disabled={!ready}
            onChange={(event) => renameProject(project.id, event.target.value)}
            onBlur={() => {
              if (!project.name.trim()) renameProject(project.id, "Untitled layout");
            }}
          />
          <button type="button" className="planner-add" onClick={() => setLibraryOpen(true)}>
            Projects
          </button>
        </div>
        <div className="planner-halls">
          {plan.halls.map((hall) =>
            hall.id === active.id ? (
              <input
                key={hall.id}
                className="planner-name"
                aria-label="Data hall name"
                value={hall.name}
                maxLength={40}
                onChange={(event) => renameHall(event.target.value)}
                onBlur={() => {
                  if (!hall.name.trim()) renameHall(`Data hall ${plan.halls.findIndex((row) => row.id === hall.id) + 1}`);
                }}
              />
            ) : (
              <button
                key={hall.id}
                type="button"
                className="planner-hall"
                onClick={() => {
                  setFabricNote(null);
                  setSelectedId(null);
                  setSelectedPxeId(null);
                  commit((current) => ({ ...current, activeId: hall.id }), false);
                }}
              >
                {hall.name}
              </button>
            ),
          )}
          <span className="planner-size">
            <label>
              Columns
              <input
                ref={colsRef}
                type="number"
                min={HALL_COLS_MIN}
                max={HALL_COLS_MAX}
                aria-label="Data hall columns"
                value={colsField}
                onChange={(event) => setColsField(event.target.value)}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  beginStroke();
                }}
                onPointerUp={() => {
                  commitGrid();
                  endStroke();
                }}
                onBlur={() => {
                  commitGrid();
                  endStroke();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </label>
            <label>
              Rows
              <input
                ref={rowsRef}
                type="number"
                min={HALL_ROWS_MIN}
                max={HALL_ROWS_MAX}
                aria-label="Data hall rows"
                value={rowsField}
                onChange={(event) => setRowsField(event.target.value)}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  beginStroke();
                }}
                onPointerUp={() => {
                  commitGrid();
                  endStroke();
                }}
                onBlur={() => {
                  commitGrid();
                  endStroke();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </label>
          </span>
          <button type="button" className="planner-add" onClick={addHall} disabled={plan.halls.length >= 16}>
            Add data hall
          </button>
          <button
            type="button"
            className="planner-add"
            onClick={duplicateHall}
            disabled={plan.halls.length >= 16}
            title="Copy this hall, its racks, and its PXE links"
          >
            Copy hall
          </button>
          <button type="button" className="planner-remove" onClick={removeHall} disabled={plan.halls.length < 2}>
            Remove hall
          </button>
          <button
            type="button"
            className="planner-add"
            aria-pressed={tool.mode === "hall"}
            onClick={() => setTool((current) => (current.mode === "hall" ? HAND : { mode: "hall" }))}
          >
            Move hall
          </button>
        </div>
      </header>

      <div className="planner-stage">
        {view === "network" ? (
          <div className="planner-view planner-network">
            {fabricNow.alert ? (
              <div className="planner-alert" role="alert">
                <b>Add switches</b>
                <span>{fabricNow.alert}</span>
                <button type="button" onClick={placeFabric}>
                  Place switches
                </button>
              </div>
            ) : null}
            <PlannerNetwork halls={plan.halls} racks={plan.racks} items={items} activeId={active.id} />
          </div>
        ) : (
        <PlannerHall
          halls={plan.halls}
          activeId={active.id}
          racks={plan.racks}
          items={items}
          tool={tool}
          selectedId={selected?.id ?? null}
          onStrokeStart={beginStroke}
          onStrokeEnd={endStroke}
          onPlace={placeAt}
          onRemove={removeAt}
          onSelect={selectCell}
          onEyedrop={eyedrop}
          onMove={moveRack}
          onHover={setHover}
          onResize={resizeHall}
          onMoveHall={moveHall}
          pxes={plan.pxes}
          selectedPxeId={selectedPxe?.id ?? null}
          onPlacePxe={placePxe}
          onSelectPxe={selectPxe}
          onRemovePxe={(id) => {
            commit((current) => removePxe(current, id));
            if (selectedPxeRef.current === id) setSelectedPxeId(null);
          }}
          showNetwork={showNetwork}
          onAim={aimRack}
          simLive={simLive}
        >
          <PlannerSimHud
            halls={plan.halls}
            racks={plan.racks}
            pxes={plan.pxes}
            items={items}
            power={simPower}
            job={simJob}
            fault={simFault}
            coolingMet={cool.met}
            bootGen={bootGen}
            rate={simRate}
            rateRef={simRateRef}
            simLive={simLive}
            onPower={setSimPower}
            onBoot={() => {
              setSimPower("up");
              setBootGen((n) => n + 1);
            }}
            onRate={setSimRate}
            onJob={setSimJob}
            onFault={setSimFault}
          />
          {selected && itemById(selected.itemId) ? (
            <div className="planner-select">
              <b>{unitName(itemById(selected.itemId)!)}</b>
              <span>{layerName(itemRole(itemById(selected.itemId)))}</span>
              <span>
                {plan.halls.length > 1 ? `${plan.halls.find((hall) => hall.id === selected.hallId)?.name ?? ""} ` : ""}
                {cellName(selected.col, selected.row)} · {RACK_KW} kW
              </span>
              <button type="button" onClick={rotateFacing}>
                Rotate
              </button>
              <button type="button" onClick={() => setTool({ mode: "move" })}>
                Move
              </button>
              <button type="button" onClick={copySelected}>
                Copy
              </button>
              <button type="button" onClick={removeSelected}>
                Remove
              </button>
            </div>
          ) : selectedPxe ? (
            <div className="planner-select">
              <b>{selectedPxe.name}</b>
              <span>
                Row {rowLabel(selectedPxe.row)} · {selectedPxe.end === "west" ? "West" : "East"} end ·{" "}
                {daisyRacks(plan.racks, items, selectedPxe).length} racks
              </span>
              <button type="button" onClick={() => flipPxe(selectedPxe.id)}>
                Flip end
              </button>
              <button type="button" onClick={removeSelected}>
                Remove
              </button>
            </div>
          ) : null}
        </PlannerHall>
        )}

        <aside className="planner-cost" aria-live="polite">
          <p className="planner-cost-kicker">Cost</p>
          <p className="planner-cost-total">{formatPlannerMw(all.kw)}</p>
          <p className="planner-cost-sub">
            {all.count} rack{all.count === 1 ? "" : "s"} · {RACK_KW} kW each
          </p>
          <ul className="planner-breakdown">
            {KINDS.map((kind) => (
              <li key={kind.id}>
                <i className="planner-swatch" data-kind={kind.id} />
                <span>{kind.label}</span>
                <b>
                  {all.byKind[kind.id]} · {formatPlannerKw(all.byKind[kind.id] * RACK_KW)}
                </b>
              </li>
            ))}
          </ul>
          <div className="planner-fabric">
            <p className="planner-cost-kicker">Liquid cooling</p>
            <p className="planner-fabric-line">GB300 NVL72 · {cool.supplyC}°C facility water</p>
            {cool.compute === 0 ? (
              <p className="planner-cost-sub">Compute racks draw the liquid loop. Place a CDU to feed them.</p>
            ) : (
              <>
                <p className="planner-cost-sub">
                  {cool.compute} compute · {Math.round(cool.liquidKw)} kW to water · {Math.round(cool.lpm)} L/min
                </p>
                <p className="planner-cost-sub">
                  {cool.perRackLpm} L/min and {cool.psi} psi each. 90% liquid, 10% air. Lenovo facility-water table.
                </p>
                <p className="planner-cost-sub">
                  CDU {cool.cdus} of {cool.cduNeed} · {cool.cduKw} kW in-rack
                  {cool.met ? "" : " still needed"}
                </p>
              </>
            )}
          </div>
          <div className="planner-fabric">
            <p className="planner-cost-kicker">PXE</p>
            <p className="planner-cost-sub">One server daisy-chains the racks on one row. Leaf and spine stay on their own network.</p>
            <div className="planner-fabric-actions">
              <button
                type="button"
                className="planner-add"
                aria-pressed={tool.mode === "pxe"}
                onClick={() => {
                  setView("hall");
                  setOpenKind(null);
                  setTool((current) => (current.mode === "pxe" ? HAND : { mode: "pxe" }));
                }}
              >
                Add PXE
              </button>
            </div>
            {plan.pxes.some((pxe) => pxe.hallId === active.id) ? (
              <table className="planner-switch-table" aria-label="PXE servers">
                <thead>
                  <tr>
                    <th scope="col">PXE</th>
                    <th scope="col">Row</th>
                    <th scope="col">End</th>
                    <th scope="col">Racks</th>
                    <th scope="col">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.pxes
                    .filter((pxe) => pxe.hallId === active.id)
                    .sort((a, b) => a.row - b.row || a.name.localeCompare(b.name))
                    .map((pxe) => {
                      const chain = daisyRacks(plan.racks, items, pxe);
                      const order = chain.map((rack) => cellName(rack.col, rack.row)).join(" → ");
                      return (
                        <tr key={pxe.id} data-selected={pxe.id === selectedPxe?.id ? "true" : undefined}>
                          <th scope="row">
                            <button type="button" onClick={() => selectPxe(pxe.id)}>
                              {pxe.name}
                            </button>
                          </th>
                          <td>{rowLabel(pxe.row)}</td>
                          <td>{pxe.end === "west" ? "West" : "East"}</td>
                          <td title={order || "No racks on this row"}>{chain.length}</td>
                          <td>
                            <button type="button" aria-label={`Remove ${pxe.name}`} onClick={() => {
                              commit((current) => removePxe(current, pxe.id));
                              if (selectedPxeRef.current === pxe.id) setSelectedPxeId(null);
                            }}>
                              Remove
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            ) : (
              <p className="planner-cost-sub">No PXE server on this hall.</p>
            )}
          </div>
          <div className="planner-fabric">
            <p className="planner-cost-kicker">Spine-leaf</p>
            <div className="planner-ports">
              <label>
                Leaf ports
                <input
                  ref={leafPortsRef}
                  type="number"
                  min={PORTS_MIN}
                  max={PORTS_MAX}
                  aria-label="Leaf ports"
                  value={leafPortsField}
                  onChange={(event) => {
                    const text = event.target.value;
                    setLeafPortsField(text);
                    const parsed = Number(text);
                    if (text.trim() && Number.isFinite(parsed) && parsed >= PORTS_MIN && parsed <= PORTS_MAX) {
                      queuePortCommit("leaf", text);
                    }
                  }}
                  onBlur={() => {
                    flushPortCommit("leaf", leafPortsRef.current?.value ?? leafPortsField);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
              </label>
              <label>
                Spine ports
                <input
                  ref={spinePortsRef}
                  type="number"
                  min={PORTS_MIN}
                  max={PORTS_MAX}
                  aria-label="Spine ports"
                  value={spinePortsField}
                  onChange={(event) => {
                    const text = event.target.value;
                    setSpinePortsField(text);
                    const parsed = Number(text);
                    if (text.trim() && Number.isFinite(parsed) && parsed >= PORTS_MIN && parsed <= PORTS_MAX) {
                      queuePortCommit("spine", text);
                    }
                  }}
                  onBlur={() => {
                    flushPortCommit("spine", spinePortsRef.current?.value ?? spinePortsField);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
              </label>
            </div>
            {endpoints === 0 ? (
              <p className="planner-cost-sub">Place compute or storage racks. Leaf and spine switches follow the port counts.</p>
            ) : (
              <>
                <p className="planner-fabric-line">
                  Recommended minimum · {fabric.leaves} leaf switch{fabric.leaves === 1 ? "" : "es"} at {fabric.leafPorts} ports ·{" "}
                  {fabric.spines === 0
                    ? "no spine"
                    : `${fabric.spines} spine switch${fabric.spines === 1 ? "" : "es"} at ${fabric.spinePorts} ports`}
                  {fabricNow.haveLeaves !== fabric.leaves || fabricNow.haveSpines !== fabric.spines
                    ? ` · placed ${fabricNow.haveLeaves} / ${fabricNow.haveSpines}`
                    : ""}
                </p>
                <p className="planner-cost-sub">
                  {fabric.fits
                    ? fabric.spines === 0
                      ? `That leaf uses ${fabric.leafDownUsed} of its ${fabric.leafPorts} ports, ${RACK_UPLINKS} per rack.`
                      : `A full leaf uses ${fabric.leafDown} ports for ${fabric.racksPerLeaf} racks and ${fabric.leafUp} uplink${fabric.leafUp === 1 ? "" : "s"}, ${fabric.leafDown + fabric.leafUp} of its ${fabric.leafPorts}. A spine uses at most ${fabric.spinePortsUsed} of its ${fabric.spinePorts}.`
                    : "These port counts cannot connect every rack. Raise the leaf or spine port count."}
                </p>
              </>
            )}
            <SwitchStepper
              label="Leaf"
              racks={hallRacks.filter((rack) => itemRole(itemById(rack.itemId)) === "leaf")}
              load={switchLoad}
              onAdd={() => addSwitch("leaf")}
              onRemove={() => removeSwitch("leaf")}
            />
            <SwitchStepper
              label="Spine"
              racks={hallRacks.filter((rack) => itemRole(itemById(rack.itemId)) === "spine")}
              load={switchLoad}
              onAdd={() => addSwitch("spine")}
              onRemove={() => removeSwitch("spine")}
            />
            <div className="planner-fabric-actions">
              <button type="button" className="planner-add" onClick={placeFabric} disabled={endpoints === 0}>
                {endpoints === 0 ? "Need racks first" : missing === 0 ? "Use minimum" : `Place ${missing} switch${missing === 1 ? "" : "es"}`}
              </button>
            </div>
            {fabricNote ? <p className="planner-cost-sub">{fabricNote}</p> : null}
          </div>
          <p className="planner-hall-line">
            <b>This hall</b>
            {active.name} · {active.cols}×{active.rows} · {here.count} rack{here.count === 1 ? "" : "s"} · {formatPlannerKw(here.kw)}
          </p>
        </aside>
      </div>

      <footer className="planner-dock">
        {editor ? (
          <form
            className="planner-editor"
            onSubmit={(event) => {
              event.preventDefault();
              saveEditor();
            }}
          >
            <label>
              Name
              <input
                name="rack-name"
                aria-label="Rack name"
                value={editor.name}
                maxLength={32}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              />
            </label>
            <label>
              Detail
              <input
                name="rack-detail"
                aria-label="Rack detail"
                value={editor.detail}
                maxLength={80}
                onChange={(event) => setEditor({ ...editor, detail: event.target.value })}
              />
            </label>
            {editor.kind === "network" ? (
              <>
                <label>
                  Ports
                  <input
                    name="rack-ports"
                    aria-label="Switch ports"
                    type="number"
                    min={PORTS_MIN}
                    max={PORTS_MAX}
                    value={editor.ports}
                    onChange={(event) => setEditor({ ...editor, ports: event.target.value })}
                  />
                </label>
                <label>
                  Layer
                  <select
                    aria-label="Network layer"
                    value={editor.role}
                    onChange={(event) => setEditor({ ...editor, role: event.target.value as RackRole })}
                  >
                    <option value="spine">Spine layer</option>
                    <option value="leaf">Leaf layer</option>
                    <option value="floor">On the floor</option>
                  </select>
                </label>
              </>
            ) : null}
            <button type="submit" className="planner-add">
              Save rack
            </button>
            <button type="button" className="planner-remove" onClick={() => setEditor(null)}>
              Cancel
            </button>
            {editor.mode === "edit" && editor.id && !CATALOG.some((item) => item.id === editor.id) ? (
              <button type="button" className="planner-remove" onClick={() => editor.id && deleteCustom(editor.id)}>
                Delete rack
              </button>
            ) : null}
          </form>
        ) : null}
        {openKind ? (
          <div className="planner-catalog" role="listbox" aria-label={`${openKind} racks`}>
            {catalog.map((item) => (
              <div
                key={item.id}
                className="planner-item"
                role="option"
                aria-selected={armed?.id === item.id}
                data-active={armed?.id === item.id ? "true" : undefined}
              >
                <button type="button" className="planner-item-main" onClick={() => pickItem(item)}>
                  <span
                    className="planner-model"
                    data-kind={item.kind}
                    data-role={itemRole(item)}
                    data-item={item.id}
                    style={{ "--model": modelHex(item) } as CSSProperties}
                    aria-hidden="true"
                  >
                    <i />
                  </span>
                  <b>{unitName(item)}</b>
                  <small>
                    {item.kind === "network"
                      ? `${itemPorts(item)} ports · ${itemRole(item) === "floor" ? layerName(itemRole(item)) : `one switch · ${layerName(itemRole(item))}`}`
                      : item.detail}
                  </small>
                  <span>{RACK_KW} kW</span>
                </button>
                <button type="button" className="planner-item-edit" onClick={() => openEditor(item)}>
                  Edit
                </button>
              </div>
            ))}
            <button
              type="button"
              className="planner-item planner-item-add"
              onClick={() => openEditor()}
              disabled={items.length >= CATALOG.length + CUSTOM_RACK_MAX}
            >
              Add rack
            </button>
          </div>
        ) : null}
        <div className="planner-bar">
          <div className="planner-funds">
            <span>Cost</span>
            <b>{formatPlannerMw(all.kw)}</b>
          </div>
          <div className="planner-cats">
            <button
              type="button"
              className="planner-cat"
              title="Select (H)"
              aria-pressed={tool.mode === "hand"}
              data-active={tool.mode === "hand" ? "true" : undefined}
              onClick={() => {
                setTool(HAND);
                setOpenKind(null);
              }}
            >
              Select
            </button>
            {KINDS.map((kind) => (
              <button
                key={kind.id}
                type="button"
                className="planner-cat"
                title={`${kind.label} (${KINDS.indexOf(kind) + 1})`}
                aria-pressed={kind.id === "network" ? view === "network" : openKind === kind.id}
                data-active={kind.id === "network" ? (view === "network" ? "true" : undefined) : openKind === kind.id ? "true" : undefined}
                onClick={() => {
                  if (kind.id === "network") {
                    setOpenKind(null);
                    setTool(HAND);
                    setView((current) => (current === "network" ? "hall" : "network"));
                    return;
                  }
                  setView("hall");
                  setOpenKind((current) => (current === kind.id ? null : kind.id));
                  setTool((current) => (current.mode === "place" && catalogItem(current.itemId, itemsRef.current)?.kind !== kind.id ? HAND : current));
                }}
              >
                <i className="planner-swatch" data-kind={kind.id} />
                {kind.label}
              </button>
            ))}
            <button
              type="button"
              className="planner-cat"
              title="Pick (I)"
              aria-pressed={tool.mode === "eyedrop"}
              data-active={tool.mode === "eyedrop" ? "true" : undefined}
              onClick={() => setTool((current) => (current.mode === "eyedrop" ? HAND : { mode: "eyedrop" }))}
            >
              Pick
            </button>
            <button
              type="button"
              className="planner-cat"
              title="Move (M)"
              aria-pressed={tool.mode === "move"}
              data-active={tool.mode === "move" ? "true" : undefined}
              onClick={() => setTool((current) => (current.mode === "move" ? HAND : { mode: "move" }))}
            >
              Move
            </button>
            <button
              type="button"
              className="planner-bulldoze"
              title="Remove (X)"
              aria-pressed={tool.mode === "remove"}
              data-active={tool.mode === "remove" ? "true" : undefined}
              onClick={() => setTool((current) => (current.mode === "remove" ? HAND : { mode: "remove" }))}
            >
              Remove
            </button>
            <button type="button" className="planner-cat" onClick={undo} disabled={hist.past === 0}>
              Undo
            </button>
            <button type="button" className="planner-cat" onClick={redo} disabled={hist.future === 0}>
              Redo
            </button>
          </div>
          <p className="planner-status">{status}</p>
        </div>
      </footer>
      {libraryOpen ? (
        <PlannerProjects
          library={library}
          max={MAX_PROJECTS}
          onOpen={openProject}
          onRename={renameProject}
          onNew={newProject}
          onDuplicate={duplicateProject}
          onDelete={deleteProject}
          onClose={() => setLibraryOpen(false)}
        />
      ) : null}
    </div>
  );
}

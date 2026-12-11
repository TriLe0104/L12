"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import * as THREE from "three";

import { fabricWires } from "@/lib/fabricPlan";
import type { SimFrame } from "@/lib/hallSim";
import { createWebGLRenderer, releaseRenderer } from "@/lib/webglRenderer";
import {
  HALL_COLS_MAX,
  HALL_PITCH_X,
  HALL_PITCH_Z,
  HALL_ROWS_MAX,
  KIND_COLOR,
  catalogItem,
  cellName,
  clampHallCols,
  clampHallPos,
  clampHallRows,
  daisyRacks,
  hallOrigins,
  itemRole,
  pxeAnchor,
  rowLabel,
  type CatalogItem,
  type Hall,
  type HallCell,
  type PlacedRack,
  type PlannerState,
  type PxeEnd,
  type PxeServer,
  type RackFacing,
  type RackKind,
  type RackRole,
} from "@/lib/planner";

export type HallTool =
  | { mode: "hand" }
  | { mode: "place"; itemId: string; facing: number }
  | { mode: "move" }
  | { mode: "eyedrop" }
  | { mode: "remove" }
  | { mode: "hall" }
  | { mode: "pxe" };

const PITCH_X = HALL_PITCH_X;
const PITCH_Z = HALL_PITCH_Z;
const TILE_HALF_X = 0.61;
const TILE_HALF_Z = 0.51;
const MAX_HALLS = 16;
const MAX_TILES = MAX_HALLS * HALL_COLS_MAX * HALL_ROWS_MAX;

function instanceCap(needed: number, floor: number) {
  let cap = Math.max(1, floor);
  while (cap < needed) cap *= 2;
  return Math.min(MAX_TILES, Math.max(cap, needed));
}
const CELL_HIT = 0.85;
const CORNER_HIT = 0.62;
const SPIN_RATE = 2.4;
const TAP_TURN = 0.42;
const RACK_PICK_PX = 52;
const ORBIT_DIST = 25;
const TILT_MIN = 0.28;
const TILT_MAX = 1.2;
const LOOK_Y = 1.8;

const RACK_W = 0.72;
const RACK_D = 0.84;
const LEAF_DECK = 2.5;
const SPINE_DECK = 4.55;
const SWITCH_H = 0.46;

const KIND_HEIGHT: Record<RackKind, number> = {
  compute: 2.2,
  storage: 2.05,
  network: 1.9,
  cooling: 2.0,
  power: 1.85,
};
function rackHeight(role: RackRole, kind: RackKind) {
  if (role === "leaf" || role === "spine") return SWITCH_H;
  return KIND_HEIGHT[kind];
}
function bodyFit(role: RackRole) {
  if (role === "leaf" || role === "spine") return { x: 1.14, z: 0.36 };
  return { x: 1, z: 1 };
}
function chassisColor(item: CatalogItem) {
  const role = itemRole(item);
  if (role === "leaf") return 0x0e7490;
  if (role === "spine") return 0x3730a3;
  return KIND_COLOR[item.kind];
}

function scaleHex(hex: number, scale: number) {
  const r = Math.round(((hex >> 16) & 255) * scale);
  const g = Math.round(((hex >> 8) & 255) * scale);
  const b = Math.round((hex & 255) * scale);
  return (r << 16) | (g << 8) | b;
}
function deckY(role: RackRole) {
  if (role === "leaf") return LEAF_DECK;
  if (role === "spine") return SPINE_DECK;
  return 0;
}

type HallBox = Hall & { originX: number; originZ: number };

type Props = {
  halls: Hall[];
  activeId: string;
  racks: PlacedRack[];
  items: CatalogItem[];
  tool: HallTool;
  selectedId: string | null;
  onStrokeStart: () => void;
  onStrokeEnd: () => void;
  onPlace: (cell: HallCell) => boolean;
  onRemove: (cell: HallCell) => void;
  onSelect: (cell: HallCell | null) => void;
  onEyedrop: (cell: HallCell) => void;
  onMove: (from: HallCell, to: HallCell) => void;
  onHover: (cell: HallCell | null) => void;
  onResize: (hallId: string, cols: number, rows: number) => void;
  onMoveHall: (hallId: string, x: number, z: number) => void;
  pxes: PxeServer[];
  selectedPxeId: string | null;
  onPlacePxe: (hallId: string, row: number, end: PxeEnd) => void;
  onSelectPxe: (id: string | null) => void;
  onRemovePxe: (id: string) => void;
  showNetwork: boolean;
  onAim: (id: string, facing: RackFacing) => void;
  /** Live sim snapshot. The HUD writes this without re-rendering the hall. */
  simLive: RefObject<SimFrame | null>;
  children?: ReactNode;
};

function layoutHalls(halls: Hall[]): HallBox[] {
  const origins = hallOrigins(halls);
  return halls.slice(0, MAX_HALLS).map((hall, index) => {
    const cols = clampHallCols(hall.cols);
    const rows = clampHallRows(hall.rows);
    return { ...hall, cols, rows, originX: origins[index].x, originZ: origins[index].z };
  });
}

function cellOrigin(box: HallBox, col: number, row: number, target: THREE.Vector3, y = 0) {
  target.set(box.originX + col * PITCH_X, y, box.originZ + row * PITCH_Z);
}

function roundPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function labelTexture(text: string, ink: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 256, 96);
    let size = 54;
    ctx.font = `700 ${size}px sans-serif`;
    while (size > 28 && ctx.measureText(text).width > 236) {
      size -= 4;
      ctx.font = `700 ${size}px sans-serif`;
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(12, 10, 8, 0.82)";
    ctx.strokeText(text, 128, 50);
    ctx.fillStyle = ink;
    ctx.fillText(text, 128, 50);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function signTexture(text: string, border: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 168;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 512, 168);
    roundPath(ctx, 14, 24, 484, 120, 34);
    ctx.shadowColor = "rgba(12, 10, 8, 0.55)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = "#fff6ea";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 22;
    ctx.strokeStyle = "#1a140f";
    ctx.stroke();
    ctx.lineWidth = 12;
    ctx.strokeStyle = border;
    ctx.stroke();
    ctx.fillStyle = "#1a140f";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let size = 68;
    ctx.font = `700 ${size}px sans-serif`;
    while (size > 30 && ctx.measureText(text).width > 420) {
      size -= 4;
      ctx.font = `700 ${size}px sans-serif`;
    }
    ctx.fillText(text, 256, 86);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function floorMarkTexture(text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 80;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 128, 80);
    ctx.fillStyle = "rgba(42, 34, 28, 0.8)";
    ctx.font = "700 62px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 64, 42);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function floorTexture(dark: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = dark ? "#2c2826" : "#ece7e2";
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.02)" : "rgba(90, 30, 36, 0.035)";
    ctx.lineWidth = 1;
    for (let line = 8; line < 128; line += 16) {
      ctx.beginPath();
      ctx.moveTo(line, 0);
      ctx.lineTo(line, 128);
      ctx.moveTo(0, line);
      ctx.lineTo(128, line);
      ctx.stroke();
    }
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(90, 30, 36, 0.08)";
    for (let line = 0; line <= 128; line += 64) {
      ctx.beginPath();
      ctx.moveTo(line, 0);
      ctx.lineTo(line, 128);
      ctx.moveTo(0, line);
      ctx.lineTo(128, line);
      ctx.stroke();
    }
    ctx.fillStyle = dark ? "rgba(255,255,255,0.04)" : "rgba(90, 30, 36, 0.05)";
    for (let y = 16; y < 128; y += 32) {
      for (let x = 16; x < 128; x += 32) ctx.fillRect(x, y, 2, 2);
    }
    ctx.strokeStyle = dark ? "rgba(0,0,0,0.45)" : "rgba(70, 40, 32, 0.14)";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

function readTheme() {
  const theme = document.documentElement.getAttribute("data-theme");
  const dark = theme !== "christmas" && theme !== "scc";
  const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
  return { dark, paper: paper || (dark ? "#111111" : "#f4f7fb") };
}

export default function PlannerHall({
  halls,
  activeId,
  racks,
  items,
  tool,
  selectedId,
  onStrokeStart,
  onStrokeEnd,
  onPlace,
  onRemove,
  onSelect,
  onEyedrop,
  onMove,
  onHover,
  onResize,
  onMoveHall,
  pxes,
  selectedPxeId,
  onPlacePxe,
  onSelectPxe,
  onRemovePxe,
  showNetwork,
  onAim,
  simLive,
  children,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const hallsRef = useRef(halls);
  const activeRef = useRef(activeId);
  const racksRef = useRef(racks);
  const itemsRef = useRef(items);
  const toolRef = useRef(tool);
  const selectedRef = useRef(selectedId);
  const strokeStartRef = useRef(onStrokeStart);
  const strokeEndRef = useRef(onStrokeEnd);
  const placeRef = useRef(onPlace);
  const removeRef = useRef(onRemove);
  const selectRef = useRef(onSelect);
  const eyedropRef = useRef(onEyedrop);
  const moveRef = useRef(onMove);
  const hoverRef = useRef(onHover);
  const resizeRef = useRef(onResize);
  const moveHallRef = useRef(onMoveHall);
  const pxesRef = useRef(pxes);
  const selectedPxeRef = useRef(selectedPxeId);
  const placePxeRef = useRef(onPlacePxe);
  const selectPxeRef = useRef(onSelectPxe);
  const removePxeRef = useRef(onRemovePxe);
  const networkRef = useRef(showNetwork);
  const aimRef = useRef(onAim);
  const simLiveRef = useRef(simLive);
  const [hallBoot, setHallBoot] = useState(0);
  const [hallReady, setHallReady] = useState(true);
  hallsRef.current = halls;
  activeRef.current = activeId;
  racksRef.current = racks;
  itemsRef.current = items;
  toolRef.current = tool;
  selectedRef.current = selectedId;
  strokeStartRef.current = onStrokeStart;
  strokeEndRef.current = onStrokeEnd;
  placeRef.current = onPlace;
  removeRef.current = onRemove;
  selectRef.current = onSelect;
  eyedropRef.current = onEyedrop;
  moveRef.current = onMove;
  hoverRef.current = onHover;
  resizeRef.current = onResize;
  moveHallRef.current = onMoveHall;
  pxesRef.current = pxes;
  selectedPxeRef.current = selectedPxeId;
  placePxeRef.current = onPlacePxe;
  selectPxeRef.current = onSelectPxe;
  removePxeRef.current = onRemovePxe;
  networkRef.current = showNetwork;
  aimRef.current = onAim;
  simLiveRef.current = simLive;

  const pokeRef = useRef<() => void>(() => {});
  useEffect(() => {
    pokeRef.current();
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-10, 10, 8, -8, -4000, 8000);
    const dpr = window.devicePixelRatio || 1;
    const renderer = createWebGLRenderer({ antialias: dpr < 1.5 });
    if (!renderer) {
      if (hallBoot < 1) {
        const timer = window.setTimeout(() => setHallBoot(1), 120);
        return () => window.clearTimeout(timer);
      }
      setHallReady(false);
      return;
    }
    setHallReady(true);
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    host.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xfff6ea, 0xb7aea3, 0.92);
    const key = new THREE.DirectionalLight(0xfff4e8, 1.08);
    key.position.set(14, 26, 10);
    const fill = new THREE.DirectionalLight(0xc5d4e8, 0.42);
    fill.position.set(-18, 14, -10);
    scene.add(hemi, key, fill);

    const opening = layoutHalls(hallsRef.current)[0];
    const center = new THREE.Vector3(
      (opening?.originX ?? 0) + Math.max(0, (opening?.cols ?? 12) - 1) * PITCH_X * 0.5,
      LOOK_Y,
      (opening?.originZ ?? 0) + Math.max(0, (opening?.rows ?? 6) - 1) * PITCH_Z * 0.5,
    );
    const target = center.clone();

    const floorDark = floorTexture(true);
    const floorLight = floorTexture(false);
    const groundGeo = new THREE.BoxGeometry(1, 0.16, 1);
    const groundMat = new THREE.MeshLambertMaterial({ map: floorDark, color: 0xffffff });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = -0.58;
    ground.raycast = () => {};
    const skirtGeo = new THREE.BoxGeometry(1, 0.2, 1);
    const skirtMat = new THREE.MeshLambertMaterial({ color: 0x564f48 });
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.position.y = -0.7;
    skirt.raycast = () => {};
    scene.add(skirt, ground);

    const slabGeo = new THREE.BoxGeometry(1, 0.5, 1);
    const slabs: THREE.Mesh[] = [];
    const slabMats: THREE.MeshLambertMaterial[] = [];
    for (let i = 0; i < MAX_HALLS; i += 1) {
      const mat = new THREE.MeshLambertMaterial({ color: 0x8d8680 });
      const mesh = new THREE.Mesh(slabGeo, mat);
      mesh.visible = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      slabs.push(mesh);
      slabMats.push(mat);
    }

    const tileGeo = new THREE.BoxGeometry(1.22, 0.1, 1.02);
    const tileMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    let tiles = new THREE.InstancedMesh(tileGeo, tileMat, 1024);
    tiles.count = 0;
    tiles.frustumCulled = false;
    tiles.raycast = () => {};
    scene.add(tiles);
    const tileDummy = new THREE.Object3D();
    const lampDummy = new THREE.Object3D();
    const glowDummy = new THREE.Object3D();
    const scratch = new THREE.Color();

    const cornerGeo = new THREE.BoxGeometry(0.38, 0.38, 0.38);
    const corners: THREE.Mesh[] = [];
    const cornerMats: THREE.MeshLambertMaterial[] = [];
    for (let i = 0; i < MAX_HALLS; i += 1) {
      const mat = new THREE.MeshLambertMaterial({ color: 0xe8a317 });
      const mesh = new THREE.Mesh(cornerGeo, mat);
      mesh.visible = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      corners.push(mesh);
      cornerMats.push(mat);
    }

    const highlight = new THREE.Mesh(
      new THREE.BoxGeometry(1.26, 0.04, 1.06),
      new THREE.MeshBasicMaterial({ color: 0xc81e2b, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    highlight.visible = false;
    highlight.raycast = () => {};
    scene.add(highlight);

    const ghost = new THREE.Mesh(
      new THREE.BoxGeometry(RACK_W, 1, RACK_D),
      new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    ghost.visible = false;
    ghost.raycast = () => {};
    scene.add(ghost);
    const ghostMark = new THREE.Mesh(
      new THREE.PlaneGeometry(RACK_W * 0.9, 0.96),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        toneMapped: false,
        alphaTest: 0.15,
      }),
    );
    ghostMark.position.set(0, 0, RACK_D / 2 + 0.02);
    ghostMark.raycast = () => {};
    ghost.add(ghostMark);

    const rackGeo = new THREE.BoxGeometry(RACK_W, 1, RACK_D);
    const faceGeo = new THREE.PlaneGeometry(RACK_W * 0.9, 1);

    const selectRing = new THREE.Mesh(
      new THREE.BoxGeometry(1.32, 0.05, 1.12),
      new THREE.MeshBasicMaterial({ color: 0xe8a317, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    selectRing.visible = false;
    selectRing.raycast = () => {};
    scene.add(selectRing);

    const textures: THREE.Texture[] = [];
    let requestFrame = () => {};
    const loadStencil = (url: string) => {
      const tex = new THREE.TextureLoader().load(url, () => requestFrame());
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      textures.push(tex);
      return tex;
    };
    const computeMap = loadStencil("/racks/gb300-stencil-cutout.png");
    const storageMap = loadStencil("/racks/rack-storage.jpg");
    const netMap = loadStencil("/racks/rack-network.jpg");
    const switchMap = loadStencil("/racks/switch-single.jpg");
    const powerMap = loadStencil("/racks/rack-power.jpg");
    const coolMap = loadStencil("/racks/rack-cooling.jpg");
    const stencilFor = (item: CatalogItem) => {
      const role = itemRole(item);
      if (role === "leaf" || role === "spine") return switchMap;
      if (item.kind === "storage") return storageMap;
      if (item.kind === "power") return powerMap;
      if (item.kind === "cooling") return coolMap;
      if (item.kind === "network") return netMap;
      return computeMap;
    };
    const rackMeshes = new Map<string, THREE.InstancedMesh>();
    const faceMeshes = new Map<string, THREE.InstancedMesh>();

    const deckGeo = new THREE.BoxGeometry(1, 0.035, 1);
    const leafDeckMat = new THREE.MeshLambertMaterial({
      color: 0x8ee7e0,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    const spineDeckMat = new THREE.MeshLambertMaterial({
      color: 0xc5cdf8,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    const leafDecks: THREE.Mesh[] = [];
    const spineDecks: THREE.Mesh[] = [];
    for (let i = 0; i < MAX_HALLS; i += 1) {
      const leaf = new THREE.Mesh(deckGeo, leafDeckMat);
      const spine = new THREE.Mesh(deckGeo, spineDeckMat);
      leaf.visible = false;
      spine.visible = false;
      leaf.raycast = () => {};
      spine.raycast = () => {};
      scene.add(leaf, spine);
      leafDecks.push(leaf);
      spineDecks.push(spine);
    }

    const NET_MAX = MAX_TILES * 8;
    const netPos = new Float32Array(NET_MAX * 6);
    const netGeo = new THREE.BufferGeometry();
    netGeo.setAttribute("position", new THREE.BufferAttribute(netPos, 3));
    netGeo.setDrawRange(0, 0);
    const netMat = new THREE.LineBasicMaterial({
      color: 0x146e68,
      transparent: true,
      opacity: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const netGrid = new THREE.LineSegments(netGeo, netMat);
    netGrid.frustumCulled = false;
    netGrid.raycast = () => {};
    scene.add(netGrid);

    const ownedMats: THREE.Material[] = [];
    const labelMats = new Map<string, THREE.SpriteMaterial>();
    const flatMats = new Map<string, THREE.MeshBasicMaterial>();
    const nameMats = new Map<string, THREE.SpriteMaterial>();
    const labelPool: THREE.Sprite[] = [];
    const flatPool: THREE.Mesh[] = [];
    const flatGeo = new THREE.PlaneGeometry(0.72, 0.42);
    const namePool: THREE.Sprite[] = [];
    let themeDark = true;
    let worldKey = "";

    const makeLabel = (text: string, ink: string) => {
      const tex = labelTexture(text, ink);
      textures.push(tex);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      ownedMats.push(mat);
      return mat;
    };
    const makeSign = (text: string, border: string) => {
      const tex = signTexture(text, border);
      textures.push(tex);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      ownedMats.push(mat);
      return mat;
    };
    const makeFlat = (text: string) => {
      const tex = floorMarkTexture(text);
      textures.push(tex);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      ownedMats.push(mat);
      return mat;
    };
    const blankLabel = makeLabel("·", "#ffffff");
    labelMats.set("·", blankLabel);
    for (let i = 0; i < MAX_HALLS; i += 1) {
      const sprite = new THREE.Sprite(blankLabel);
      sprite.visible = false;
      sprite.raycast = () => {};
      scene.add(sprite);
      namePool.push(sprite);
    }

    let liftedKey = "";
    let draft: { hallId: string; cols: number; rows: number } | null = null;
    let posDraft: { hallId: string; x: number; z: number } | null = null;

    const findItem = (id: string) => catalogItem(id, itemsRef.current) ?? catalogItem(id);
    const roleKey = (rack: PlacedRack) => `${rack.hallId}:${itemRole(findItem(rack.itemId))}:${rack.col}:${rack.row}`;
    const placeMesh = (mesh: THREE.InstancedMesh) => {
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      return mesh;
    };
    const swapInstance = (prev: THREE.InstancedMesh, next: THREE.InstancedMesh, disposeMat: boolean) => {
      const parent = prev.parent;
      if (parent) {
        const index = parent.children.indexOf(prev);
        parent.remove(prev);
        parent.add(next);
        if (index >= 0) {
          const at = parent.children.indexOf(next);
          if (at >= 0) parent.children.splice(at, 1);
          parent.children.splice(Math.min(index, parent.children.length), 0, next);
        }
      } else {
        scene.add(next);
      }
      prev.dispose();
      if (disposeMat) {
        const mat = prev.material;
        if (Array.isArray(mat)) mat.forEach((entry) => entry.dispose());
        else mat.dispose();
      }
    };
    const makeBody = (cap: number) =>
      placeMesh(new THREE.InstancedMesh(rackGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), cap));
    const makeFace = (item: CatalogItem, cap: number) => {
      const map = stencilFor(item);
      return placeMesh(
        new THREE.InstancedMesh(
          faceGeo,
          new THREE.MeshBasicMaterial({
            map,
            color: 0xffffff,
            depthWrite: true,
            toneMapped: false,
            alphaTest: map === computeMap ? 0.15 : 0,
          }),
          cap,
        ),
      );
    };
    const ensureRackMesh = (item: CatalogItem, needed: number) => {
      let mesh = rackMeshes.get(item.id);
      if (!mesh) {
        mesh = makeBody(instanceCap(Math.max(needed, 1), 128));
        rackMeshes.set(item.id, mesh);
      } else if (needed > mesh.instanceMatrix.count) {
        const fresh = makeBody(instanceCap(needed, mesh.instanceMatrix.count));
        swapInstance(mesh, fresh, true);
        mesh = fresh;
        rackMeshes.set(item.id, mesh);
      }
      let face = faceMeshes.get(item.id);
      if (!face) {
        face = makeFace(item, mesh.instanceMatrix.count);
        faceMeshes.set(item.id, face);
      } else if (needed > face.instanceMatrix.count) {
        const fresh = makeFace(item, instanceCap(needed, face.instanceMatrix.count));
        swapInstance(face, fresh, true);
        faceMeshes.set(item.id, fresh);
      }
      return mesh;
    };
    const labelForText = (text: string) => {
      let mat = labelMats.get(text);
      if (!mat) {
        mat = makeLabel(text, "#ffffff");
        labelMats.set(text, mat);
      }
      return mat;
    };

    const shownHalls = () => {
      const list = hallsRef.current;
      if (!draft && !posDraft) return list;
      return list.map((hall) => {
        const grid = draft?.hallId === hall.id ? { cols: draft.cols, rows: draft.rows } : null;
        const pos = posDraft?.hallId === hall.id ? { x: posDraft.x, z: posDraft.z } : null;
        if (!grid && !pos) return hall;
        return { ...hall, ...(grid ?? {}), ...(pos ?? {}) };
      });
    };

    const clearDraftIfCaughtUp = () => {
      if (!draft) return;
      const hall = hallsRef.current.find((row) => row.id === draft?.hallId);
      if (hall && hall.cols === draft.cols && hall.rows === draft.rows) draft = null;
    };

    const clearPosIfCaughtUp = () => {
      if (!posDraft || movingHall) return;
      const halls = hallsRef.current;
      const index = halls.findIndex((row) => row.id === posDraft?.hallId);
      if (index < 0) {
        posDraft = null;
        return;
      }
      const origin = hallOrigins(halls)[index];
      if (Math.abs(origin.x - posDraft.x) < 0.01 && Math.abs(origin.z - posDraft.z) < 0.01) posDraft = null;
    };

    const frontOffset = (facing: number, distance: number) => {
      const theta = facing * (Math.PI / 2);
      return { x: distance * Math.sin(theta), z: distance * Math.cos(theta), theta };
    };

    const cableMax = 16000;
    const cablePos = new Float32Array(cableMax * 2 * 3);
    const cableGeo = new THREE.BufferGeometry();
    cableGeo.setAttribute("position", new THREE.BufferAttribute(cablePos, 3));
    cableGeo.setDrawRange(0, 0);
    const cables = new THREE.LineSegments(cableGeo, new THREE.LineBasicMaterial({ color: 0x0891b2 }));
    cables.frustumCulled = false;
    cables.raycast = () => {};
    scene.add(cables);
    const daisyMax = 4096;
    const daisyPos = new Float32Array(daisyMax * 2 * 3);
    const daisyGeo = new THREE.BufferGeometry();
    daisyGeo.setAttribute("position", new THREE.BufferAttribute(daisyPos, 3));
    daisyGeo.setDrawRange(0, 0);
    const daisies = new THREE.LineSegments(daisyGeo, new THREE.LineBasicMaterial({ color: 0xd97706 }));
    daisies.frustumCulled = false;
    daisies.raycast = () => {};
    scene.add(daisies);
    const pxeGeo = new THREE.BoxGeometry(0.62, 0.78, 0.5);
    const pxeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    let pxeMesh = new THREE.InstancedMesh(pxeGeo, pxeMat, 8);
    pxeMesh.count = 0;
    pxeMesh.frustumCulled = false;
    pxeMesh.raycast = () => {};
    scene.add(pxeMesh);
    const pxeLabels: THREE.Sprite[] = [];
    const lampGeo = new THREE.BoxGeometry(0.52, 0.12, 0.05);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    let lamps = new THREE.InstancedMesh(lampGeo, lampMat, 128);
    lamps.count = 0;
    lamps.frustumCulled = false;
    lamps.raycast = () => {};
    scene.add(lamps);
    const glowGeo = new THREE.BoxGeometry(0.62, 0.07, 0.52);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
    });
    let glows = new THREE.InstancedMesh(glowGeo, glowMat, 128);
    glows.count = 0;
    glows.frustumCulled = false;
    glows.raycast = () => {};
    glows.renderOrder = 3;
    scene.add(glows);
    let bodySlots: { itemId: string; id: string; index: number; hallId: string }[] = [];
    let lampCount = 0;
    let lampOwners: string[] = [];
    let glowCount = 0;
    let glowOwners: string[] = [];
    let liveBoxes: HallBox[] = [];

    let sawHalls: typeof hallsRef.current | null = null;
    let sawRacks: typeof racksRef.current | null = null;
    let sawItems: typeof itemsRef.current | null = null;
    let sawActive = "";
    let sawNet = false;
    let sawDark = false;
    let sawLift = "";
    let sawPxes: PxeServer[] | null = null;
    const syncWorld = () => {
      clearDraftIfCaughtUp();
      clearPosIfCaughtUp();
      if (
        worldKey &&
        !draft &&
        !posDraft &&
        sawHalls === hallsRef.current &&
        sawRacks === racksRef.current &&
        sawItems === itemsRef.current &&
        sawActive === activeRef.current &&
        sawNet === networkRef.current &&
        sawDark === themeDark &&
        sawLift === liftedKey &&
        sawPxes === pxesRef.current
      ) {
        return;
      }
      const boxes = layoutHalls(shownHalls());
      const byId = new Map(boxes.map((box) => [box.id, box]));
      const active = activeRef.current;
      const showNet = networkRef.current;
      let sig = themeDark ? "d" : "l";
      sig += showNet ? "|net" : "|hall";
      sig += `@${active}|${liftedKey}|${draft ? `${draft.hallId}:${draft.cols}x${draft.rows}` : ""}`;
      sig += posDraft ? `|move:${posDraft.hallId}:${posDraft.x}:${posDraft.z}` : "";
      for (const pxe of pxesRef.current) sig += `^${pxe.id}:${pxe.hallId}:${pxe.row}:${pxe.end}:${pxe.name}`;
      for (const item of itemsRef.current) sig += `~${item.id}:${item.name}:${item.kind}:${item.role ?? ""}:${item.ports ?? ""}`;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const box of boxes) {
        const x0 = box.originX - 1.6;
        const x1 = box.originX + Math.max(0, box.cols - 1) * PITCH_X + 1.6;
        const z0 = box.originZ - 1.4;
        const z1 = box.originZ + Math.max(0, box.rows - 1) * PITCH_Z + 2.2;
        minX = Math.min(minX, x0);
        maxX = Math.max(maxX, x1);
        minZ = Math.min(minZ, z0);
        maxZ = Math.max(maxZ, z1);
        sig += `|${box.id}:${box.name}:${box.cols}x${box.rows}@${box.originX.toFixed(2)},${box.originZ.toFixed(2)}`;
      }
      for (const rack of racksRef.current) {
        sig += `;${rack.id}:${rack.hallId}:${rack.col}:${rack.row}:${rack.itemId}:${rack.facing ?? 0}`;
      }
      if (sig === worldKey) {
        sawHalls = hallsRef.current;
        sawRacks = racksRef.current;
        sawItems = itemsRef.current;
        sawActive = activeRef.current;
        sawNet = networkRef.current;
        sawDark = themeDark;
        sawLift = liftedKey;
        sawPxes = pxesRef.current;
        return;
      }
      worldKey = sig;
      sawHalls = hallsRef.current;
      sawRacks = racksRef.current;
      sawItems = itemsRef.current;
      sawActive = activeRef.current;
      sawNet = networkRef.current;
      sawDark = themeDark;
      sawLift = liftedKey;
      sawPxes = pxesRef.current;
      if (boxes.length) {
        const pad = 26;
        ground.visible = true;
        skirt.visible = true;
        ground.scale.set(Math.max(72, maxX - minX + pad * 2), 1, Math.max(56, maxZ - minZ + pad * 2));
        ground.position.set((minX + maxX) / 2, -0.58, (minZ + maxZ) / 2);
        const floorMap = themeDark ? floorDark : floorLight;
        if (groundMat.map !== floorMap) {
          groundMat.map = floorMap;
          groundMat.needsUpdate = true;
        }
        floorMap.repeat.set(ground.scale.x / 8, ground.scale.z / 8);
        // One tile is 8 world units. offset = meshCenter/8 keeps a world point on the same tile
        // when the pad recenters: u' = (world - center) / 8 + center/8.
        floorMap.offset.set(ground.position.x / 8, ground.position.z / 8);
        skirt.scale.set(ground.scale.x + 1.6, 1, ground.scale.z + 1.6);
        skirt.position.set(ground.position.x, -0.7, ground.position.z);
        skirtMat.color.setHex(themeDark ? 0x564f48 : 0xb7aea3);
      } else {
        ground.visible = false;
        skirt.visible = false;
      }

      let tileNeed = 0;
      for (const box of boxes) tileNeed += box.rows * box.cols;
      tileNeed = Math.min(MAX_TILES, tileNeed);
      if (tileNeed > tiles.instanceMatrix.count) {
        const fresh = new THREE.InstancedMesh(tileGeo, tileMat, instanceCap(tileNeed, 1024));
        fresh.frustumCulled = false;
        fresh.raycast = () => {};
        swapInstance(tiles, fresh, false);
        tiles = fresh;
      }
      let tileIndex = 0;
      boxes.forEach((box, hallIndex) => {
        const hallW = Math.max(0, box.cols - 1) * PITCH_X;
        const hallD = Math.max(0, box.rows - 1) * PITCH_Z;
        const slab = slabs[hallIndex];
        const slabMat = slabMats[hallIndex];
        if (slab && slabMat) {
          slab.visible = true;
          slab.scale.set(Math.max(2.2, hallW + 1.9), 1, Math.max(2, hallD + 1.7));
          slab.position.set(box.originX + hallW / 2, box.id === active ? -0.22 : -0.32, box.originZ + hallD / 2);
          slabMat.color.setHex(box.id === active ? 0xc81e2b : 0x6e2a34);
        }
        const corner = corners[hallIndex];
        const cornerMat = cornerMats[hallIndex];
        if (corner && cornerMat) {
          corner.visible = true;
          corner.position.set(
            box.originX + (box.cols - 1) * PITCH_X + TILE_HALF_X,
            0.28,
            box.originZ + (box.rows - 1) * PITCH_Z + TILE_HALF_Z,
          );
          cornerMat.color.setHex(box.id === active ? 0xe8a317 : 0x6b5424);
          corner.scale.setScalar(box.id === active ? 1.15 : 0.85);
        }
        const leafDeck = leafDecks[hallIndex];
        const spineDeck = spineDecks[hallIndex];
        if (leafDeck && spineDeck) {
          leafDeck.visible = showNet;
          spineDeck.visible = showNet;
          leafDeck.scale.set(hallW + 1.22, 1, hallD + 1.02);
          spineDeck.scale.set(hallW + 1.22, 1, hallD + 1.02);
          leafDeck.position.set(box.originX + hallW / 2, LEAF_DECK, box.originZ + hallD / 2);
          spineDeck.position.set(box.originX + hallW / 2, SPINE_DECK, box.originZ + hallD / 2);
        }
        for (let row = 0; row < box.rows; row += 1) {
          for (let col = 0; col < box.cols; col += 1) {
            if (tileIndex >= MAX_TILES) break;
            cellOrigin(box, col, row, tileDummy.position, 0.05);
            tileDummy.scale.set((HALL_PITCH_X - 0.07) / 1.22, 1, (HALL_PITCH_Z - 0.07) / 1.02);
            tileDummy.rotation.set(0, 0, 0);
            tileDummy.updateMatrix();
            tiles.setMatrixAt(tileIndex, tileDummy.matrix);
            tiles.setColorAt(tileIndex, scratch.setHex(box.id === active ? 0xf7f4f2 : 0xe7e0db));
            tileIndex += 1;
          }
        }
        const name = namePool[hallIndex];
        if (name) {
          const on = box.id === active;
          const key = `${on ? "on" : "off"}|${box.name}`;
          let mat = nameMats.get(key);
          if (!mat) {
            mat = makeSign(box.name, on ? "#e8a317" : "#3a3128");
            nameMats.set(key, mat);
          }
          name.material = mat;
          const width = Math.min(5.6, Math.max(3.2, 1.7 + box.name.length * 0.16));
          const span = on ? width * 1.14 : width;
          name.scale.set(span, span * (168 / 512), 1);
          name.position.set(box.originX + hallW / 2, 0.42, box.originZ + hallD + 4.6);
          name.renderOrder = 4;
          name.visible = true;
        }
      });
      leafDeckMat.opacity = showNet ? 0.12 : 0;
      spineDeckMat.opacity = showNet ? 0.08 : 0;
      for (let i = boxes.length; i < MAX_HALLS; i += 1) {
        slabs[i].visible = false;
        corners[i].visible = false;
        namePool[i].visible = false;
        leafDecks[i].visible = false;
        spineDecks[i].visible = false;
      }
      tiles.count = tileIndex;
      tiles.instanceMatrix.needsUpdate = true;
      if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;

      let axisIndex = 0;
      const takeAxis = (text: string, x: number, z: number) => {
        let mesh = flatPool[axisIndex];
        if (!mesh) {
          mesh = new THREE.Mesh(flatGeo, flatMats.get(text) ?? makeFlat(text));
          mesh.rotation.x = -Math.PI / 2;
          mesh.raycast = () => {};
          scene.add(mesh);
          flatPool.push(mesh);
        }
        let mat = flatMats.get(text);
        if (!mat) {
          mat = makeFlat(text);
          flatMats.set(text, mat);
        }
        mesh.material = mat;
        mesh.position.set(x, 0.07, z);
        mesh.renderOrder = 2;
        mesh.visible = true;
        axisIndex += 1;
      };
      for (const box of boxes) {
        for (let row = 0; row < box.rows; row += 1) {
          takeAxis(rowLabel(row), box.originX - 1.15, box.originZ + row * PITCH_Z);
        }
        for (let col = 0; col < box.cols; col += 1) {
          takeAxis(String(col + 1), box.originX + col * PITCH_X, box.originZ - 1.02);
        }
      }
      for (let i = axisIndex; i < flatPool.length; i += 1) flatPool[i].visible = false;

      bodySlots = [];
      lampCount = 0;
      lampOwners = [];
      glowCount = 0;
      glowOwners = [];
      liveBoxes = boxes;
      const list = racksRef.current.filter((rack) => {
        const box = byId.get(rack.hallId);
        const role = itemRole(findItem(rack.itemId));
        if (!showNet && (role === "leaf" || role === "spine")) return false;
        return !!box && rack.col >= 0 && rack.row >= 0 && rack.col < box.cols && rack.row < box.rows;
      });
      const drawn = list.filter((rack) => roleKey(rack) !== liftedKey);
      const ledNeed = drawn.length * 3;
      if (ledNeed > lamps.instanceMatrix.count) {
        const fresh = new THREE.InstancedMesh(lampGeo, lampMat, instanceCap(ledNeed, lamps.instanceMatrix.count));
        fresh.count = 0;
        fresh.frustumCulled = false;
        fresh.raycast = () => {};
        swapInstance(lamps, fresh, false);
        lamps = fresh;
      }
      if (drawn.length > glows.instanceMatrix.count) {
        const fresh = new THREE.InstancedMesh(glowGeo, glowMat, instanceCap(drawn.length, glows.instanceMatrix.count));
        fresh.count = 0;
        fresh.frustumCulled = false;
        fresh.raycast = () => {};
        fresh.renderOrder = 3;
        swapInstance(glows, fresh, false);
        glows = fresh;
      }
      const grouped = new Map<string, PlacedRack[]>();
      for (const rack of drawn) {
        const rows = grouped.get(rack.itemId);
        if (rows) rows.push(rack);
        else grouped.set(rack.itemId, [rack]);
      }
      const liveItems = new Set(itemsRef.current.map((item) => item.id));
      for (const [id, mesh] of rackMeshes) {
        if (!liveItems.has(id)) {
          mesh.count = 0;
          mesh.visible = false;
          const face = faceMeshes.get(id);
          if (face) {
            face.count = 0;
            face.visible = false;
          }
        }
      }
      for (const item of itemsRef.current) {
        const rows = grouped.get(item.id) ?? [];
        if (!rows.length) {
          const idle = rackMeshes.get(item.id);
          if (idle) {
            idle.count = 0;
            idle.visible = false;
          }
          const idleFace = faceMeshes.get(item.id);
          if (idleFace) {
            idleFace.count = 0;
            idleFace.visible = false;
          }
          continue;
        }
        const mesh = ensureRackMesh(item, rows.length);
        const face = faceMeshes.get(item.id);
        const role = itemRole(item);
        const height = rackHeight(role, item.kind);
        const meshMat = mesh.material as THREE.MeshLambertMaterial;
        meshMat.color.setHex(0xffffff);
        mesh.count = rows.length;
        mesh.visible = rows.length > 0;
        if (face) {
          face.count = rows.length;
          face.visible = rows.length > 0;
        }
        rows.forEach((rack, index) => {
          const box = byId.get(rack.hallId);
          if (!box) return;
          const facing = rack.facing ?? 0;
          const fit = bodyFit(role);
          const y = deckY(role) + height / 2;
          cellOrigin(box, rack.col, rack.row, tileDummy.position, y);
          tileDummy.scale.set(fit.x, height, fit.z);
          tileDummy.rotation.set(0, facing * (Math.PI / 2), 0);
          tileDummy.updateMatrix();
          mesh.setMatrixAt(index, tileDummy.matrix);
          const dim = rack.hallId !== active;
          const body = chassisColor(item);
          scratch.setHex(dim ? scaleHex(body, 0.55) : body);
          mesh.setColorAt(index, scratch);
          bodySlots.push({ itemId: item.id, id: rack.id, index, hallId: rack.hallId });
          const lampFront = frontOffset(facing, (RACK_D * fit.z) / 2 + 0.08);
          for (let led = 0; led < 3; led += 1) {
            lampDummy.position.set(
              tileDummy.position.x + lampFront.x,
              tileDummy.position.y + height * (0.34 - led * 0.2),
              tileDummy.position.z + lampFront.z,
            );
            lampDummy.scale.set(1, 1, 1);
            lampDummy.rotation.set(0, lampFront.theta, 0);
            lampDummy.updateMatrix();
            if (lampCount < lamps.instanceMatrix.count) lamps.setMatrixAt(lampCount, lampDummy.matrix);
            lampOwners.push(rack.id);
            lampCount += 1;
          }
          if (glowCount < glows.instanceMatrix.count) {
            glowDummy.position.set(tileDummy.position.x, tileDummy.position.y + height / 2 + 0.05, tileDummy.position.z);
            glowDummy.scale.set(fit.x, 1, fit.z);
            glowDummy.rotation.set(0, lampFront.theta, 0);
            glowDummy.updateMatrix();
            glows.setMatrixAt(glowCount, glowDummy.matrix);
            glowOwners.push(rack.id);
            glowCount += 1;
          }
          if (!face) return;
          const front = frontOffset(facing, (RACK_D * fit.z) / 2 + 0.02);
          tileDummy.position.x += front.x;
          tileDummy.position.z += front.z;
          tileDummy.scale.set(fit.x, height * 0.92, 1);
          tileDummy.rotation.set(0, front.theta, 0);
          tileDummy.updateMatrix();
          face.setMatrixAt(index, tileDummy.matrix);
          scratch.setHex(0xffffff);
          face.setColorAt(index, scratch);
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        if (face) {
          face.instanceMatrix.needsUpdate = true;
          if (face.instanceColor) face.instanceColor.needsUpdate = true;
        }
      }
      lamps.count = lampCount;
      lamps.visible = lampCount > 0;
      lamps.instanceMatrix.needsUpdate = true;
      glows.count = glowCount;
      glows.instanceMatrix.needsUpdate = true;
      glows.visible = false;

      const labeled = list.filter((rack) => roleKey(rack) !== liftedKey);
      while (labelPool.length < labeled.length) {
        const sprite = new THREE.Sprite(blankLabel);
        sprite.scale.set(0.95, 0.36, 1);
        sprite.raycast = () => {};
        sprite.visible = false;
        scene.add(sprite);
        labelPool.push(sprite);
      }
      labelPool.forEach((sprite, index) => {
        const rack = labeled[index];
        const item = rack ? findItem(rack.itemId) : undefined;
        const box = rack ? byId.get(rack.hallId) : undefined;
        if (!rack || !item || !box || rack.col >= box.cols || rack.row >= box.rows) {
          sprite.visible = false;
          return;
        }
        const role = itemRole(item);
        sprite.material = labelForText(cellName(rack.col, rack.row));
        sprite.renderOrder = 1;
        sprite.scale.set(0.95, 0.36, 1);
        sprite.visible = true;
        const height = rackHeight(role, item.kind);
        cellOrigin(box, rack.col, rack.row, sprite.position, deckY(role) + height + 0.22);
      });

      let cableCount = 0;
      if (showNet) {
        const wirePlan: PlannerState = {
          halls: hallsRef.current,
          racks: racksRef.current,
          pxes: pxesRef.current,
          seq: 1,
          activeId: active,
          catalog: itemsRef.current,
        };
        const rackById = new Map(racksRef.current.map((rack) => [rack.id, rack]));
        const writeVert = (x: number, y: number, z: number) => {
          const offset = cableCount * 3;
          cablePos[offset] = x;
          cablePos[offset + 1] = y;
          cablePos[offset + 2] = z;
          cableCount += 1;
        };
        let full = false;
        for (const box of boxes) {
          if (full) break;
          for (const wire of fabricWires(wirePlan, box.id)) {
            if (cableCount + 2 > cablePos.length / 3) {
              full = true;
              break;
            }
            const from = rackById.get(wire.fromId);
            const to = rackById.get(wire.toId);
            if (!from || !to || from.hallId !== box.id || to.hallId !== box.id) continue;
            const fromItem = findItem(from.itemId);
            const toItem = findItem(to.itemId);
            if (!fromItem || !toItem) continue;
            const fromRole = itemRole(fromItem);
            const toRole = itemRole(toItem);
            writeVert(box.originX + from.col * PITCH_X, deckY(fromRole) + rackHeight(fromRole, fromItem.kind) * 0.55, box.originZ + from.row * PITCH_Z);
            writeVert(box.originX + to.col * PITCH_X, deckY(toRole) + rackHeight(toRole, toItem.kind) * 0.55, box.originZ + to.row * PITCH_Z);
          }
        }
      }
      cableGeo.setDrawRange(0, cableCount);
      cableGeo.getAttribute("position").needsUpdate = true;
      cables.visible = cableCount > 0;
      netGeo.setDrawRange(0, 0);
      netGrid.visible = false;

      const pxeDrawn = pxesRef.current.filter((pxe) => {
        const box = byId.get(pxe.hallId);
        return !!box && pxe.row >= 0 && pxe.row < box.rows;
      });
      if (pxeDrawn.length > pxeMesh.instanceMatrix.count) {
        const fresh = new THREE.InstancedMesh(pxeGeo, pxeMat, instanceCap(pxeDrawn.length, pxeMesh.instanceMatrix.count));
        fresh.count = 0;
        fresh.frustumCulled = false;
        fresh.raycast = () => {};
        swapInstance(pxeMesh, fresh, false);
        pxeMesh = fresh;
      }
      pxeMesh.count = pxeDrawn.length;
      pxeMesh.visible = pxeDrawn.length > 0;
      let daisyCount = 0;
      const writeDaisy = (x: number, y: number, z: number) => {
        const offset = daisyCount * 3;
        daisyPos[offset] = x;
        daisyPos[offset + 1] = y;
        daisyPos[offset + 2] = z;
        daisyCount += 1;
      };
      pxeDrawn.forEach((pxe, index) => {
        const box = byId.get(pxe.hallId);
        if (!box) return;
        const at = pxeAnchor(box.originX, box.originZ, box.cols, pxe);
        tileDummy.position.set(at.x, at.y, at.z);
        tileDummy.scale.set(1, 1, 1);
        tileDummy.rotation.set(0, 0, 0);
        tileDummy.updateMatrix();
        pxeMesh.setMatrixAt(index, tileDummy.matrix);
        scratch.setHex(pxe.hallId === active ? 0xc2410c : 0x7c2d12);
        pxeMesh.setColorAt(index, scratch);
        const chain = daisyRacks(racksRef.current, itemsRef.current, pxe);
        let prev = at;
        for (const rack of chain) {
          if (daisyCount + 2 > daisyPos.length / 3) break;
          const next = { x: box.originX + rack.col * PITCH_X, y: 0.35, z: box.originZ + rack.row * PITCH_Z };
          writeDaisy(prev.x, prev.y, prev.z);
          writeDaisy(next.x, next.y, next.z);
          prev = next;
        }
      });
      pxeMesh.instanceMatrix.needsUpdate = true;
      if (pxeMesh.instanceColor) pxeMesh.instanceColor.needsUpdate = true;
      while (pxeLabels.length < pxeDrawn.length) {
        const sprite = new THREE.Sprite(blankLabel);
        sprite.scale.set(0.95, 0.36, 1);
        sprite.raycast = () => {};
        sprite.visible = false;
        scene.add(sprite);
        pxeLabels.push(sprite);
      }
      pxeLabels.forEach((sprite, index) => {
        const pxe = pxeDrawn[index];
        const box = pxe ? byId.get(pxe.hallId) : undefined;
        if (!pxe || !box) {
          sprite.visible = false;
          return;
        }
        const at = pxeAnchor(box.originX, box.originZ, box.cols, pxe);
        sprite.material = labelForText(pxe.name);
        sprite.position.set(at.x, at.y + 0.62, at.z);
        sprite.visible = true;
      });
      daisyGeo.setDrawRange(0, daisyCount);
      daisyGeo.getAttribute("position").needsUpdate = true;
      daisies.visible = daisyCount > 0;
    };

    let seenMark = "";
    const lampColor = new THREE.Color();
    // Lamp blink uses time. It is not a heading or a camera angle.
    const paintLive = (now: number) => {
      const sim = simLiveRef.current.current;
      if (!sim || !bodySlots.length) {
        for (const mat of slabMats) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
        glows.visible = false;
        const daisyMat = daisies.material as THREE.LineBasicMaterial;
        daisyMat.color.setHex(0xd97706);
        return;
      }
      const live = sim.power !== "off";
      const changed = seenMark !== sim.mark;
      if (!live && !changed) return;
      seenMark = sim.mark;
      const blink = 0.45 + 0.55 * Math.abs(Math.sin(now / (sim.fault === "hot" ? 90 : 200)));
      if (changed) {
        const meshes = new Set<string>();
        for (const slot of bodySlots) {
          const mesh = rackMeshes.get(slot.itemId);
          const item = findItem(slot.itemId);
          if (!mesh || !item) continue;
          const phase = sim.phases[slot.id] ?? "off";
          const body = chassisColor(item);
          const dim = slot.hallId !== activeRef.current;
          let hex = dim ? scaleHex(body, 0.55) : body;
          if (live && phase === "hot") hex = dim ? scaleHex(0xb91c1c, 0.7) : 0xdc2626;
          else if (live && phase === "down") hex = scaleHex(body, 0.25);
          else if (live && phase === "boot") hex = scaleHex(body, dim ? 0.5 : 0.82);
          else if (live && phase === "pxe") hex = scaleHex(body, dim ? 0.4 : 0.62);
          scratch.setHex(hex);
          mesh.setColorAt(slot.index, scratch);
          meshes.add(slot.itemId);
        }
        for (const id of meshes) {
          const mesh = rackMeshes.get(id);
          if (mesh?.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      }
      for (let index = 0; index < lampCount; index += 1) {
        const id = lampOwners[index];
        const phase = id ? (sim.phases[id] ?? "off") : "off";
        // Blink is brightness over time. It is not a heading.
        const wobble = Math.abs(Math.sin(now / (sim.fault === "hot" ? 90 : 200) + index * 0.9));
        let hex = 0x155e75;
        if (live && phase === "up") hex = wobble > 0.82 ? 0xbbf7d0 : 0x16a34a;
        else if (live && phase === "hot") hex = wobble > 0.45 ? 0xfef08a : 0xdc2626;
        else if (live && phase === "boot") hex = wobble > 0.5 ? 0xfde68a : 0xd97706;
        else if (live && phase === "pxe") hex = wobble > 0.5 ? 0xfbbf24 : 0x92400e;
        else if (live && phase === "down") hex = 0x7f1d1d;
        lampColor.setHex(hex);
        lamps.setColorAt(index, lampColor);
      }
      if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
      const hotHall = live && (sim.hot > 0 || sim.fault === "hot");
      const bootingHall = live && (sim.booting > 0 || sim.waiting > 0);
      for (let index = 0; index < slabMats.length; index += 1) {
        const mat = slabMats[index];
        const on = live && index < liveBoxes.length;
        if (!on) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
          continue;
        }
        const activePad = liveBoxes[index]?.id === activeRef.current;
        const gain = activePad ? 1 : 0.45;
        if (hotHall) {
          mat.emissive.setHex(0xef4444);
          mat.emissiveIntensity = (0.16 + 0.28 * blink) * gain;
        } else if (bootingHall) {
          mat.emissive.setHex(0xf59e0b);
          mat.emissiveIntensity = (0.08 + 0.14 * blink) * gain;
        } else {
          mat.emissive.setHex(0x22c55e);
          mat.emissiveIntensity = 0.12 * gain;
        }
      }
      const daisyMat = daisies.material as THREE.LineBasicMaterial;
      daisyMat.color.setHex(live ? (hotHall ? 0xfb7185 : 0xfbbf24) : 0xd97706);
      glows.visible = live && glowCount > 0;
      if (glows.visible) {
        for (let index = 0; index < glowCount; index += 1) {
          const id = glowOwners[index];
          const phase = id ? (sim.phases[id] ?? "off") : "off";
          let hex = 0x3f3a36;
          if (phase === "up") hex = 0x4ade80;
          else if (phase === "hot") hex = blink > 0.55 ? 0xfef08a : 0xef4444;
          else if (phase === "boot") hex = 0xfbbf24;
          else if (phase === "pxe") hex = 0xd97706;
          else if (phase === "down") hex = 0x7f1d1d;
          lampColor.setHex(hex);
          glows.setColorAt(index, lampColor);
        }
        if (glows.instanceColor) glows.instanceColor.needsUpdate = true;
      }
    };

    const applyTheme = () => {
      const { dark, paper } = readTheme();
      themeDark = dark;
      renderer.setClearColor(paper);
      for (const mat of flatMats.values()) {
        mat.map?.dispose();
        mat.dispose();
      }
      flatMats.clear();
      for (const mat of nameMats.values()) {
        mat.map?.dispose();
        mat.dispose();
      }
      nameMats.clear();
      worldKey = "";
      syncWorld();
      requestFrame();
    };

    let zoom = 0.88;
    let spin = Math.PI / 4;
    let display = spin;
    let tiltSpin = Math.atan2(15, 20);
    let tilt = tiltSpin;
    const held = { left: false, right: false };
    let orbiting = false;
    const offset = new THREE.Vector3();
    // display 0 sits the camera on +X. Increasing display swings it toward +Z.
    // tilt is the elevation: atan2(15, 20) matches the old (20, 15) offset at distance 25.
    // Pan and nudge read the screen axes back from the camera matrix after lookAt.
    const orient = () => {
      const horiz = Math.cos(tilt) * ORBIT_DIST;
      const rise = Math.sin(tilt) * ORBIT_DIST;
      offset.set(Math.cos(display) * horiz, rise, Math.sin(display) * horiz);
      camera.position.copy(target).add(offset);
      camera.lookAt(target);
      camera.updateMatrixWorld();
    };
    const frameCamera = () => {
      const { clientWidth, clientHeight } = host;
      if (!clientWidth || !clientHeight) return;
      const view = 8.4 / zoom;
      const aspect = clientWidth / clientHeight;
      camera.left = -view * aspect;
      camera.right = view * aspect;
      camera.top = view;
      camera.bottom = -view;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight, false);
    };
    orient();
    frameCamera();

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const screenRight = new THREE.Vector3();
    const screenUp = new THREE.Vector3();
    const floorHit = new THREE.Vector3();
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    const floorPoint = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      if (!raycaster.ray.intersectPlane(floor, floorHit)) return null;
      return floorHit;
    };

    const pickCell = (hit: THREE.Vector3, boxes: HallBox[]) => {
      let best: HallCell | null = null;
      let bestD = CELL_HIT * CELL_HIT;
      for (const box of boxes) {
        const col = Math.round((hit.x - box.originX) / PITCH_X);
        const row = Math.round((hit.z - box.originZ) / PITCH_Z);
        if (col < 0 || row < 0 || col >= box.cols || row >= box.rows) continue;
        const dx = hit.x - (box.originX + col * PITCH_X);
        const dz = hit.z - (box.originZ + row * PITCH_Z);
        const d2 = dx * dx + dz * dz;
        if (d2 <= bestD) {
          bestD = d2;
          best = { hallId: box.id, col, row };
        }
      }
      return best;
    };

    const pickCorner = (hit: THREE.Vector3, boxes: HallBox[]) => {
      let best: HallBox | null = null;
      let bestD = CORNER_HIT * CORNER_HIT;
      for (const box of boxes) {
        const cx = box.originX + (box.cols - 1) * PITCH_X + TILE_HALF_X;
        const cz = box.originZ + (box.rows - 1) * PITCH_Z + TILE_HALF_Z;
        const d2 = (hit.x - cx) ** 2 + (hit.z - cz) ** 2;
        if (d2 <= bestD) {
          bestD = d2;
          best = box;
        }
      }
      return best;
    };

    let painting = false;
    let panning = false;
    let panned = false;
    let movingHall = false;
    let hallGrab = { id: "", x: 0, z: 0, dx: 0, dz: 0 };
    let resizing = false;
    let resizeHallId = "";
    let lastX = 0;
    let lastY = 0;
    let lastCell = "";
    let hoverKey = "";
    let paintAnchor: HallCell | null = null;
    const strokeKeys = new Set<string>();
    const clearedKeys = new Set<string>();
    let lift: { hallId: string; col: number; row: number; itemId: string; facing: number } | null = null;
    const project = new THREE.Vector3();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const leafPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LEAF_DECK);
    const spinePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SPINE_DECK);
    const planeFor = (role: RackRole) => (role === "leaf" ? leafPlane : role === "spine" ? spinePlane : floorPlane);
    const pickHallBody = (hit: THREE.Vector3, boxes: HallBox[]) => {
      let best: HallBox | null = null;
      let bestD = Infinity;
      for (const box of boxes) {
        const x0 = box.originX - 2.2;
        const x1 = box.originX + Math.max(0, box.cols - 1) * PITCH_X + 2.2;
        const z0 = box.originZ - 2.0;
        const z1 = box.originZ + Math.max(0, box.rows - 1) * PITCH_Z + 6.4;
        if (hit.x < x0 || hit.x > x1 || hit.z < z0 || hit.z > z1) continue;
        const cx = (x0 + x1) / 2;
        const cz = box.originZ + Math.max(0, box.rows - 1) * PITCH_Z * 0.5;
        const d = (hit.x - cx) ** 2 + (hit.z - cz) ** 2;
        if (d < bestD) {
          bestD = d;
          best = box;
        }
      }
      return best;
    };

    // Name plate and axis labels sit outside the tiles. Dragging them moves the whole hall.
    const pickHallFrame = (hit: THREE.Vector3, boxes: HallBox[]) => {
      const box = pickHallBody(hit, boxes);
      if (!box || pickCell(hit, [box])) return null;
      return box;
    };

    const pickPxe = (hit: THREE.Vector3, boxes: HallBox[]) => {
      let best: PxeServer | null = null;
      let bestD = 0.72 * 0.72;
      for (const pxe of pxesRef.current) {
        const box = boxes.find((row) => row.id === pxe.hallId);
        if (!box || pxe.row < 0 || pxe.row >= box.rows) continue;
        const at = pxeAnchor(box.originX, box.originZ, box.cols, pxe);
        const d = (hit.x - at.x) ** 2 + (hit.z - at.z) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = pxe;
        }
      }
      return best;
    };

    const occupied = (cell: HallCell, role: RackRole) =>
      racksRef.current.some(
        (rack) =>
          rack.hallId === cell.hallId &&
          rack.col === cell.col &&
          rack.row === cell.row &&
          itemRole(findItem(rack.itemId)) === role &&
          roleKey(rack) !== liftedKey,
      );

    const showGhost = (itemId: string, facing: number, cell: HallCell, blocked: boolean) => {
      const item = findItem(itemId);
      const box = layoutHalls(shownHalls()).find((row) => row.id === cell.hallId);
      if (!item || !box) {
        ghost.visible = false;
        return;
      }
      const role = itemRole(item);
      const height = rackHeight(role, item.kind);
      const fit = bodyFit(role);
      const baseY = deckY(role) + height / 2;
      cellOrigin(box, cell.col, cell.row, ghost.position, baseY);
      ghost.scale.set(fit.x, height, fit.z);
      ghost.rotation.y = facing * (Math.PI / 2);
      ghost.userData.baseY = baseY;
      ghostMark.position.z = RACK_D / 2 + 0.02 / fit.z;
      ghostMark.scale.set(1, 0.92, 1);
      ghostMark.visible = true;
      const markMat = ghostMark.material as THREE.MeshBasicMaterial;
      markMat.map = stencilFor(item);
      markMat.color.setHex(blocked ? 0xfecaca : 0xffffff);
      markMat.opacity = blocked ? 0.55 : 0.92;
      const mat = ghost.material as THREE.MeshLambertMaterial;
      mat.color.setHex(blocked ? 0xb91c1c : chassisColor(item));
      mat.opacity = blocked ? 0.34 : 0.55;
      ghost.visible = true;
    };

    const showCursor = (cell: HallCell, role: RackRole) => {
      const box = layoutHalls(shownHalls()).find((row) => row.id === cell.hallId);
      if (!box) return;
      cellOrigin(box, cell.col, cell.row, highlight.position, deckY(role) + (role === "floor" ? 0.12 : 0.04));
      highlight.visible = true;
      if (lift) {
        showGhost(lift.itemId, lift.facing, cell, occupied(cell, itemRole(findItem(lift.itemId))));
        return;
      }
      const armed = toolRef.current;
      if (armed.mode === "place") {
        showGhost(armed.itemId, armed.facing, cell, occupied(cell, itemRole(findItem(armed.itemId))));
        return;
      }
      ghost.visible = false;
    };

    const reportHover = (cell: HallCell | null) => {
      const key = cell ? `${cell.hallId}:${cell.role ?? "floor"}:${cell.col}:${cell.row}` : "";
      if (key === hoverKey) return;
      hoverKey = key;
      hoverRef.current(cell);
    };

    const act = (cell: HallCell) => {
      const key = `${cell.hallId}:${cell.role ?? "floor"}:${cell.col}:${cell.row}`;
      if (key === lastCell) return;
      lastCell = key;
      if (toolRef.current.mode === "remove") removeRef.current(cell);
    };

    const lineKey = (cell: HallCell) => `${cell.hallId}:${cell.col}:${cell.row}:${cell.role ?? "floor"}`;

    const straightLine = (anchor: HallCell, current: HallCell) => {
      const cells: HallCell[] = [];
      const role = anchor.role;
      if (current.hallId !== anchor.hallId) {
        cells.push({ hallId: anchor.hallId, col: anchor.col, row: anchor.row, role });
        return cells;
      }
      let col = anchor.col;
      let row = anchor.row;
      const colStep = current.col === col ? 0 : current.col > col ? 1 : -1;
      const rowStep = current.row === row ? 0 : current.row > row ? 1 : -1;
      const colDelta = Math.abs(current.col - col);
      const rowDelta = Math.abs(current.row - row);
      let err = colDelta - rowDelta;
      while (true) {
        cells.push({ hallId: anchor.hallId, col, row, role });
        if (col === current.col && row === current.row) break;
        const doubled = 2 * err;
        if (doubled > -rowDelta) {
          err -= rowDelta;
          col += colStep;
        }
        if (doubled < colDelta) {
          err += colDelta;
          row += rowStep;
        }
      }
      return cells;
    };

    const syncLine = (current: HallCell) => {
      if (!paintAnchor) return;
      const want = straightLine(paintAnchor, current);
      const wantKeys = new Set(want.map(lineKey));
      for (const key of strokeKeys) {
        if (wantKeys.has(key)) continue;
        const [hallId, col, row, role] = key.split(":");
        removeRef.current({ hallId, col: Number(col), row: Number(row), role: role as RackRole });
        strokeKeys.delete(key);
        clearedKeys.add(key);
      }
      for (const cell of want) {
        const key = lineKey(cell);
        if (strokeKeys.has(key)) continue;
        const role = cell.role ?? "floor";
        const blocked = clearedKeys.has(key) ? false : occupied(cell, role);
        if (blocked) continue;
        if (placeRef.current(cell)) {
          strokeKeys.add(key);
          clearedKeys.delete(key);
        }
      }
    };

    const planePointAt = (event: PointerEvent, plane: THREE.Plane) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      if (!raycaster.ray.intersectPlane(plane, floorHit)) return null;
      return floorHit;
    };

    const hitOn = (event: PointerEvent, role: RackRole) => {
      const point = planePointAt(event, planeFor(role));
      if (!point) return null;
      const cell = pickCell(point, layoutHalls(shownHalls()));
      return cell ? { ...cell, role } : null;
    };

    const screenPick = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const boxes = layoutHalls(shownHalls());
      const byId = new Map(boxes.map((box) => [box.id, box]));
      let best: HallCell | null = null;
      let bestD = RACK_PICK_PX * RACK_PICK_PX;
      for (const rack of racksRef.current) {
        if (roleKey(rack) === liftedKey) continue;
        const item = findItem(rack.itemId);
        const box = byId.get(rack.hallId);
        if (!item || !box || rack.col < 0 || rack.row < 0 || rack.col >= box.cols || rack.row >= box.rows) continue;
        const role = itemRole(item);
        if (!networkRef.current && (role === "leaf" || role === "spine")) continue;
        const height = rackHeight(role, item.kind);
        cellOrigin(box, rack.col, rack.row, project, deckY(role) + height / 2);
        project.project(camera);
        const x = (project.x * 0.5 + 0.5) * rect.width + rect.left;
        const y = (-project.y * 0.5 + 0.5) * rect.height + rect.top;
        const d2 = (x - event.clientX) ** 2 + (y - event.clientY) ** 2;
        if (d2 < bestD) {
          bestD = d2;
          best = { hallId: rack.hallId, col: rack.col, row: rack.row, role };
        }
      }
      return best;
    };

    const pointerHit = (event: PointerEvent) => {
      const armed = toolRef.current;
      if (armed.mode === "place") return hitOn(event, itemRole(findItem(armed.itemId)));
      if (lift) return hitOn(event, itemRole(findItem(lift.itemId)));
      return screenPick(event) ?? hitOn(event, "floor");
    };

    const onPointerDown = (event: PointerEvent) => {
      requestFrame();
      if (event.button === 1 || event.button === 2) {
        if (event.button === 1) event.preventDefault();
        if (event.button === 2 && event.shiftKey) {
          orbiting = true;
          panning = false;
          panned = true;
        } else {
          orbiting = false;
          panning = true;
          panned = false;
        }
        lastX = event.clientX;
        lastY = event.clientY;
        renderer.domElement.setPointerCapture(event.pointerId);
        return;
      }
      if (event.button !== 0) return;
      const hit = floorPoint(event);
      const boxes = layoutHalls(shownHalls());
      const beginHallMove = (box: HallBox, point: THREE.Vector3) => {
        movingHall = true;
        hallGrab = { id: box.id, x: box.originX, z: box.originZ, dx: point.x - box.originX, dz: point.z - box.originZ };
        posDraft = { hallId: box.id, x: box.originX, z: box.originZ };
        host.dataset.lifting = "true";
        renderer.domElement.setPointerCapture(event.pointerId);
      };
      if (toolRef.current.mode === "hall") {
        const box = hit ? pickHallBody(hit, boxes) : null;
        if (!box || !hit) return;
        beginHallMove(box, hit);
        return;
      }
      const corner = hit ? pickCorner(hit, boxes) : null;
      const armedNow = toolRef.current;
      const layerPlace = armedNow.mode === "place" && itemRole(findItem(armedNow.itemId)) !== "floor";
      if (corner && !layerPlace) {
        resizing = true;
        resizeHallId = corner.id;
        draft = { hallId: corner.id, cols: corner.cols, rows: corner.rows };
        host.dataset.corner = "true";
        renderer.domElement.setPointerCapture(event.pointerId);
        return;
      }
      const mode = toolRef.current.mode;
      if (hit && (mode === "hand" || mode === "remove" || mode === "pxe")) {
        const pxe = pickPxe(hit, boxes);
        if (pxe) {
          renderer.domElement.setPointerCapture(event.pointerId);
          if (mode === "remove") removePxeRef.current(pxe.id);
          else selectPxeRef.current(pxe.id);
          return;
        }
      }
      if (mode === "hand" && hit) {
        const frame = pickHallFrame(hit, boxes);
        if (frame) {
          beginHallMove(frame, hit);
          return;
        }
      }
      if (mode === "pxe") {
        renderer.domElement.setPointerCapture(event.pointerId);
        const cellHit = hit ? pickCell(hit, boxes) : null;
        const box = cellHit ? boxes.find((row) => row.id === cellHit.hallId) : undefined;
        if (cellHit && hit && box) {
          const mid = box.originX + (box.cols - 1) * PITCH_X * 0.5;
          placePxeRef.current(cellHit.hallId, cellHit.row, hit.x < mid ? "west" : "east");
        }
        return;
      }
      renderer.domElement.setPointerCapture(event.pointerId);
      const cell = pointerHit(event);
      if (mode === "place") {
        painting = true;
        paintAnchor = cell;
        strokeKeys.clear();
        clearedKeys.clear();
        strokeStartRef.current();
        if (cell) syncLine(cell);
        return;
      }
      if (mode === "remove") {
        painting = true;
        lastCell = "";
        strokeStartRef.current();
        if (cell) act(cell);
        return;
      }
      if (mode === "move") {
        if (!cell) return;
        const role = cell.role ?? "floor";
        const rack = racksRef.current.find(
          (row) => row.hallId === cell.hallId && row.col === cell.col && row.row === cell.row && itemRole(findItem(row.itemId)) === role,
        );
        if (!rack) return;
        lift = { hallId: rack.hallId, col: rack.col, row: rack.row, itemId: rack.itemId, facing: rack.facing ?? 0 };
        liftedKey = roleKey(rack);
        host.dataset.lifting = "true";
        worldKey = "";
        showCursor(cell, role);
        return;
      }
      if (!cell) {
        if (mode === "hand") selectRef.current(null);
        return;
      }
      if (mode === "eyedrop") eyedropRef.current(cell);
      else selectRef.current(cell);
    };

    // facing 0 looks down world +Z. rotation.y = n * π/2 sends the +Z face to (sin nπ/2, 0, cos nπ/2).
    const aimSelected = (x: number, z: number, event: PointerEvent) => {
      if (toolRef.current.mode !== "hand" || painting || lift || movingHall || resizing || panning || orbiting) return;
      const id = selectedRef.current;
      if (!id) return;
      const rack = racksRef.current.find((row) => row.id === id);
      if (!rack) return;
      const role = itemRole(findItem(rack.itemId));
      if (!networkRef.current && (role === "leaf" || role === "spine")) return;
      const onRack = screenPick(event);
      if (onRack && onRack.hallId === rack.hallId && onRack.col === rack.col && onRack.row === rack.row && (onRack.role ?? "floor") === role) return;
      const box = layoutHalls(shownHalls()).find((row) => row.id === rack.hallId);
      if (!box) return;
      const dx = x - (box.originX + rack.col * PITCH_X);
      const dz = z - (box.originZ + rack.row * PITCH_Z);
      if (dx * dx + dz * dz < 0.49) return;
      const snapped = (((Math.round(Math.atan2(dx, dz) / (Math.PI / 2)) % 4) + 4) % 4) as RackFacing;
      if ((rack.facing ?? 0) !== snapped) aimRef.current(rack.id, snapped);
    };

    const onPointerMove = (event: PointerEvent) => {
      requestFrame();
      if (movingHall) {
        const hit = floorPoint(event);
        if (hit) {
          posDraft = {
            hallId: hallGrab.id,
            x: clampHallPos(Math.round((hit.x - hallGrab.dx) * 2) / 2),
            z: clampHallPos(Math.round((hit.z - hallGrab.dz) * 2) / 2),
          };
          worldKey = "";
        }
        return;
      }
      if (resizing && resizeHallId) {
        const hit = floorPoint(event);
        const box = layoutHalls(hallsRef.current).find((row) => row.id === resizeHallId);
        if (hit && box) {
          const cols = clampHallCols(Math.round((hit.x - box.originX - TILE_HALF_X) / PITCH_X) + 1);
          const rows = clampHallRows(Math.round((hit.z - box.originZ - TILE_HALF_Z) / PITCH_Z) + 1);
          draft = { hallId: box.id, cols, rows };
          worldKey = "";
        }
        host.dataset.corner = "true";
        highlight.visible = false;
        ghost.visible = false;
        reportHover(null);
        return;
      }
      if (orbiting) {
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) panned = true;
        // Dragging right increases display, swinging the camera toward +Z so the hall follows the hand.
        // Dragging up raises the camera so more of the floor comes into view.
        spin += dx * 0.012;
        tiltSpin = Math.min(TILT_MAX, Math.max(TILT_MIN, tiltSpin - dy * 0.005));
        display = spin;
        tilt = tiltSpin;
        orient();
        return;
      }
      if (panning) {
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        if (Math.hypot(dx, dy) > 3) panned = true;
        const rect = renderer.domElement.getBoundingClientRect();
        const worldPerPx = (camera.top - camera.bottom) / Math.max(1, rect.height);
        screenRight.setFromMatrixColumn(camera.matrixWorld, 0);
        screenUp.setFromMatrixColumn(camera.matrixWorld, 1);
        screenRight.y = 0;
        screenUp.y = 0;
        if (screenRight.lengthSq() > 1e-6) screenRight.normalize();
        if (screenUp.lengthSq() > 1e-6) screenUp.normalize();
        target.addScaledVector(screenRight, -dx * worldPerPx);
        target.addScaledVector(screenUp, dy * worldPerPx);
        orient();
        return;
      }
      const hit = floorPoint(event);
      const boxes = layoutHalls(shownHalls());
      host.dataset.corner = hit && pickCorner(hit, boxes) ? "true" : "false";
      if (hit) aimSelected(hit.x, hit.z, event);
      const cell = pointerHit(event);
      if (!cell) {
        highlight.visible = false;
        if (!lift) ghost.visible = false;
        reportHover(null);
        return;
      }
      reportHover(cell);
      showCursor(cell, cell.role ?? "floor");
      if (painting && event.buttons === 1) {
        if (toolRef.current.mode === "place") syncLine(cell);
        else act(cell);
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      requestFrame();
      if (movingHall) {
        movingHall = false;
        host.dataset.lifting = "false";
        const next = posDraft;
        if (next) {
          const moved = Math.abs(next.x - hallGrab.x) > 0.01 || Math.abs(next.z - hallGrab.z) > 0.01;
          if (!moved) posDraft = null;
          moveHallRef.current(next.hallId, moved ? next.x : hallGrab.x, moved ? next.z : hallGrab.z);
        }
      }
      if (resizing) {
        resizing = false;
        resizeHallId = "";
        host.dataset.corner = "false";
        const next = draft;
        if (next) resizeRef.current(next.hallId, next.cols, next.rows);
        clearDraftIfCaughtUp();
        worldKey = "";
      }
      if (lift) {
        const from = { hallId: lift.hallId, col: lift.col, row: lift.row, role: itemRole(findItem(lift.itemId)) };
        const cell = pointerHit(event);
        lift = null;
        liftedKey = "";
        host.dataset.lifting = "false";
        worldKey = "";
        if (cell) moveRef.current(from, cell);
      }
      if (painting) {
        painting = false;
        paintAnchor = null;
        strokeKeys.clear();
        clearedKeys.clear();
        strokeEndRef.current();
      }
      panning = false;
      orbiting = false;
      lastCell = "";
    };

    const onLeave = () => {
      requestFrame();
      if (panning || orbiting || painting || lift || resizing || movingHall) return;
      highlight.visible = false;
      ghost.visible = false;
      host.dataset.corner = "false";
      reportHover(null);
    };

    const onContext = (event: MouseEvent) => {
      event.preventDefault();
      if (panned || lift || resizing || movingHall) return;
      const hit = floorPoint(event as PointerEvent);
      const pxe = hit ? pickPxe(hit, layoutHalls(shownHalls())) : null;
      if (pxe) {
        removePxeRef.current(pxe.id);
        return;
      }
      const cell = pointerHit(event as PointerEvent);
      if (cell) removeRef.current(cell);
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom = Math.min(2.8, Math.max(0.2, zoom * (event.deltaY > 0 ? 0.92 : 1.08)));
      frameCamera();
      requestFrame();
    };

    const onAux = (event: MouseEvent) => event.preventDefault();

    const nudgeSpin = (dir: number) => {
      spin += dir * TAP_TURN;
      requestFrame();
    };

    const centerView = () => {
      const boxes = layoutHalls(shownHalls());
      if (!boxes.length) return;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const box of boxes) {
        const x0 = box.originX - 1.4;
        const x1 = box.originX + Math.max(0, box.cols - 1) * PITCH_X + 1.4;
        const z0 = box.originZ - 1.4;
        const z1 = box.originZ + Math.max(0, box.rows - 1) * PITCH_Z + 1.5;
        minX = Math.min(minX, x0);
        maxX = Math.max(maxX, x1);
        minZ = Math.min(minZ, z0);
        maxZ = Math.max(maxZ, z1);
      }
      target.set((minX + maxX) / 2, LOOK_Y, (minZ + maxZ) / 2);
      const spanX = Math.max(4, maxX - minX);
      const spanZ = Math.max(4, maxZ - minZ);
      const aspect = host.clientWidth / Math.max(1, host.clientHeight);
      const halfH = Math.max(spanZ / 2, spanX / 2 / Math.max(0.2, aspect)) + 2.9;
      zoom = Math.min(2.8, Math.max(0.2, 8.4 / halfH));
      frameCamera();
      orient();
      requestFrame();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      requestFrame();
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (event.key === "q" || event.key === "Q") {
        if (!event.repeat) nudgeSpin(-1);
        held.left = true;
        return;
      }
      if (event.key === "e" || event.key === "E") {
        if (!event.repeat) nudgeSpin(1);
        held.right = true;
        return;
      }
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const mode = toolRef.current.mode;
      if (mode === "hall") {
        event.preventDefault();
        const box = layoutHalls(shownHalls()).find((row) => row.id === activeRef.current);
        if (!box) return;
        const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
        const basis = horizontal ? screenRight : screenUp;
        basis.setFromMatrixColumn(camera.matrixWorld, horizontal ? 0 : 1);
        basis.y = 0;
        if (basis.lengthSq() < 1e-6) return;
        basis.normalize();
        const sign = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : -1;
        const step =
          Math.abs(basis.x) >= Math.abs(basis.z)
            ? { x: Math.sign(basis.x) * sign, z: 0 }
            : { x: 0, z: Math.sign(basis.z) * sign };
        if (!step.x && !step.z) return;
        moveHallRef.current(box.id, clampHallPos(box.originX + step.x), clampHallPos(box.originZ + step.z));
        return;
      }
      if (mode !== "hand" && mode !== "move") return;
      const rack = racksRef.current.find((row) => row.id === selectedRef.current);
      if (!rack) return;
      const nudgedRole = itemRole(findItem(rack.itemId));
      if (!networkRef.current && (nudgedRole === "leaf" || nudgedRole === "spine")) return;
      event.preventDefault();
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const basis = horizontal ? screenRight : screenUp;
      basis.setFromMatrixColumn(camera.matrixWorld, horizontal ? 0 : 1);
      basis.y = 0;
      if (basis.lengthSq() < 1e-6) return;
      basis.normalize();
      const sign = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : -1;
      const step =
        Math.abs(basis.x) >= Math.abs(basis.z)
          ? { col: Math.sign(basis.x) * sign, row: 0 }
          : { col: 0, row: Math.sign(basis.z) * sign };
      if (!step.col && !step.row) return;
      const box = layoutHalls(shownHalls()).find((row) => row.id === rack.hallId);
      if (!box) return;
      const col = rack.col + step.col;
      const row = rack.row + step.row;
      if (col < 0 || row < 0 || col >= box.cols || row >= box.rows) return;
      const movingRole = nudgedRole;
      if (
        racksRef.current.some(
          (other) =>
            other.id !== rack.id &&
            other.hallId === rack.hallId &&
            other.col === col &&
            other.row === row &&
            itemRole(findItem(other.itemId)) === movingRole,
        )
      )
        return;
      moveRef.current({ hallId: rack.hallId, col: rack.col, row: rack.row }, { hallId: rack.hallId, col, row });
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "q" || event.key === "Q") held.left = false;
      if (event.key === "e" || event.key === "E") held.right = false;
      requestFrame();
    };

    const stopHold = () => {
      held.left = false;
      held.right = false;
      requestFrame();
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("contextmenu", onContext);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    renderer.domElement.addEventListener("auxclick", onAux);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stopHold);

    const turnLeft = host.querySelector<HTMLButtonElement>("[data-turn='-1']");
    const turnRight = host.querySelector<HTMLButtonElement>("[data-turn='1']");
    const frameBtn = host.querySelector<HTMLButtonElement>("[data-frame='center']");
    const bindHold = (btn: HTMLButtonElement | null, dir: number) => {
      if (!btn) return () => {};
      const down = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        nudgeSpin(dir);
        if (dir < 0) held.left = true;
        else held.right = true;
        btn.setPointerCapture(event.pointerId);
      };
      const up = () => {
        if (dir < 0) held.left = false;
        else held.right = false;
      };
      btn.addEventListener("pointerdown", down);
      btn.addEventListener("pointerup", up);
      btn.addEventListener("pointercancel", up);
      btn.addEventListener("lostpointercapture", up);
      return () => {
        btn.removeEventListener("pointerdown", down);
        btn.removeEventListener("pointerup", up);
        btn.removeEventListener("pointercancel", up);
        btn.removeEventListener("lostpointercapture", up);
        up();
      };
    };
    const unbindLeft = bindHold(turnLeft, -1);
    const unbindRight = bindHold(turnRight, 1);
    const onFrame = () => centerView();
    frameBtn?.addEventListener("click", onFrame);

    const ro = new ResizeObserver(() => {
      frameCamera();
      requestFrame();
    });
    ro.observe(host);
    const themeWatch = new MutationObserver(applyTheme);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    applyTheme();

    let loopOn = false;
    let stopped = false;
    let raf = 0;
    let simTimer = 0;
    let lastSimPaint = 0;
    let lastTick = performance.now();
    const SIM_MS = 80;
    const stopSimTimer = () => {
      if (!simTimer) return;
      window.clearTimeout(simTimer);
      simTimer = 0;
    };
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTick) / 1000);
      lastTick = now;
      const dir = (held.right ? 1 : 0) - (held.left ? 1 : 0);
      let moving = !!(dir || orbiting || panning || movingHall || resizing || painting || lift);
      if (dir || orbiting) {
        if (dir) spin += dir * SPIN_RATE * dt;
        display = spin;
        tilt = tiltSpin;
        orient();
      } else if (Math.abs(spin - display) > 0.0005 || Math.abs(tiltSpin - tilt) > 0.0005) {
        moving = true;
        display += (spin - display) * Math.min(1, dt * 12);
        tilt += (tiltSpin - tilt) * Math.min(1, dt * 12);
        if (Math.abs(spin - display) < 0.0005) display = spin;
        if (Math.abs(tiltSpin - tilt) < 0.0005) tilt = tiltSpin;
        orient();
      }
      syncWorld();
      const simNow = simLiveRef.current.current;
      const simOn = !!(simNow && simNow.power !== "off");
      // Lamp blink stays visible on a slow clock. A drag or orbit still paints every frame.
      if (!simOn || now - lastSimPaint >= SIM_MS) {
        paintLive(now);
        lastSimPaint = now;
      }
      const boxes = layoutHalls(shownHalls());
      const selected = selectedRef.current;
      const chosen = selected ? racksRef.current.find((rack) => rack.id === selected) : undefined;
      const chosenBox = chosen ? boxes.find((box) => box.id === chosen.hallId) : undefined;
      const chosenHidden =
        !chosen ||
        !chosenBox ||
        chosen.col >= chosenBox.cols ||
        chosen.row >= chosenBox.rows ||
        liftedKey === roleKey(chosen);
      const chosenItem = chosen ? findItem(chosen.itemId) : undefined;
      const chosenRole = itemRole(chosenItem);
      const switchHidden = !networkRef.current && (chosenRole === "leaf" || chosenRole === "spine");
      const chosenPxe = selectedPxeRef.current
        ? pxesRef.current.find((pxe) => pxe.id === selectedPxeRef.current)
        : undefined;
      const pxeBox = chosenPxe ? boxes.find((box) => box.id === chosenPxe.hallId) : undefined;
      if (chosen && chosenBox && !chosenHidden && !switchHidden) {
        const ringY = deckY(chosenRole) + (chosenRole === "floor" ? 0.14 : 0.05);
        cellOrigin(chosenBox, chosen.col, chosen.row, selectRing.position, ringY);
        selectRing.scale.set(1, 1, 1);
        selectRing.visible = true;
      } else if (chosenPxe && pxeBox && chosenPxe.row >= 0 && chosenPxe.row < pxeBox.rows) {
        const at = pxeAnchor(pxeBox.originX, pxeBox.originZ, pxeBox.cols, chosenPxe);
        selectRing.position.set(at.x, 0.1, at.z);
        selectRing.scale.set(0.62, 1, 0.55);
        selectRing.visible = true;
      } else selectRing.visible = false;
      const ghostLive = ghost.visible && (toolRef.current.mode === "place" || !!lift);
      if (ghostLive) {
        moving = true;
        if (!lift && toolRef.current.mode === "place") ghost.rotation.y = toolRef.current.facing * (Math.PI / 2);
        ghost.position.y = (ghost.userData.baseY as number) + Math.sin(now / 320) * 0.05;
      }
      if ((toolRef.current.mode !== "place" && !lift) || resizing) ghost.visible = false;
      renderer.render(scene, camera);
      if (stopped) return;
      if (moving) {
        loopOn = true;
        raf = requestAnimationFrame(tick);
        return;
      }
      const stillOn = !!(simLiveRef.current.current && simLiveRef.current.current.power !== "off");
      if (!stillOn) {
        loopOn = false;
        return;
      }
      loopOn = false;
      simTimer = window.setTimeout(() => {
        simTimer = 0;
        if (stopped) return;
        loopOn = true;
        lastTick = performance.now();
        raf = requestAnimationFrame(tick);
      }, SIM_MS);
    };
    const kick = () => {
      if (stopped) return;
      stopSimTimer();
      if (loopOn) return;
      loopOn = true;
      lastTick = performance.now();
      raf = requestAnimationFrame(tick);
    };
    requestFrame = kick;
    pokeRef.current = kick;
    kick();

    return () => {
      stopped = true;
      loopOn = false;
      pokeRef.current = () => {};
      requestFrame = () => {};
      stopSimTimer();
      cancelAnimationFrame(raf);
      ro.disconnect();
      themeWatch.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("contextmenu", onContext);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.domElement.removeEventListener("auxclick", onAux);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stopHold);
      unbindLeft();
      unbindRight();
      frameBtn?.removeEventListener("click", onFrame);
      tileGeo.dispose();
      rackGeo.dispose();
      faceGeo.dispose();
      selectRing.geometry.dispose();
      (selectRing.material as THREE.Material).dispose();
      ghostMark.geometry.dispose();
      (ghostMark.material as THREE.Material).dispose();
      groundGeo.dispose();
      groundMat.dispose();
      skirtGeo.dispose();
      skirtMat.dispose();
      deckGeo.dispose();
      leafDeckMat.dispose();
      spineDeckMat.dispose();
      netGeo.dispose();
      netMat.dispose();
      flatGeo.dispose();
      floorDark.dispose();
      floorLight.dispose();
      slabGeo.dispose();
      slabMats.forEach((mat) => mat.dispose());
      cornerGeo.dispose();
      cornerMats.forEach((mat) => mat.dispose());
      (tiles.material as THREE.Material).dispose();
      tiles.dispose();
      (highlight.material as THREE.Material).dispose();
      highlight.geometry.dispose();
      (ghost.material as THREE.Material).dispose();
      ghost.geometry.dispose();
      cableGeo.dispose();
      (cables.material as THREE.Material).dispose();
      daisyGeo.dispose();
      (daisies.material as THREE.Material).dispose();
      pxeGeo.dispose();
      pxeMat.dispose();
      pxeMesh.dispose();
      lampGeo.dispose();
      lampMat.dispose();
      lamps.dispose();
      glowGeo.dispose();
      glowMat.dispose();
      glows.dispose();
      rackMeshes.forEach((mesh) => {
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      });
      faceMeshes.forEach((mesh) => {
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      });
      ownedMats.forEach((mat) => mat.dispose());
      textures.forEach((tex) => tex.dispose());
      releaseRenderer(renderer);
    };
  }, [hallBoot]);

  return (
    <div ref={hostRef} className="planner-view" data-tool={tool.mode} aria-label="3D data halls">
      {hallReady ? null : (
        <div className="planner-alert" role="status">
          <b>No 3D</b>
          <span>The hall needs WebGL. Turn on hardware acceleration, then try again.</span>
          <button
            type="button"
            onClick={() => {
              setHallReady(true);
              setHallBoot(0);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {children}
      <div className="planner-turn">
        <button type="button" data-turn="-1" title="Hold to turn left (Q). Shift+right-drag orbits freely.">
          Turn left
        </button>
        <button type="button" data-turn="1" title="Hold to turn right (E). Shift+right-drag orbits freely.">
          Turn right
        </button>
        <button type="button" data-frame="center" title="Frame every hall">
          Center
        </button>
      </div>
    </div>
  );
}

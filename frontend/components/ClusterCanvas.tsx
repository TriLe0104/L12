"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { ClusterRack, PowerRack, Telemetry } from "@/lib/cluster";
import type { FloorNode } from "@/lib/firmware";
import { holdOrbit, releaseOrbit, stepCameraFly } from "@/lib/cameraFly";
import { STAGE_BG_EVENT, ensureStageBg, readStageBg } from "@/lib/stageBg";
import { currentLook, mountStage, readStageTheme, type StageTheme } from "@/lib/stageLook";
import { createWebGLRenderer, releaseRenderer } from "@/lib/webglRenderer";

const TILE = 1.15;
const RACK_W = 0.72;
const RACK_D = 1.08;
const RACK_H = 2.42;
const STENCIL_URL = "/racks/gb300-stencil-cutout.png?v=1";

/** White compute trays on the GB300 photo, bottom-up. Same bands as the power stencil. */
const COMPUTE_BANDS = [
  { from: 0, count: 9, top: 58.05, height: 15.15 },
  { from: 9, count: 9, top: 23.4, height: 18.0 },
];
/** Dark NVSwitch bands. They are not the 18 white nodes. */
const SWITCH_BANDS = [
  { from: 0, count: 5, top: 42.2, height: 15.6 },
  { from: 5, count: 4, top: 12.8, height: 8.8 },
];

export type ZoomLevel = "rack" | "hall" | "cluster";

export type CampusHall = {
  id: string;
  name: string;
  width_tiles: number;
  depth_tiles: number;
  racks: ClusterRack[];
  telemetry?: Telemetry;
};

const COMPUTE_PARTS = [
  { phase: "bmc", kind: "bmc", label: "BMC", x: -0.62, y: 0.2 },
  { phase: "bios", kind: "bios", label: "BIOS", x: 0, y: 0.2 },
  { phase: "compute", kind: "cpu", label: "CPU", x: -0.62, y: 0.02 },
  { phase: "compute", kind: "gpu", label: "GPU", x: 0, y: 0.02 },
  { phase: "compute", kind: "mem", label: "DIMM", x: 0.62, y: 0.02 },
  { phase: "nic", kind: "nic", label: "NIC", x: 0.62, y: 0.2 },
];

const SWITCH_PARTS = [{ phase: "switch", kind: "switch", label: "NVSwitch", x: 0, y: 0.01 }];

type Props = {
  halls: CampusHall[];
  clusterName?: string;
  selectedIds: string[];
  focusHallId: string | null;
  placeMode: boolean;
  canEdit: boolean;
  powerByRack?: Record<string, PowerRack>;
  floorNodes?: Record<string, FloorNode[]>;
  focusNodeId?: string | null;
  /** Firmware options checked in the tray panel. Parts stay seated until one of these is set. */
  focusPhases?: string[];
  nodeProgress?: Record<string, number>;
  nodeLit?: Record<string, string[]>;
  onSelect: (id: string | null, opts?: { additive?: boolean }) => void;
  onSelectNode?: (rackId: string, nodeId: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onPlace: (hallId: string, x: number, y: number) => void;
  onViewChange: (view: { level: ZoomLevel; hallId: string | null; distance: number }) => void;
  onFocusHall: (hallId: string) => void;
  onSelectNet?: (sel: { id: string; role: string; hallId?: string }) => void;
};

const nameTexCache = new Map<string, THREE.CanvasTexture>();

type FloorTheme = StageTheme;

const PALETTE = {
  meow: {
    bg: 0x070707,
    fog: 0x070707,
    fogNear: 70,
    fogFar: 220,
    hemiSky: 0x6a6a70,
    hemiGround: 0x101010,
    hemiInt: 1.05,
    keyInt: 1.45,
    fill: 0xe10600,
    fillInt: 0.22,
    exposure: 1.08,
    label: "#f5f5f5",
    floor: 0x0c0c0c,
    gridMajor: 0x2a2a2a,
    gridMinor: 0x161616,
    hallEdge: 0xe10600,
    accent: 0xe10600,
    capEmissive: 0xe10600,
    used: 0x2f9e4a,
    usedEmissive: 0x145c28,
    spare: 0x6a7074,
    leaf: 0x2a2a2a,
    spine: 0x1a1a1a,
    down: 0x5a5a5a,
    up: 0xe10600,
    core: 0x140808,
    leafEdge: 0x8a8a8a,
    ring: 0xe10600,
    ghost: 0xe10600,
    usedHot: 0xe10600,
    usedExtra: 0x4ade80,
    usedOk: 0x2f9e4a,
    capOff: 0x3a3a3a,
    capHot: 0xe10600,
    capExtra: 0x2f9e4a,
    capSel: 0xff3b30,
    capRun: 0xe10600,
    capIdle: 0x9a1a14,
    bodyOff: 0x121212,
    bodyDeny: 0x141414,
    bodySel: 0x333333,
    body: 0x1c1c1c,
  },
  scc: {
    bg: 0xeef2f7,
    fog: 0xe8eef6,
    fogNear: 90,
    fogFar: 260,
    hemiSky: 0xf8fafc,
    hemiGround: 0xcbd5e1,
    hemiInt: 1.22,
    keyInt: 1.12,
    fill: 0x1d4ed8,
    fillInt: 0.32,
    exposure: 1.0,
    label: "#1e293b",
    floor: 0xffffff,
    gridMajor: 0x93c5fd,
    gridMinor: 0xdbe3ee,
    hallEdge: 0x1d4ed8,
    accent: 0x1d4ed8,
    capEmissive: 0x1d4ed8,
    used: 0x16a34a,
    usedEmissive: 0x166534,
    spare: 0xcbd5e1,
    leaf: 0x64748b,
    spine: 0x1e3a8a,
    down: 0x64748b,
    up: 0x1d4ed8,
    core: 0xdbeafe,
    leafEdge: 0x94a3b8,
    ring: 0x1d4ed8,
    ghost: 0x1d4ed8,
    usedHot: 0xdc2626,
    usedExtra: 0x22c55e,
    usedOk: 0x16a34a,
    capOff: 0x94a3b8,
    capHot: 0xdc2626,
    capExtra: 0x16a34a,
    capSel: 0x2563eb,
    capRun: 0x1d4ed8,
    capIdle: 0x3b82f6,
    bodyOff: 0xcbd5e1,
    bodyDeny: 0xe2e8f0,
    bodySel: 0x1e3a8a,
    body: 0x1e293b,
  },
  christmas: {
    bg: 0xe7f3ec,
    fog: 0xd5e6dc,
    fogNear: 90,
    fogFar: 260,
    hemiSky: 0xfff7f7,
    hemiGround: 0xc5ddd0,
    hemiInt: 1.1,
    keyInt: 1.15,
    fill: 0xc81e2b,
    fillInt: 0.28,
    exposure: 1.02,
    label: "#3a1216",
    floor: 0xf7fbf8,
    gridMajor: 0x8fbfa6,
    gridMinor: 0xd5e6dc,
    hallEdge: 0xc81e2b,
    accent: 0xc81e2b,
    capEmissive: 0xc81e2b,
    used: 0x16a34a,
    usedEmissive: 0x166534,
    spare: 0xd5e6dc,
    leaf: 0x6b7f74,
    spine: 0x6e1016,
    down: 0x6b7f74,
    up: 0xc81e2b,
    core: 0xffe4e6,
    leafEdge: 0x8fbfa6,
    ring: 0xc81e2b,
    ghost: 0xc81e2b,
    usedHot: 0xdc2626,
    usedExtra: 0x22c55e,
    usedOk: 0x16a34a,
    capOff: 0xb7c9bf,
    capHot: 0xdc2626,
    capExtra: 0x16a34a,
    capSel: 0xd0121c,
    capRun: 0xc81e2b,
    capIdle: 0xe23d3d,
    bodyOff: 0xd5e6dc,
    bodyDeny: 0xeef6f1,
    bodySel: 0x6e1016,
    body: 0x3a1216,
  },
} as const;

type Palette = (typeof PALETTE)[FloorTheme];

function readFloorTheme(): FloorTheme {
  return readStageTheme();
}

function shortRackName(name: string) {
  const m = name.match(/R\d+C\d+$/i);
  if (m) return m[0].toUpperCase();
  return name;
}

function tileToWorld(x: number, y: number, width: number, depth: number) {
  return {
    x: (x - (width - 1) / 2) * TILE,
    z: (y - (depth - 1) / 2) * TILE,
  };
}

function worldToTile(wx: number, wz: number, width: number, depth: number) {
  const x = Math.round(wx / TILE + (width - 1) / 2);
  const y = Math.round(wz / TILE + (depth - 1) / 2);
  return { x, y };
}

function campusPitch(halls: CampusHall[]) {
  const maxW = Math.max(8, ...halls.map((h) => h.width_tiles));
  const maxD = Math.max(8, ...halls.map((h) => h.depth_tiles));
  return Math.max(maxW, maxD) * TILE + 14;
}

function hallOrigin(index: number, pitch: number, count = 2) {
  if (count <= 1) return { x: 0, z: 0 };
  const col = index % 2;
  const row = Math.floor(index / 2);
  return { x: (col - 0.5) * pitch, z: (row - 0.5) * pitch };
}

function classify(distance: number, pitch: number): ZoomLevel {
  if (distance > pitch * 1.25) return "cluster";
  if (distance > 20) return "hall";
  return "rack";
}

function labelTexture(text: string, size = 42, fill = "#f5f5f5") {
  const key = `${fill}|${size}|${text}`;
  const hit = nameTexCache.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, 1024, 256);
  ctx.fillStyle = fill;
  ctx.font = `700 ${size}px Archivo, Segoe UI, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 512, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  nameTexCache.set(key, tex);
  return tex;
}

type Entry = {
  rack: ClusterRack;
  hallId: string;
  hallIndex: number;
  width: number;
  depth: number;
  barUsed: number;
  barSpare: number;
};

export function ClusterCanvas({
  halls,
  clusterName = "Firmus",
  selectedIds,
  focusHallId,
  placeMode,
  canEdit,
  powerByRack,
  floorNodes,
  focusNodeId,
  focusPhases,
  nodeProgress,
  nodeLit,
  onSelect,
  onSelectNode,
  onMove,
  onPlace,
  onViewChange,
  onFocusHall,
  onSelectNet,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const clusterSpriteRef = useRef<THREE.Sprite | null>(null);
  const clusterNameRef = useRef(clusterName);
  clusterNameRef.current = clusterName;
  const hallsRef = useRef(halls);
  const selectedRef = useRef(selectedIds);
  const placeRef = useRef(placeMode);
  const editRef = useRef(canEdit);
  const focusRef = useRef(focusHallId);
  const powerRef = useRef(powerByRack);
  const onSelectRef = useRef(onSelect);
  const onMoveRef = useRef(onMove);
  const onPlaceRef = useRef(onPlace);
  const onViewRef = useRef(onViewChange);
  const onFocusHallRef = useRef(onFocusHall);
  const onSelectNetRef = useRef(onSelectNet);
  const nodesRef = useRef(floorNodes);
  const focusNodeRef = useRef(focusNodeId);
  const phasesRef = useRef(focusPhases);
  const progressRef = useRef(nodeProgress);
  const litRef = useRef(nodeLit);
  const onSelectNodeRef = useRef(onSelectNode);
  const nodeSig = Object.entries(floorNodes || {})
    .map(([id, nodes]) => `${id}:${nodes.map((node) => node.id).join(",")}`)
    .join("|");
  const layoutSig = halls
    .map((hall) =>
      [
        hall.id,
        hall.width_tiles,
        hall.depth_tiles,
        ...hall.racks.map((rack) => `${rack.id}:${rack.x}:${rack.y}:${rack.rotation}:${rack.name}`),
      ].join(","),
    )
    .join("|");
  hallsRef.current = halls;
  selectedRef.current = selectedIds;
  placeRef.current = placeMode;
  editRef.current = canEdit;
  focusRef.current = focusHallId;
  powerRef.current = powerByRack;
  onSelectRef.current = onSelect;
  onMoveRef.current = onMove;
  onPlaceRef.current = onPlace;
  onViewRef.current = onViewChange;
  onFocusHallRef.current = onFocusHall;
  onSelectNetRef.current = onSelectNet;
  nodesRef.current = floorNodes;
  focusNodeRef.current = focusNodeId;
  phasesRef.current = focusPhases;
  progressRef.current = nodeProgress;
  litRef.current = nodeLit;
  onSelectNodeRef.current = onSelectNode;

  const rebuildRef = useRef<(() => void) | null>(null);
  const paintRef = useRef<(() => void) | null>(null);
  const flyToHallRef = useRef<((id: string) => void) | null>(null);
  const flyToClusterRef = useRef<(() => void) | null>(null);
  const skipFly = useRef(true);

  useEffect(() => {
    const sprite = clusterSpriteRef.current;
    if (!sprite) return;
    const pal = PALETTE[readFloorTheme()];
    const map = labelTexture((clusterName || "Cluster").toUpperCase(), 72, pal.label);
    sprite.material.map = map;
    sprite.material.needsUpdate = true;
  }, [clusterName]);

  useEffect(() => {
    rebuildRef.current?.();
  }, [layoutSig, nodeSig]);

  useEffect(() => {
    paintRef.current?.();
  }, [selectedIds, powerByRack]);

  useEffect(() => {
    if (skipFly.current) {
      skipFly.current = false;
      return;
    }
    if (focusHallId) flyToHallRef.current?.(focusHallId);
    else flyToClusterRef.current?.();
  }, [focusHallId]);

  const pokeRef = useRef<() => void>(() => {});
  useEffect(() => {
    pokeRef.current();
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    ensureStageBg();
    let themeName: StageTheme = readStageTheme();
    let pal: Palette = PALETTE[themeName];
    const look0 = currentLook(themeName);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(look0.bg);
    scene.fog = new THREE.Fog(look0.fog, 55, 200);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
    camera.position.set(2.4, 3.6, 5.8);

    const dpr = window.devicePixelRatio || 1;
    const renderer = createWebGLRenderer({ antialias: dpr < 1.5 });
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = look0.exposure;
    renderer.setClearColor(look0.bg);
    host.appendChild(renderer.domElement);

    const rig = mountStage(scene, themeName, 140);

    const floors = new THREE.Group();
    const labels = new THREE.Group();
    const rackNames = new THREE.Group();
    const racks = new THREE.Group();
    const net = new THREE.Group();
    scene.add(floors);
    scene.add(labels);
    scene.add(rackNames);
    scene.add(racks);
    scene.add(net);

    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x0a0a0a,
      metalness: 0.06,
      roughness: 0.86,
    });
    const frontMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.15,
      depthWrite: true,
    });
    const bodyGeo = new THREE.BoxGeometry(RACK_W * 0.9, RACK_H * 0.94, RACK_D);
    const faceGeo = new THREE.PlaneGeometry(RACK_W, RACK_H);
    const glowGeo = new THREE.BoxGeometry(RACK_W * 0.72, 0.008, 0.012);
    const slotGeos: THREE.BufferGeometry[] = [];
    const slotMats: THREE.Material[] = [];
    const partGeos: THREE.BufferGeometry[] = [];
    let rackTex: THREE.Texture | null = null;

    const box = (w: number, h: number, d: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      partGeos.push(geo);
      return geo;
    };
    const gGpuPcb = box(0.26, 0.11, 0.008);
    const gGpuShroud = box(0.24, 0.096, 0.04);
    const gFinger = box(0.07, 0.012, 0.004);
    const gFanRing = new THREE.TorusGeometry(0.028, 0.0045, 8, 18);
    partGeos.push(gFanRing);
    const gHub = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 12);
    partGeos.push(gHub);
    const gBlade = box(0.008, 0.024, 0.003);
    const gCpuSub = box(0.12, 0.12, 0.008);
    const gCpuLid = box(0.082, 0.082, 0.014);
    const gNotch = box(0.016, 0.016, 0.006);
    const gCap = box(0.012, 0.008, 0.006);
    const gDimm = box(0.2, 0.055, 0.008);
    const gChip = box(0.02, 0.016, 0.006);
    const gNic = box(0.22, 0.07, 0.01);
    const gPort = box(0.032, 0.022, 0.028);
    const gBmc = box(0.16, 0.09, 0.008);
    const gJack = box(0.028, 0.02, 0.022);
    const gBios = box(0.07, 0.07, 0.012);
    const gLeg = box(0.008, 0.016, 0.004);
    const gSw = box(0.3, 0.07, 0.012);
    const keepGeo = new Set<THREE.BufferGeometry>([bodyGeo, faceGeo, glowGeo, ...partGeos]);
    const keepMat = new Set<THREE.Material>([chassisMat, frontMat]);

    const releaseOwned = (root: THREE.Object3D) => {
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      root.traverse((obj) => {
        const geo = (obj as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (geo && !keepGeo.has(geo)) geos.add(geo);
        const material = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!material) return;
        const list = Array.isArray(material) ? material : [material];
        for (const entry of list) {
          if (entry && !keepMat.has(entry)) mats.add(entry);
        }
      });
      root.clear();
      geos.forEach((geo) => geo.dispose());
      mats.forEach((entry) => entry.dispose());
    };

    const std = (color: number, metal = 0.35, rough = 0.45, glow = 0) => {
      const mat = new THREE.MeshStandardMaterial({
        color,
        metalness: metal,
        roughness: rough,
        emissive: glow ? color : 0x000000,
        emissiveIntensity: glow,
      });
      mat.userData.baseEm = glow ? color : 0;
      mat.userData.baseEi = glow;
      slotMats.push(mat);
      return mat;
    };

    const buildPart = (kind: string) => {
      const group = new THREE.Group();
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rotX = 0) => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y, z);
        mesh.rotation.x = rotX;
        group.add(mesh);
        return mesh;
      };
      const fan = (x: number, y: number, z: number) => {
        add(gFanRing, std(0x2c2c2c, 0.55, 0.35), x, y, z);
        add(gHub, std(0x111111, 0.4, 0.4), x, y, z + 0.004, Math.PI / 2);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const blade = add(gBlade, std(0x9aa3ab, 0.4, 0.35), x + Math.cos(a) * 0.014, y + Math.sin(a) * 0.014, z + 0.003);
          blade.rotation.z = a;
        }
      };
      if (kind === "gpu") {
        add(gGpuPcb, std(0x1f7a3a, 0.12, 0.55), 0, 0, 0);
        add(gFinger, std(0xc6a15a, 0.7, 0.28, 0.25), 0, -0.056, 0.002);
        add(gGpuShroud, std(0x141414, 0.45, 0.4), 0, 0.004, 0.024);
        fan(-0.055, 0.004, 0.048);
        fan(0.055, 0.004, 0.048);
      } else if (kind === "cpu") {
        add(gCpuSub, std(0x1c6b34, 0.12, 0.5), 0, 0, 0);
        add(gCpuLid, std(0xe7edf2, 0.42, 0.32, 0.22), 0, 0, 0.01);
        add(gNotch, std(0x8b939c, 0.5, 0.3, 0.3), 0.03, 0.03, 0.018);
        for (const [x, y] of [[-0.046, -0.046], [0.046, -0.046], [-0.046, 0.046], [0.046, 0.046]] as const) {
          add(gCap, std(0x111111, 0.4, 0.4), x, y, 0.006);
        }
      } else if (kind === "mem") {
        add(gDimm, std(0x1c6b34, 0.12, 0.5), 0, 0, 0);
        for (let i = 0; i < 8; i++) add(gChip, std(0x141414, 0.45, 0.35), -0.078 + i * 0.022, 0.006, 0.006);
        add(gFinger, std(0xc6a15a, 0.75, 0.28, 0.3), 0, -0.026, 0.002);
      } else if (kind === "nic") {
        add(gNic, std(0x1a1a1a, 0.4, 0.4), 0, 0, 0);
        add(gPort, std(0xc5ccd4, 0.65, 0.28, 0.35), -0.04, 0, 0.016);
        add(gPort, std(0xc5ccd4, 0.65, 0.28, 0.35), 0.03, 0, 0.016);
        add(gChip, std(0x222222, 0.4, 0.4), 0.07, -0.012, 0.006);
      } else if (kind === "bmc") {
        add(gBmc, std(0x166534, 0.15, 0.48), 0, 0, 0);
        add(gChip, std(0x1a1a1a, 0.45, 0.35), 0.02, 0.008, 0.007);
        add(gJack, std(0xd5dbe3, 0.6, 0.3, 0.35), -0.05, -0.02, 0.012);
      } else if (kind === "bios") {
        add(gBios, std(0x111111, 0.4, 0.35), 0, 0, 0);
        for (let i = 0; i < 4; i++) {
          add(gLeg, std(0xc6a15a, 0.75, 0.28, 0.35), -0.04, -0.024 + i * 0.016, 0);
          add(gLeg, std(0xc6a15a, 0.75, 0.28, 0.35), 0.04, -0.024 + i * 0.016, 0);
        }
      } else {
        add(gSw, std(0x101820, 0.4, 0.42), 0, 0, 0);
        for (let i = 0; i < 8; i++) add(gPort, std(0x8fd0ff, 0.25, 0.35, 0.4), -0.12 + i * 0.034, 0, 0.014);
      }
      const bounds = new THREE.Box3().setFromObject(group);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const rimBox = new THREE.BoxGeometry(
        Math.max(size.x, 0.04) + 0.016,
        Math.max(size.y, 0.04) + 0.016,
        Math.max(size.z, 0.02) + 0.016,
      );
      const rimGeo = new THREE.EdgesGeometry(rimBox);
      rimBox.dispose();
      slotGeos.push(rimGeo);
      const rimMat = new THREE.LineBasicMaterial({ color: 0x3ddc84, toneMapped: false });
      slotMats.push(rimMat);
      const rim = new THREE.LineSegments(rimGeo, rimMat);
      rim.position.copy(center);
      rim.visible = false;
      rim.userData.isRim = true;
      group.add(rim);
      return group;
    };

    const bandPose = (kind: "compute" | "switch", index: number) => {
      const bands = kind === "switch" ? SWITCH_BANDS : COMPUTE_BANDS;
      const max = kind === "switch" ? 9 : 18;
      let slot = index;
      if (index >= 1 && index <= max) slot = index - 1;
      else if (index < 0 || index >= max) return null;
      const band = bands.find((row) => slot >= row.from && slot < row.from + row.count);
      if (!band) return null;
      const rowPct = band.height / band.count;
      const fromBottom = slot - band.from;
      const topPct = band.top + band.height - (fromBottom + 1) * rowPct;
      const y = RACK_H / 2 - ((topPct + rowPct / 2) / 100) * RACK_H;
      const h = (rowPct / 100) * RACK_H * 0.96;
      return { y, h, topPct, rowPct };
    };

    const paintTrayFaces = () => {
      if (!rackTex) return;
      racks.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const topPct = mesh.userData?.topPct as number | undefined;
        const rowPct = mesh.userData?.rowPct as number | undefined;
        if (topPct == null || rowPct == null || !mesh.material) return;
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (mat.map) return;
        mat.map = rackTex;
        mat.needsUpdate = true;
      });
    };

    let requestFrame = () => {};
    new THREE.TextureLoader().load(STENCIL_URL, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.premultiplyAlpha = false;
      frontMat.map = tex;
      frontMat.needsUpdate = true;
      rackTex = tex;
      paintTrayFaces();
      requestFrame();
    });

    let entries: Entry[] = [];
    let pitch = 28;
    let framed = false;

    const ringBox = new THREE.BoxGeometry(RACK_W + 0.08, RACK_H + 0.08, RACK_D + 0.08);
    const ringGeo = new THREE.EdgesGeometry(ringBox);
    ringBox.dispose();
    const selHex = themeName === "scc" ? pal.ring : 0x3ddc84;
    const hoverHex = themeName === "scc" ? pal.ring : 0xf4f4f4;
    const ring = new THREE.LineSegments(ringGeo, new THREE.LineBasicMaterial({ color: selHex, toneMapped: false }));
    ring.visible = false;
    scene.add(ring);
    const hoverRing = new THREE.LineSegments(ringGeo, new THREE.LineBasicMaterial({ color: hoverHex, transparent: true, opacity: 0.95, toneMapped: false }));
    hoverRing.visible = false;
    scene.add(hoverRing);
    let hoverRackId: string | null = null;
    let hoverBandId: string | null = null;
    let pickedBandId: string | null = null;

    const clusterSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: labelTexture((clusterNameRef.current || "Cluster").toUpperCase(), 72, pal.label),
        transparent: true,
        depthTest: false,
      }),
    );
    clusterSprite.scale.set(22, 5.5, 1);
    clusterSprite.position.set(0, 18.5, 0);
    clusterSpriteRef.current = clusterSprite;
    scene.add(clusterSprite);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.minDistance = 0.45;
    controls.maxDistance = 80;
    controls.target.set(0, 1.0, 0);

    const raycaster = new THREE.Raycaster();
    // Default line threshold is 1 world unit and steals the tray above the cursor.
    raycaster.params.Line.threshold = 0;
    const pointer = new THREE.Vector2();

    type Fly = { t: number; dur: number; fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 };
    let fly: Fly | null = null;

    const worldOf = (entry: Entry) => {
      const origin = hallOrigin(entry.hallIndex, pitch, hallsRef.current.length);
      const local = tileToWorld(entry.rack.x, entry.rack.y, entry.width, entry.depth);
      return { x: origin.x + local.x, z: origin.z + local.z };
    };

    const disposeRacks = () => {
      for (const child of [...racks.children]) {
        racks.remove(child);
        releaseOwned(child);
      }
      slotGeos.length = 0;
      slotMats.length = 0;
    };

    const addSlots = (group: THREE.Group, entry: Entry) => {
      const nodes = [...(nodesRef.current?.[entry.rack.id] || [])].sort(
        (a, b) => a.index - b.index || a.kind.localeCompare(b.kind),
      );
      if (!nodes.length) return;
      const faceZ = RACK_D / 2 + 0.004;
      nodes.forEach((node) => {
        const pose = bandPose(node.kind, node.index);
        if (!pose) return;
        const homeZ = faceZ + 0.012;
        const slot = new THREE.Group();
        slot.position.set(0, pose.y, homeZ);
        slot.userData = {
          isNode: true,
          nodeId: node.id,
          rackId: entry.rack.id,
          entryIndex: group.userData.entryIndex,
          homeZ,
          slide: 0,
        };
        const mat = new THREE.MeshStandardMaterial({
          color: 0x141414,
          metalness: 0.45,
          roughness: 0.5,
          emissive: 0x14301c,
          emissiveIntensity: 0,
        });
        slotMats.push(mat);
        const bodyGeo = new THREE.BoxGeometry(RACK_W * 0.9, Math.max(0.016, pose.h * 0.72), 0.012);
        slotGeos.push(bodyGeo);
        const body = new THREE.Mesh(bodyGeo, mat);
        body.position.z = -0.02;
        body.visible = false;
        body.userData = { isNode: true, nodeId: node.id };
        slot.add(body);
        // Same rack photo as the face. UVs keep this band so the sled is that node, not a new drawing.
        const faceMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          map: rackTex || null,
        });
        slotMats.push(faceMat);
        const trayGeo = new THREE.PlaneGeometry(RACK_W, Math.max(0.02, pose.h));
        const uv = trayGeo.attributes.uv;
        const v0 = 1 - (pose.topPct + pose.rowPct) / 100;
        const v1 = 1 - pose.topPct / 100;
        for (let i = 0; i < uv.count; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
        uv.needsUpdate = true;
        const trayFace = new THREE.Mesh(trayGeo, faceMat);
        slotGeos.push(trayFace.geometry);
        trayFace.position.z = 0.02;
        trayFace.renderOrder = 3;
        trayFace.visible = false;
        trayFace.userData = { isNode: true, nodeId: node.id, topPct: pose.topPct, rowPct: pose.rowPct };
        slot.add(trayFace);
        const glowMat = new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.9 });
        slotMats.push(glowMat);
        const glow = new THREE.Mesh(glowGeo, glowMat);
        glow.position.set(0, -pose.h * 0.36, 0.02);
        glow.scale.x = 0.02;
        glow.visible = false;
        slot.add(glow);
        const specs = node.kind === "switch" ? SWITCH_PARTS : COMPUTE_PARTS;
        const parts: THREE.Object3D[] = [];
        for (const spec of specs) {
          const part = buildPart(spec.kind);
          part.visible = false;
          part.userData = { phase: spec.phase, homeX: spec.x, homeY: spec.y, pop: 0 };
          const spr = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: labelTexture(spec.label, 64, "#f4fff4"),
              transparent: true,
            }),
          );
          spr.scale.set(0.2, 0.05, 1);
          spr.position.set(0, 0.14, 0.08);
          slotMats.push(spr.material);
          part.add(spr);
          slot.add(part);
          parts.push(part);
        }
        const tag = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: labelTexture(node.label, 64, "#f4f4f4"),
            transparent: true,
          }),
        );
        tag.scale.set(0.08, 0.022, 1);
        tag.position.set(0, pose.h * 0.7, 0.03);
        tag.visible = false;
        slotMats.push(tag.material);
        slot.add(tag);
        const gapMat = new THREE.MeshBasicMaterial({ color: 0x101216, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        slotMats.push(gapMat);
        const gap = new THREE.Mesh(new THREE.PlaneGeometry(RACK_W * 0.92, Math.max(0.02, pose.h * 0.92)), gapMat);
        slotGeos.push(gap.geometry);
        // Just in front of the photo, always behind the sled (sled rest is faceZ + 0.032).
        gap.position.set(0, pose.y, faceZ + 0.006);
        gap.renderOrder = 1;
        gap.visible = false;
        group.add(gap);
        slot.userData.bodyMat = mat;
        slot.userData.glow = glow;
        slot.userData.parts = parts;
        slot.userData.tag = tag;
        slot.userData.gap = gap;
        slot.userData.face = trayFace;
        slot.userData.body = body;
        group.add(slot);
      });
    };

    let slotsMoving = false;
    const animateSlots = () => {
      const focus = focusNodeRef.current || null;
      const prog = progressRef.current || {};
      const phases = phasesRef.current;
      slotsMoving = false;
      const picked = new Set(phases || []);
      racks.traverse((obj) => {
        const data = obj.userData;
        if (!data?.isNode || data.homeZ == null || !data.bodyMat) return;
        const open = focus === data.nodeId;
        const home = data.homeZ as number;
        const slide = Number(data.slide) || 0;
        const next = slide + ((open ? 1 : 0) - slide) * 0.14;
        data.slide = next;
        if (Math.abs(next - (open ? 1 : 0)) > 0.004) slotsMoving = true;
        obj.position.z = home + next * 0.28;
        const amount = prog[data.nodeId as string] || 0;
        const bodyMat = data.bodyMat as THREE.MeshStandardMaterial;
        bodyMat.emissiveIntensity = amount > 0 ? 0.12 + amount * 0.4 : 0;
        const glow = data.glow as THREE.Mesh;
        glow.visible = amount > 0.01;
        glow.scale.x = Math.max(0.02, amount);
        glow.position.x = ((amount - 1) * RACK_W * 0.36) / 2;
        const tag = data.tag as THREE.Sprite | undefined;
        if (tag) tag.visible = next > 0.35;
        const gap = data.gap as THREE.Mesh | undefined;
        if (gap) gap.visible = next > 0.2;
        const face = data.face as THREE.Mesh | undefined;
        if (face) face.visible = next > 0.04;
        const sled = data.body as THREE.Mesh | undefined;
        if (sled) sled.visible = next > 0.04;
        const parts = (data.parts as THREE.Object3D[]) || [];
        const chosenParts = parts.filter((part) => {
          const phase = String(part.userData.phase || "");
          return open && (picked.has(phase) || (phase === "nic" && (picked.has("nic") || picked.has("nic_mode"))));
        });
        const alone = chosenParts.length === 1;
        parts.forEach((part) => {
          const chosen = chosenParts.includes(part);
          const pop = Number(part.userData.pop) || 0;
          const popNext = pop + ((chosen ? 1 : 0) - pop) * 0.16;
          part.userData.pop = popNext;
          if (Math.abs(popNext - (chosen ? 1 : 0)) > 0.004) slotsMoving = true;
          part.visible = popNext > 0.03;
          const homeX = alone ? 0 : Number(part.userData.homeX);
          const homeY = alone ? 0.02 : Number(part.userData.homeY);
          part.position.set(homeX * popNext, homeY * popNext, 0.03 + popNext * 0.4);
          part.traverse((child) => {
            if (child.userData?.isRim) {
              child.visible = chosen;
              return;
            }
            const mesh = child as THREE.Mesh;
            const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
            if (!mat?.emissive || child instanceof THREE.Sprite) return;
            const baseEm = Number(mat.userData.baseEm) || 0;
            const baseEi = Number(mat.userData.baseEi) || 0;
            if (chosen) {
              mat.emissive.setHex(0x145c32);
              mat.emissiveIntensity = Math.max(baseEi, 0.16);
            } else {
              mat.emissive.setHex(baseEm);
              mat.emissiveIntensity = baseEi;
            }
          });
        });
      });
    };

    const frameRacks = () => {
      fly = null;
      if (!entries.length) {
        camera.position.set(2.2, 2.6, 8);
        controls.target.set(0, 1.2, 0);
      } else {
        const p = worldOf(entries[0]);
        if (entries.length === 1) {
          camera.position.set(p.x + 1.6, 2.4, p.z + 6.2);
          controls.target.set(p.x, RACK_H * 0.45, p.z);
        } else {
          // Keep the horizon in the upper third so the dusk band is in frame.
          camera.position.set(p.x + 2.4, 3.8, p.z + 14);
          controls.target.set(p.x, 1.2, p.z);
        }
      }
      camera.lookAt(controls.target);
      releaseOrbit(controls);
    };

    const rebuild = () => {
      const hs = hallsRef.current;
      pitch = campusPitch(hs);
      entries = [];
      hs.forEach((hall, hallIndex) => {
        for (const rack of hall.racks) {
          entries.push({
            rack,
            hallId: hall.id,
            hallIndex,
            width: hall.width_tiles,
            depth: hall.depth_tiles,
            barUsed: 0,
            barSpare: 0,
          });
        }
      });

      releaseOwned(floors);
      releaseOwned(labels);
      releaseOwned(rackNames);
      hs.forEach((hall, hallIndex) => {
        const origin = hallOrigin(hallIndex, pitch, hs.length);
        const fw = hall.width_tiles * TILE;
        const fd = hall.depth_tiles * TILE;
        const stageLook = currentLook(readStageTheme());
        const floor = new THREE.Mesh(
          new THREE.PlaneGeometry(fw, fd),
          new THREE.MeshStandardMaterial({ color: stageLook.floor, metalness: 0.08, roughness: 0.9 }),
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.set(origin.x, 0, origin.z);
        floor.userData = { isFloor: true, hallId: hall.id };
        floors.add(floor);
        const grid = new THREE.GridHelper(Math.max(fw, fd), Math.max(hall.width_tiles, hall.depth_tiles), stageLook.gridMajor, stageLook.gridMinor);
        grid.position.set(origin.x, 0.01, origin.z);
        grid.raycast = () => {};
        floors.add(grid);
        const edgeBox = new THREE.BoxGeometry(fw, 0.02, fd);
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(edgeBox),
          new THREE.LineBasicMaterial({ color: pal.hallEdge, transparent: true, opacity: 0.55 }),
        );
        edgeBox.dispose();
        edge.position.set(origin.x, 0.02, origin.z);
        floors.add(edge);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(hall.name, 48, pal.label), transparent: true, depthTest: false }));
        sprite.position.set(origin.x, 3.15, origin.z);
        sprite.scale.set(5.4, 1.35, 1);
        sprite.userData = { isHallLabel: true, hallId: hall.id };
        labels.add(sprite);
      });

      entries.forEach((entry) => {
        const tag = shortRackName(entry.rack.name);
        const tex = labelTexture(tag, 54, pal.label);
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
        const pos = worldOf(entry);
        spr.position.set(pos.x, RACK_H + 0.48, pos.z);
        const nameW = Math.min(5.2, Math.max(2.6, tag.length * 0.32));
        spr.scale.set(nameW, 0.7, 1);
        spr.userData = { isRackName: true, nameW };
        rackNames.add(spr);
      });

      disposeRacks();
      net.clear();
      entries.forEach((entry, i) => {
        const g = new THREE.Group();
        g.userData = { isRack: true, entryIndex: i, rackId: entry.rack.id };
        const body = new THREE.Mesh(bodyGeo, chassisMat);
        const face = new THREE.Mesh(faceGeo, frontMat);
        face.position.z = RACK_D / 2 + 0.004;
        g.add(body);
        g.add(face);
        addSlots(g, entry);
        addClickBands(g, entry, i);
        racks.add(g);
      });
      paint();
      if (!framed) {
        frameRacks();
        framed = true;
      }
      requestFrame();
    };

    const addClickBands = (group: THREE.Group, entry: Entry, entryIndex: number) => {
      const marks: THREE.Object3D[] = [];
      const pickMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      slotMats.push(pickMat);
      const kinds: Array<["compute" | "switch", number, number]> = [
        ["compute", 18, 0x3ddc84],
        ["switch", 9, 0x5ec8ff],
      ];
      for (const [kind, count, color] of kinds) {
        for (let slot = 0; slot < count; slot++) {
          // bandPose maps a 1-based index onto slot index-1. Pass slot+1 so 0..n-1 stay unique.
          const pose = bandPose(kind, slot + 1);
          if (!pose) continue;
          const band = new THREE.Group();
          const bandId = `${entry.rack.id}:${kind}:${slot}`;
          band.position.set(0, pose.y, RACK_D / 2 + 0.02);
          band.userData = {
            isNode: true,
            nodeId: bandId,
            bandId,
            kind,
            homeZ: RACK_D / 2 + 0.02,
            entryIndex,
          };
          band.visible = false;
          const edgeMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9, toneMapped: false });
          slotMats.push(edgeMat);
          const markW = RACK_W * 0.9;
          const markH = Math.max(0.014, pose.h * 0.62);
          const edgeGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-markW / 2, -markH / 2, 0.02),
            new THREE.Vector3(markW / 2, -markH / 2, 0.02),
            new THREE.Vector3(markW / 2, markH / 2, 0.02),
            new THREE.Vector3(-markW / 2, markH / 2, 0.02),
          ]);
          slotGeos.push(edgeGeo);
          const edge = new THREE.LineLoop(edgeGeo, edgeMat);
          edge.userData.isMark = true;
          edge.raycast = () => {};
          const pickGeo = new THREE.BoxGeometry(RACK_W * 0.9, Math.max(0.012, pose.h * 0.9), 0.008);
          slotGeos.push(pickGeo);
          const pick = new THREE.Mesh(pickGeo, pickMat);
          band.add(edge, pick);
          group.add(band);
          marks.push(band);
        }
      }
      group.userData.marks = marks;
    };

    const paint = () => {
      const selected = new Set(selectedRef.current);
      let ringOn = false;
      entries.forEach((entry, i) => {
        const mesh = racks.children[i];
        if (!mesh) return;
        const pos = worldOf(entry);
        const yaw = THREE.MathUtils.degToRad(entry.rack.rotation);
        mesh.position.set(pos.x, RACK_H / 2, pos.z);
        mesh.rotation.set(0, yaw, 0);
        mesh.userData.entryIndex = i;
        const isSel = selected.has(entry.rack.id);
        if (isSel && selected.size === 1) {
          ring.position.set(pos.x, RACK_H / 2, pos.z);
          ring.rotation.y = yaw;
          ring.visible = true;
          ringOn = true;
        }
      });
      if (!ringOn) ring.visible = false;
    };

    const paintBars = () => {
      /* power fill lives on the stencil panel after a rack click */
    };

    const applyPalette = (next: Palette, theme: StageTheme) => {
      pal = next;
      themeName = theme;
      const look = currentLook(theme);
      rig.apply(theme);
      renderer.setClearColor(look.bg);
      renderer.toneMappingExposure = look.exposure;
      floors.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.userData?.isFloor && mesh.material && !Array.isArray(mesh.material)) {
          (mesh.material as THREE.MeshStandardMaterial).color.setHex(look.floor);
        }
        if (obj instanceof THREE.GridHelper) {
          const grid = obj;
          const gm = Array.isArray(grid.material) ? grid.material : [grid.material];
          const major = gm[0] as THREE.LineBasicMaterial | undefined;
          const minor = gm[1] as THREE.LineBasicMaterial | undefined;
          major?.color.setHex(look.gridMajor);
          minor?.color.setHex(look.gridMinor);
        }
      });
      const selectedRing = theme === "scc" ? pal.ring : 0x3ddc84;
      const hoverRingColor = theme === "scc" ? pal.ring : 0xf4f4f4;
      (ring.material as THREE.LineBasicMaterial).color.setHex(selectedRing);
      (hoverRing.material as THREE.LineBasicMaterial).color.setHex(hoverRingColor);
      (ghost.material as THREE.MeshBasicMaterial).color.setHex(pal.ghost);
      const map = labelTexture((clusterNameRef.current || "Cluster").toUpperCase(), 72, pal.label);
      clusterSprite.material.map = map;
      clusterSprite.material.needsUpdate = true;
      requestFrame();
    };

    rebuildRef.current = rebuild;
    paintRef.current = paint;
    rebuild();

    const themeWatch = new MutationObserver(() => {
      const theme = readStageTheme();
      const next = PALETTE[theme];
      if (next === pal && theme === themeName) return;
      applyPalette(next, theme);
      rebuild();
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const onBg = () => applyPalette(pal, readStageTheme());
    window.addEventListener(STAGE_BG_EVENT, onBg);

    const setPointer = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const netFrom = (obj: THREE.Object3D, point: THREE.Vector3) => {
      let o: THREE.Object3D | null = obj;
      while (o) {
        if (o.userData.netId) {
          return {
            kind: "net" as const,
            netId: o.userData.netId as string,
            netRole: (o.userData.netRole as string) || "switch",
            hallId: o.userData.hallId as string | undefined,
            point,
          };
        }
        o = o.parent;
      }
      return null;
    };

    const hit = (event: PointerEvent) => {
      setPointer(event);
      raycaster.setFromCamera(pointer, camera);
      const rackHits = raycaster.intersectObjects(racks.children, true);
      for (const h of rackHits) {
        let hidden = false;
        for (let p: THREE.Object3D | null = h.object; p; p = p.parent) {
          if (!p.visible) {
            hidden = true;
            break;
          }
        }
        if (hidden) continue;
        let o: THREE.Object3D | null = h.object;
        while (o) {
          if (o.userData.isNode && o.userData.homeZ != null) {
            const idx = Number(o.userData.entryIndex);
            if (entries[idx]) {
              return {
                kind: "node" as const,
                entry: entries[idx],
                nodeId: String(o.userData.nodeId),
                point: h.point,
              };
            }
          }
          if (o.userData.isRack) {
            const idx = Number(o.userData.entryIndex);
            if (entries[idx]) return { kind: "rack" as const, entry: entries[idx], point: h.point };
          }
          o = o.parent;
        }
      }
      const netHits = raycaster.intersectObjects(net.children, true);
      for (const h of netHits) {
        const found = netFrom(h.object, h.point);
        if (found) return found;
      }
      const hits = raycaster.intersectObjects([...floors.children, ...labels.children], false);
      for (const h of hits) {
        if (h.object.userData.isHallLabel && h.object.userData.hallId) {
          return { kind: "hall" as const, hallId: h.object.userData.hallId as string, point: h.point };
        }
        if (h.object.userData.isFloor) {
          return { kind: "floor" as const, hallId: h.object.userData.hallId as string, point: h.point };
        }
      }
      return null;
    };

    const tileOnHall = (hallId: string, point: THREE.Vector3) => {
      const hs = hallsRef.current;
      const idx = hs.findIndex((h) => h.id === hallId);
      if (idx < 0) return null;
      const hall = hs[idx];
      const origin = hallOrigin(idx, pitch, hs.length);
      const tile = worldToTile(point.x - origin.x, point.z - origin.z, hall.width_tiles, hall.depth_tiles);
      if (tile.x < 0 || tile.y < 0 || tile.x >= hall.width_tiles || tile.y >= hall.depth_tiles) return null;
      return tile;
    };

    const occupied = (hallId: string) =>
      new Set(
        hallsRef.current.find((h) => h.id === hallId)?.racks.map((r) => `${r.x},${r.y}`) ?? [],
      );

    const flyToHall = (hallId: string) => {
      if (focusNodeRef.current) return;
      const hs = hallsRef.current;
      const idx = hs.findIndex((h) => h.id === hallId);
      if (idx < 0) return;
      const origin = hallOrigin(idx, pitch, hs.length);
      const hall = hs[idx];
      const close = hall.racks.length <= 2;
      fly = {
        t: 0,
        dur: 0.7,
        fromP: camera.position.clone(),
        toP: new THREE.Vector3(origin.x + (close ? 1.6 : 2.4), close ? 2.4 : 3.8, origin.z + (close ? 6.2 : 14)),
        fromT: controls.target.clone(),
        toT: new THREE.Vector3(origin.x, close ? RACK_H * 0.45 : 1.2, origin.z),
      };
      holdOrbit(controls);
    };
    flyToHallRef.current = flyToHall;
    flyToClusterRef.current = () => {
      frameRacks();
    };

    let dragIndex: number | null = null;
    let dragMoved = false;
    let startX = 0;
    let startY = 0;
    const ghost = new THREE.Mesh(
      new THREE.BoxGeometry(RACK_W, 0.04, RACK_D),
      new THREE.MeshBasicMaterial({ color: pal.ghost, transparent: true, opacity: 0.45 }),
    );
    ghost.visible = false;
    scene.add(ghost);

    const onDown = (event: PointerEvent) => {
      requestFrame();
      if (event.button !== 0) return;
      startX = event.clientX;
      startY = event.clientY;
      dragMoved = false;
      dragIndex = null;
      if (placeRef.current) return;
      const found = hit(event);
      if (found?.kind === "rack" && editRef.current && classify(controls.getDistance(), pitch) === "rack") {
        dragIndex = entries.findIndex((e) => e.rack.id === found.entry.rack.id);
        controls.enabled = false;
        host.setPointerCapture(event.pointerId);
      }
    };

    const onMove = (event: PointerEvent) => {
      requestFrame();
      if (placeRef.current) {
        host.style.cursor = "crosshair";
        const found = hit(event);
        if (found?.kind === "floor") {
          const tile = tileOnHall(found.hallId, found.point);
          if (tile && !occupied(found.hallId).has(`${tile.x},${tile.y}`)) {
            const hs = hallsRef.current;
            const idx = hs.findIndex((h) => h.id === found.hallId);
            const origin = hallOrigin(idx, pitch, hs.length);
            const local = tileToWorld(tile.x, tile.y, hs[idx].width_tiles, hs[idx].depth_tiles);
            ghost.visible = true;
            ghost.position.set(origin.x + local.x, 0.03, origin.z + local.z);
            return;
          }
        }
        ghost.visible = false;
        return;
      }
      ghost.visible = false;
      if (dragIndex == null) {
        const hovered = hit(event);
        hoverRackId = hovered && (hovered.kind === "rack" || hovered.kind === "node") ? hovered.entry.rack.id : null;
        hoverBandId = hovered?.kind === "node" ? hovered.nodeId : null;
        host.style.cursor = hovered?.kind === "rack" || hovered?.kind === "node" || hovered?.kind === "net" ? "pointer" : "grab";
        return;
      }
      if (!dragMoved && Math.hypot(event.clientX - startX, event.clientY - startY) > 5) dragMoved = true;
      if (!dragMoved) return;
      const found = hit(event);
      const entry = entries[dragIndex];
      const mesh = racks.children[dragIndex];
      if (found?.kind === "floor" && found.hallId === entry.hallId && mesh) {
        const tile = tileOnHall(entry.hallId, found.point);
        if (!tile) return;
        const origin = hallOrigin(entry.hallIndex, pitch, hallsRef.current.length);
        const local = tileToWorld(tile.x, tile.y, entry.width, entry.depth);
        mesh.position.set(origin.x + local.x, RACK_H / 2, origin.z + local.z);
        mesh.rotation.set(0, THREE.MathUtils.degToRad(entry.rack.rotation), 0);
      }
    };

    const aimAtRack = (index: number) => {
      // pointerup reaches us before OrbitControls clears its drag. holdOrbit
      // owns the camera until the dolly ends, so leftover damping cannot tug it.
      const mesh = racks.children[index];
      if (!mesh) return;
      // Hall shots leave the trays a few pixels tall. Step onto this rack's own +Z face
      // far enough that the full 2.42 m stencil fits a 42° vertical FOV.
      if (camera.position.distanceTo(mesh.position) < 4.3) return;
      const q = new THREE.Quaternion();
      mesh.getWorldQuaternion(q);
      const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const toT = mesh.position.clone();
      // maxPolarAngle is π/2 − 0.06. At 4.05 m, tan(0.06)*4.05 ≈ 0.25 m is the
      // lowest lift that update() will not pop upward when the fly ends.
      fly = {
        t: 0,
        dur: 0.8,
        fromP: camera.position.clone(),
        toP: toT.clone().addScaledVector(axis, 4.05).add(new THREE.Vector3(0, 0.36, 0)),
        fromT: controls.target.clone(),
        toT,
      };
      holdOrbit(controls);
    };

    const onUp = (event: PointerEvent) => {
      requestFrame();
      if (event.button !== 0 && event.type === "pointerup") return;
      if (!fly) controls.enabled = true;
      ghost.visible = false;
      const level = classify(controls.getDistance(), pitch);
      if (placeRef.current) {
        const found = hit(event);
        if (found?.kind === "floor") {
          const tile = tileOnHall(found.hallId, found.point);
          if (tile && !occupied(found.hallId).has(`${tile.x},${tile.y}`)) {
            onPlaceRef.current(found.hallId, tile.x, tile.y);
          }
        }
        dragIndex = null;
        dragMoved = false;
        return;
      }
      const found = hit(event);
      if (dragIndex != null && dragMoved) {
        const entry = entries[dragIndex];
        if (found?.kind === "floor" && found.hallId === entry.hallId) {
          const tile = tileOnHall(entry.hallId, found.point);
          if (tile) onMoveRef.current(entry.rack.id, tile.x, tile.y);
          else paint();
        } else paint();
      } else if (!dragMoved) {
        const additive = event.ctrlKey || event.metaKey || event.shiftKey;
        if (found?.kind === "node") {
          pickedBandId = found.nodeId;
          onSelectRef.current(found.entry.rack.id);
          onSelectNodeRef.current?.(found.entry.rack.id, found.nodeId);
          aimAtRack(entries.findIndex((entry) => entry.rack.id === found.entry.rack.id));
        } else if (found?.kind === "rack") {
          onSelectRef.current(found.entry.rack.id, { additive });
          if (!additive) aimAtRack(entries.findIndex((entry) => entry.rack.id === found.entry.rack.id));
        } else if (found?.kind === "hall") {
          onFocusHallRef.current(found.hallId);
        } else if (found?.kind === "net") {
          onSelectNetRef.current?.({ id: found.netId, role: found.netRole, hallId: found.hallId });
        } else if (found?.kind === "floor") {
          if (level === "rack" && !additive) onSelectRef.current(null);
          else onFocusHallRef.current(found.hallId);
        }
      }
      dragIndex = null;
      dragMoved = false;
    };

    const onLeave = () => {
      requestFrame();
      dragIndex = null;
      dragMoved = false;
      hoverRackId = null;
      hoverBandId = null;
      if (!fly) controls.enabled = true;
      ghost.visible = false;
    };

    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointerleave", onLeave);

    const resize = () => {
      const { clientWidth, clientHeight } = host;
      if (!clientWidth || !clientHeight) return;
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight, false);
      requestFrame();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let lastLevel: ZoomLevel | null = null;
    let aimedNode = "";
    const faceQuat = new THREE.Quaternion();
    const faceAxis = new THREE.Vector3();
    let lastHall: string | null = null;
    let loopOn = false;
    let stopped = false;
    let raf = 0;
    let snowTimer = 0;
    const clock = new THREE.Clock();
    const tick = () => {
      const dt = Math.min(0.05, clock.getDelta());
      let damping = false;
      if (fly) {
        if (!stepCameraFly(camera, controls, fly, dt)) fly = null;
      }
      if (!fly) damping = controls.update();
      const distance = controls.getDistance();
      const level = classify(distance, pitch);
      clusterSprite.visible = level === "cluster" && hallsRef.current.length > 1;
      labels.visible = level !== "rack";
      rackNames.visible = true;
      const nameScale = level === "rack" ? 1 : 0.78;
      rackNames.children.forEach((ch) => {
        const w = Number(ch.userData.nameW) || 3.2;
        ch.scale.set(w * nameScale, 0.7 * nameScale, 1);
      });
      net.visible = net.children.length > 0;
      const nearest = (() => {
        let bestId: string | null = null;
        let bestD = Infinity;
        const hallsNow = hallsRef.current;
        for (let i = 0; i < hallsNow.length; i++) {
          const o = hallOrigin(i, pitch, hallsNow.length);
          const d = Math.hypot(controls.target.x - o.x, controls.target.z - o.z);
          if (d < bestD) {
            bestD = d;
            bestId = hallsNow[i].id;
          }
        }
        return bestId;
      })();
      if (level !== lastLevel || nearest !== lastHall) {
        lastLevel = level;
        lastHall = nearest;
        onViewRef.current({ level, hallId: nearest, distance });
      }
      paintBars();
      animateSlots();
      const selectedNow = new Set(selectedRef.current);
      if (hoverRackId && !selectedNow.has(hoverRackId)) {
        const hoverIndex = entries.findIndex((entry) => entry.rack.id === hoverRackId);
        const hoverMesh = hoverIndex >= 0 ? racks.children[hoverIndex] : null;
        if (hoverMesh) {
          hoverRing.position.copy(hoverMesh.position);
          hoverRing.rotation.copy(hoverMesh.rotation);
          hoverRing.visible = true;
        } else hoverRing.visible = false;
      } else hoverRing.visible = false;
      entries.forEach((entry, index) => {
        const mesh = racks.children[index];
        const marks = mesh?.userData.marks as THREE.Object3D[] | undefined;
        const show = selectedNow.has(entry.rack.id);
        marks?.forEach((band) => {
          band.visible = show;
          const edge = band.children.find((child) => child.userData?.isMark) as THREE.LineSegments | undefined;
          const mat = edge?.material as THREE.LineBasicMaterial | undefined;
          if (!mat) return;
          const hot = band.userData.bandId === hoverBandId || band.userData.bandId === pickedBandId;
          mat.opacity = hot ? 1 : 0.62;
        });
      });
      const wantNode = focusNodeRef.current || null;
      const wantClose = !!(wantNode && (phasesRef.current?.length || 0) > 0);
      const aimKey = wantNode ? `${wantNode}:${wantClose ? "part" : "tray"}` : "";
      if (aimKey !== aimedNode) {
        aimedNode = aimKey;
        if (wantNode) {
          let aimed = false;
          racks.traverse((obj) => {
            if (aimed || obj.userData?.nodeId !== wantNode || obj.userData.homeZ == null || !obj.parent) return;
            obj.parent.updateWorldMatrix(true, false);
            const home = obj.userData.homeZ as number;
            const dest = obj.position.clone();
            dest.z = home + 0.28;
            dest.applyMatrix4(obj.parent.matrixWorld);
            obj.parent.getWorldQuaternion(faceQuat);
            faceAxis.set(0, 0, 1).applyQuaternion(faceQuat);
            // Rack face is local +Z. Sit the camera on that axis so the stencil stays head-on.
            // Lift keeps polar angle under maxPolarAngle (π/2 − 0.06) at this distance.
            const dist = wantClose ? 2.05 : 2.05;
            const lift = wantClose ? 0.55 : 0.28;
            const aim = dest.clone().addScaledVector(faceAxis, wantClose ? 0.18 : 0);
            if (wantClose) aim.y -= 0.1;
            // A little to the side on the tray shot so the sled is seen leaving the bay.
            const side = new THREE.Vector3(1, 0, 0).applyQuaternion(faceQuat);
            fly = {
              t: 0,
              dur: 0.8,
              fromP: camera.position.clone(),
              toP: aim.clone().addScaledVector(faceAxis, dist).add(new THREE.Vector3(0, lift, 0)).addScaledVector(side, wantClose ? 0 : 0.55),
              fromT: controls.target.clone(),
              toT: aim,
            };
            holdOrbit(controls);
            aimed = true;
          });
        }
      }
      rig.follow(camera);
      renderer.render(scene, camera);
      const drifting = readStageTheme() === "christmas" && readStageBg() === "dusk";
      if (stopped) loopOn = false;
      else if (fly || damping || slotsMoving || dragIndex !== null) raf = requestAnimationFrame(tick);
      else if (drifting) {
        // Yard snow is time-based. A slow tick keeps the drift without pinning the page.
        snowTimer = window.setTimeout(() => {
          snowTimer = 0;
          if (stopped) loopOn = false;
          else raf = requestAnimationFrame(tick);
        }, 80);
      } else loopOn = false;
    };
    const kick = () => {
      if (stopped) return;
      if (snowTimer) {
        window.clearTimeout(snowTimer);
        snowTimer = 0;
        loopOn = false;
      }
      if (loopOn) return;
      loopOn = true;
      clock.getDelta();
      raf = requestAnimationFrame(tick);
    };
    requestFrame = kick;
    pokeRef.current = kick;
    const onControl = () => kick();
    controls.addEventListener("start", onControl);
    controls.addEventListener("change", onControl);
    const onWheelKick = () => kick();
    renderer.domElement.addEventListener("wheel", onWheelKick, { passive: true });
    kick();

    return () => {
      stopped = true;
      loopOn = false;
      pokeRef.current = () => {};
      requestFrame = () => {};
      if (snowTimer) window.clearTimeout(snowTimer);
      cancelAnimationFrame(raf);
      controls.removeEventListener("start", onControl);
      controls.removeEventListener("change", onControl);
      renderer.domElement.removeEventListener("wheel", onWheelKick);
      themeWatch.disconnect();
      window.removeEventListener(STAGE_BG_EVENT, onBg);
      rig.dispose();
      ro.disconnect();
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointerleave", onLeave);
      controls.dispose();
      disposeRacks();
      releaseOwned(floors);
      releaseOwned(labels);
      releaseOwned(rackNames);
      ringGeo.dispose();
      (ring.material as THREE.Material).dispose();
      (hoverRing.material as THREE.Material).dispose();
      ghost.geometry.dispose();
      (ghost.material as THREE.Material).dispose();
      clusterSprite.material.map = null;
      clusterSprite.material.dispose();
      bodyGeo.dispose();
      faceGeo.dispose();
      glowGeo.dispose();
      chassisMat.dispose();
      frontMat.map?.dispose();
      frontMat.dispose();
      while (partGeos.length) partGeos.pop()?.dispose();
      releaseRenderer(renderer);
      rebuildRef.current = null;
      paintRef.current = null;
      flyToHallRef.current = null;
      flyToClusterRef.current = null;
    };
  }, []);

  return <div ref={hostRef} className="cluster-canvas" data-place={placeMode} />;
}

"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { CameraFly } from "@/lib/cameraFly";
import { holdOrbit, releaseOrbit, stepCameraFly } from "@/lib/cameraFly";
import type { FloorNode } from "@/lib/firmware";
import { STAGE_BG_EVENT, ensureStageBg, readStageBg } from "@/lib/stageBg";
import { currentLook, mountStage, readStageTheme } from "@/lib/stageLook";
import { createWebGLRenderer, releaseRenderer } from "@/lib/webglRenderer";

const RACK_W = 0.72;
const RACK_D = 1.08;
const RACK_H = 2.42;
const STENCIL = "/racks/gb300-stencil-cutout.png?v=1";

const COMPUTE_BANDS = [
  { from: 0, count: 9, top: 58.05, height: 15.15 },
  { from: 9, count: 9, top: 23.4, height: 18.0 },
];
const SWITCH_BANDS = [
  { from: 0, count: 5, top: 42.2, height: 15.6 },
  { from: 5, count: 4, top: 12.8, height: 8.8 },
];

export type FwRack = { id: string; name: string; serial: string };

type Props = {
  racks: FwRack[];
  nodes: FloorNode[];
  selectedRackIds: string[];
  selectedNodeIds: string[];
  /** Checked parts. Any selection opens the bench and rims those meshes. */
  parts: string[];
  /** Hovered or selected part. nic_mode lights the NIC mesh. */
  hotId: string | null;
  onToggleRack: (id: string) => void;
  onToggleNode: (id: string) => void;
  onHoverPart: (id: string | null) => void;
  onPickPart: (id: string) => void;
};

type Pose = { y: number; h: number; topPct: number; rowPct: number; slot: number };

function bandPose(kind: "compute" | "switch", index: number): Pose | null {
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
  return { y, h, topPct, rowPct, slot };
}

function cropUvs(geo: THREE.BufferGeometry, pose: Pose) {
  const uv = geo.attributes.uv;
  const v0 = 1 - (pose.topPct + pose.rowPct) / 100;
  const v1 = 1 - pose.topPct / 100;
  for (let i = 0; i < uv.count; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
  uv.needsUpdate = true;
}

export function FirmwareStage({
  racks,
  nodes,
  selectedRackIds,
  selectedNodeIds,
  parts,
  hotId,
  onToggleRack,
  onToggleNode,
  onHoverPart,
  onPickPart,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const racksRef = useRef(racks);
  const nodesRef = useRef(nodes);
  const selRackRef = useRef(selectedRackIds);
  const selNodeRef = useRef(selectedNodeIds);
  const partsRef = useRef(parts);
  const hotRef = useRef(hotId);
  const hoverRef = useRef(onHoverPart);
  const pickRef = useRef(onPickPart);
  const toggleRackRef = useRef(onToggleRack);
  const toggleNodeRef = useRef(onToggleNode);
  const camPose = useRef<{ p: THREE.Vector3; t: THREE.Vector3 } | null>(null);
  racksRef.current = racks;
  nodesRef.current = nodes;
  selRackRef.current = selectedRackIds;
  selNodeRef.current = selectedNodeIds;
  partsRef.current = parts;
  hotRef.current = hotId;
  hoverRef.current = onHoverPart;
  pickRef.current = onPickPart;
  toggleRackRef.current = onToggleRack;
  toggleNodeRef.current = onToggleNode;

  const rackSig = racks.map((rack) => rack.id).join("|");
  const pokeRef = useRef<() => void>(() => {});
  useEffect(() => {
    pokeRef.current();
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    ensureStageBg();
    const theme0 = readStageTheme();
    const look0 = currentLook(theme0);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(look0.bg);
    scene.fog = new THREE.Fog(look0.fog, 22, 68);
    const list = racksRef.current;
    const span = Math.max(1, list.length - 1) * 1.45;
    const hallZ = Math.max(6.8, span * 0.9 + 4.8);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.08, 80);
    camera.position.set(0, 2.5, hallZ);
    const dpr = window.devicePixelRatio || 1;
    const renderer = createWebGLRenderer({ antialias: dpr < 1.5 });
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = look0.exposure;
    renderer.setClearColor(look0.bg);
    host.appendChild(renderer.domElement);

    const rig = mountStage(scene, theme0, 46);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.minDistance = 0.7;
    // The constructor calls update() while target is still the origin, which
    // drags the camera off the hall pose and makes the first tick dolly back.
    controls.target.set(0, 1.05, 0);
    camera.position.set(0, 2.5, hallZ);
    if (camPose.current) {
      camera.position.copy(camPose.current.p);
      controls.target.copy(camPose.current.t);
    }
    camera.lookAt(controls.target);
    releaseOrbit(controls);

    const rackMat = new THREE.MeshStandardMaterial({ color: 0x2c343c, metalness: 0.48, roughness: 0.4 });
    const faceMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, alphaTest: 0.15 });

    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const keep = (geo: THREE.BufferGeometry) => {
      geos.push(geo);
      return geo;
    };
    const mat = (m: THREE.Material) => {
      mats.push(m);
      return m;
    };
    const box = (w: number, h: number, d: number, color: number, metal = 0.35, rough = 0.45) => {
      const mesh = new THREE.Mesh(
        keep(new THREE.BoxGeometry(w, h, d)),
        mat(new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough, emissive: 0x000000 })),
      );
      return mesh;
    };

    const labelTex: THREE.Texture[] = [];
    const nameTag = (text: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 96;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "rgba(8,8,8,0.88)";
        ctx.fillRect(0, 10, 512, 76);
        ctx.strokeStyle = "#3ddc84";
        ctx.lineWidth = 4;
        ctx.strokeRect(3, 12, 506, 72);
        ctx.fillStyle = "#f4f4f4";
        ctx.font = "600 40px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text.slice(0, 22), 256, 48);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      labelTex.push(tex);
      const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      mats.push(spriteMat);
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(0.95, 0.18, 1);
      return sprite;
    };

    const gridSpan = Math.max(span + 10, 14);
    const grid = new THREE.GridHelper(gridSpan, 28, look0.gridMajor, look0.gridMinor);
    grid.position.y = 0;
    grid.raycast = () => {};
    keep(grid.geometry);
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => mat(m));
    scene.add(grid);

    let requestFrame = () => {};
    const applyLook = () => {
      const look = currentLook(readStageTheme());
      rig.apply(readStageTheme());
      renderer.toneMappingExposure = look.exposure;
      renderer.setClearColor(look.bg);
      const gm = Array.isArray(grid.material) ? grid.material : [grid.material];
      if (gm[0]) (gm[0] as THREE.LineBasicMaterial).color.setHex(look.gridMajor);
      if (gm[1]) (gm[1] as THREE.LineBasicMaterial).color.setHex(look.gridMinor);
      requestFrame();
    };
    const themeWatch = new MutationObserver(applyLook);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener(STAGE_BG_EVENT, applyLook);

    const root = new THREE.Group();
    scene.add(root);
    list.forEach((rack, i) => {
      const g = new THREE.Group();
      g.position.set(-span / 2 + i * 1.45, RACK_H / 2, 0);
      g.userData = { rackId: rack.id };
      const body = new THREE.Mesh(keep(new THREE.BoxGeometry(RACK_W * 0.9, RACK_H * 0.94, RACK_D)), rackMat);
      const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(RACK_W, RACK_H)), faceMat);
      face.position.z = RACK_D / 2 + 0.004;
      const shadow = new THREE.Mesh(
        keep(new THREE.PlaneGeometry(RACK_W * 1.15, RACK_D * 1.25)),
        mat(new THREE.MeshBasicMaterial({ color: 0x05070a, transparent: true, opacity: 0.45 })),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = -RACK_H / 2 + 0.015;
      g.add(body, face, shadow);
      const ring = new THREE.LineSegments(
        keep(new THREE.EdgesGeometry(new THREE.BoxGeometry(RACK_W + 0.06, RACK_H + 0.06, RACK_D + 0.06))),
        mat(new THREE.LineBasicMaterial({ color: 0x3ddc84 })),
      );
      ring.visible = false;
      ring.userData.isRing = true;
      g.add(ring);
      const hoverRing = new THREE.LineSegments(
        keep(new THREE.EdgesGeometry(new THREE.BoxGeometry(RACK_W + 0.08, RACK_H + 0.08, RACK_D + 0.08))),
        mat(new THREE.LineBasicMaterial({ color: 0xf4f4f4, transparent: true, opacity: 0.95, toneMapped: false })),
      );
      hoverRing.visible = false;
      hoverRing.userData.isHover = true;
      g.add(hoverRing);
      const tag = nameTag(rack.name);
      tag.position.set(0, RACK_H / 2 + 0.28, 0);
      g.add(tag);
      root.add(g);
    });
    let slottedKey = "";
    const clearSlots = () => {
      root.children.forEach((group) => {
        const drop = group.children.filter((child) => child.userData?.nodeId || child.userData?.isGap);
        drop.forEach((child) => {
          group.remove(child);
          child.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.geometry) mesh.geometry.dispose();
            const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
            const mats = Array.isArray(material) ? material : material ? [material] : [];
            mats.forEach((entry) => {
              if (entry !== faceMat) entry.dispose();
            });
          });
        });
      });
    };
    const buildSlots = (rackId: string) => {
      const g = root.children.find((child) => child.userData?.rackId === rackId);
      if (!g) return;
      const rack = { id: rackId };
        // location_index is 0..n-1 on this rack. bandPose treats 1..n as 1-based,
        // so pass index + 1 when a 0 exists or the bottom slot is drawn twice.
        const zero = new Set(
          nodesRef.current.filter((node) => node.index === 0).map((node) => node.kind),
        );
        for (const node of nodesRef.current) {
          const pose = bandPose(node.kind, zero.has(node.kind) ? node.index + 1 : node.index);
          if (!pose) continue;
          const slot = new THREE.Group();
          const homeZ = RACK_D / 2 + 0.02;
          slot.position.set(0, pose.y, homeZ);
          slot.userData = { nodeId: node.id, rackId: rack.id, index: pose.slot, kind: node.kind, homeZ, slide: 0, pose };
          // The hit pad matches the photo band. A deep box catches the tray above or below
          // once the camera is off-axis, so the pad stays a thin plate on the face.
          const faceW = RACK_W * 0.94;
          const faceH = Math.max(0.018, pose.h * 0.98);
          // +Z is the rack face, toward the camera. The chassis sits behind that
          // face until the slot slides forward on +Z.
          const depth = 0.72;
          const mute = <T extends THREE.Object3D>(obj: T) => {
            obj.raycast = () => {};
            obj.userData.isSled = true;
            return obj;
          };
          const sled = mute(new THREE.Mesh(keep(new THREE.PlaneGeometry(faceW, faceH)), faceMat));
          cropUvs(sled.geometry, pose);
          sled.position.z = 0.016;
          const shell = node.kind === "switch" ? 0x243646 : 0x3a4654;
          const body = mute(box(faceW * 0.98, faceH * 0.82, depth, shell, 0.55, 0.38));
          body.position.z = 0.01 - depth / 2;
          const deck = mute(box(
            faceW * 0.94,
            Math.max(0.005, faceH * 0.16),
            depth * 0.98,
            node.kind === "switch" ? 0x3d6278 : 0x7d8b98,
            0.48,
            0.36,
          ));
          deck.position.set(0, faceH * 0.36, 0.006 - depth * 0.49);
          const belly = mute(box(faceW * 0.9, Math.max(0.004, faceH * 0.1), depth * 0.96, 0x14181c, 0.4, 0.5));
          belly.position.set(0, -faceH * 0.34, 0.006 - depth * 0.49);
          const sideColor = node.kind === "switch" ? 0x5d86a0 : 0x9aa6b0;
          const sideL = mute(box(0.016, faceH * 0.78, depth * 0.98, sideColor, 0.5, 0.4));
          sideL.position.set(-faceW * 0.47, 0, 0.006 - depth * 0.49);
          const sideR = mute(box(0.016, faceH * 0.78, depth * 0.98, sideColor, 0.5, 0.4));
          sideR.position.set(faceW * 0.47, 0, 0.006 - depth * 0.49);
          const earColor = node.kind === "switch" ? 0x7eb6d4 : 0x9aa3ab;
          const earL = mute(box(0.016, faceH * 0.55, 0.03, earColor, 0.6, 0.3));
          earL.position.set(-faceW * 0.46, 0, 0.028);
          const earR = mute(box(0.016, faceH * 0.55, 0.03, earColor, 0.6, 0.3));
          earR.position.set(faceW * 0.46, 0, 0.028);
          const pick = new THREE.Mesh(
            keep(new THREE.BoxGeometry(faceW, faceH, 0.008)),
            mat(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })),
          );
          pick.position.z = 0.03;
          const mark = new THREE.LineLoop(
            keep(new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(-faceW / 2, -faceH / 2, 0),
              new THREE.Vector3(faceW / 2, -faceH / 2, 0),
              new THREE.Vector3(faceW / 2, faceH / 2, 0),
              new THREE.Vector3(-faceW / 2, faceH / 2, 0),
            ])),
            mat(new THREE.LineBasicMaterial({
              color: node.kind === "switch" ? 0x5ec8ff : 0x3ddc84,
              transparent: true,
              opacity: 0.95,
              toneMapped: false,
            })),
          );
          mark.position.z = 0.034;
          mark.userData.isMark = true;
          mark.raycast = () => {};
          slot.add(body, deck, belly, sideL, sideR, sled, earL, earR, pick, mark);
          const gap = new THREE.Mesh(
            keep(new THREE.PlaneGeometry(RACK_W * 0.9, Math.max(0.018, pose.h * 0.9))),
            mat(new THREE.MeshBasicMaterial({ color: 0x101216 })),
          );
          gap.position.set(0, pose.y, RACK_D / 2 + 0.008);
          gap.visible = false;
          gap.userData.isGap = true;
          gap.raycast = () => {};
          g.add(gap);
          slot.userData.gap = gap;
          g.add(slot);
        }
    };


    const bench = new THREE.Group();
    bench.visible = false;
    const table = box(2.9, 0.04, 1.15, 0x8d959c, 0.72, 0.32);
    table.position.y = -0.12;
    const pad = box(2.55, 0.012, 0.92, 0x1b4a42, 0.04, 0.82);
    pad.position.y = -0.094;
    bench.add(table, pad);
    const legMat = mat(new THREE.MeshStandardMaterial({ color: 0x5e676e, metalness: 0.7, roughness: 0.32 }));
    const legGeo = keep(new THREE.BoxGeometry(0.045, 0.58, 0.045));
    for (const [lx, lz] of [[-1.32, -0.46], [1.32, -0.46], [-1.32, 0.46], [1.32, 0.46]] as const) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, -0.43, lz);
      leg.userData.isLeg = true;
      leg.visible = false;
      bench.add(leg);
    }
    const chassis = new THREE.Group();
    chassis.position.y = -0.05;
    const base = box(0.7, 0.045, 0.28, 0x202226, 0.4, 0.4);
    const lid = box(0.68, 0.03, 0.26, 0x2a2e33, 0.45, 0.35);
    lid.position.y = 0.04;
    chassis.add(base, lid);
    const benchFace = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(0.7, 0.07)),
      mat(new THREE.MeshBasicMaterial({ color: 0xffffff, map: faceMat.map })),
    );
    benchFace.position.set(0, 0.02, 0.15);
    chassis.add(benchFace);
    bench.add(chassis);
    const benchUv = benchFace.geometry.getAttribute("uv").clone();
    let rackTex: THREE.Texture | null = null;
    let dead = false;
    new THREE.TextureLoader().load(STENCIL, (tex) => {
      if (dead) {
        tex.dispose();
        return;
      }
      rackTex = tex;
      tex.colorSpace = THREE.SRGBColorSpace;
      faceMat.map = tex;
      faceMat.needsUpdate = true;
      const mapped = benchFace.material as THREE.MeshBasicMaterial;
      mapped.map = tex;
      mapped.needsUpdate = true;
      requestFrame();
    });

    const partSpecs = [
      { id: "cpu", label: "CPU" },
      { id: "gpu", label: "GPU" },
      { id: "mem", label: "DIMM" },
      { id: "bmc", label: "BMC" },
      { id: "bios", label: "BIOS" },
      { id: "nic", label: "NIC" },
      { id: "switch", label: "NVSwitch" },
    ];
    const partGroups = new Map<string, THREE.Group>();
    const makePart = (id: string, label: string) => {
      const g = new THREE.Group();
      g.userData = { partId: id };
      const add = (mesh: THREE.Mesh, x = 0, y = 0, z = 0, rotX = 0, rotZ = 0) => {
        mesh.position.set(x, y, z);
        mesh.rotation.set(rotX, 0, rotZ);
        mesh.userData.partId = id;
        g.add(mesh);
      };
      const cyl = (radius: number, length: number, color: number, metal = 0.45, rough = 0.38) =>
        new THREE.Mesh(
          keep(new THREE.CylinderGeometry(radius, radius, length, 24)),
          mat(new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough })),
        );
      // CylinderGeometry's axis is +Y. rotation.x = π/2 lays that axis on +Z
      // so a fan or port faces the camera, the same +Z the rack face uses.
      const fan = (cx: number, cy: number, z: number, radius = 0.032) => {
        add(cyl(radius, 0.01, 0x1a1e24, 0.5, 0.35), cx, cy, z, Math.PI / 2);
        add(cyl(radius * 0.86, 0.004, 0xc5ced6, 0.7, 0.22), cx, cy, z + 0.006, Math.PI / 2);
        add(cyl(radius * 0.22, 0.008, 0x8e979e, 0.65, 0.28), cx, cy, z + 0.008, Math.PI / 2);
        for (let i = 0; i < 7; i++) {
          add(box(radius * 1.35, radius * 0.16, 0.003, 0x5c656e, 0.45, 0.35), cx, cy, z + 0.01, 0, (i / 7) * Math.PI);
        }
      };
      if (id === "gpu") {
        add(box(0.34, 0.13, 0.006, 0x101418, 0.55, 0.35), 0, 0, -0.01);
        add(box(0.32, 0.118, 0.006, 0x146b32, 0.12, 0.48));
        add(box(0.3, 0.1, 0.02, 0x1c2128, 0.4, 0.42), 0, 0.004, 0.012);
        add(box(0.09, 0.014, 0.008, 0xd4b36a, 0.8, 0.22), 0, -0.058, 0.004);
        for (let i = 0; i < 14; i++) add(box(0.004, 0.012, 0.003, 0xf0d48a, 0.85, 0.2), -0.04 + i * 0.006, -0.058, 0.009);
        fan(-0.07, 0.006, 0.028, 0.034);
        fan(0.07, 0.006, 0.028, 0.034);
        add(box(0.028, 0.04, 0.02, 0x2a3138, 0.5, 0.32), 0.15, 0.01, 0.008);
        add(box(0.02, 0.016, 0.012, 0xd8dee6, 0.7, 0.25), 0.15, 0.028, 0.016);
        add(box(0.012, 0.008, 0.004, 0x3ddc84, 0.15, 0.4), -0.15, 0.04, 0.012);
      } else if (id === "cpu") {
        add(box(0.16, 0.16, 0.006, 0x0f6b32, 0.1, 0.48));
        add(box(0.15, 0.15, 0.003, 0x148a3e, 0.08, 0.55), 0, 0, 0.004);
        add(box(0.108, 0.108, 0.01, 0xd5dde4, 0.78, 0.18), 0, 0, 0.01);
        add(box(0.092, 0.092, 0.006, 0xf4f7fa, 0.82, 0.16), 0, 0, 0.016);
        add(box(0.018, 0.018, 0.003, 0x9aa3ab, 0.5, 0.3), 0, 0, 0.02);
        for (const [x, y] of [[-0.062, -0.062], [0.062, -0.062], [-0.062, 0.062], [0.062, 0.062]] as const) {
          add(box(0.016, 0.016, 0.005, 0xc5a15a, 0.7, 0.28), x, y, 0.006);
        }
        for (let i = 0; i < 6; i++) add(box(0.008, 0.004, 0.004, 0x8b7350, 0.55, 0.35), -0.04 + i * 0.016, -0.07, 0.006);
        add(box(0.01, 0.01, 0.002, 0xf2f2f2, 0.2, 0.5), 0.055, 0.055, 0.008);
      } else if (id === "mem") {
        add(box(0.26, 0.072, 0.008, 0x0f6b32, 0.1, 0.5));
        add(box(0.24, 0.008, 0.003, 0x148a3e, 0.08, 0.5), 0, 0.028, 0.006);
        for (let i = 0; i < 9; i++) {
          add(box(0.018, 0.028, 0.007, 0x14181c, 0.4, 0.35), -0.1 + i * 0.025, 0.006, 0.008);
          add(box(0.016, 0.004, 0.003, 0x3a4148, 0.5, 0.3), -0.1 + i * 0.025, 0.018, 0.012);
        }
        for (let i = 0; i < 18; i++) add(box(0.004, 0.012, 0.003, 0xf0d48a, 0.85, 0.2), -0.1 + i * 0.012, -0.03, 0.006);
        add(box(0.014, 0.02, 0.01, 0x0c0e10, 0.2, 0.6), 0.03, -0.01, 0.008);
        add(box(0.05, 0.012, 0.002, 0xf4f4f4, 0.1, 0.6), -0.06, 0.02, 0.012);
      } else if (id === "nic") {
        add(box(0.24, 0.082, 0.008, 0x12161c, 0.4, 0.4));
        add(box(0.22, 0.07, 0.004, 0x1a6b32, 0.1, 0.5), 0, 0, 0.004);
        add(box(0.05, 0.04, 0.012, 0x111418, 0.45, 0.3), -0.02, 0.004, 0.01);
        add(cyl(0.012, 0.02, 0xd5dbe2, 0.7, 0.25), 0.055, -0.004, 0.016, Math.PI / 2);
        add(cyl(0.008, 0.016, 0x0c0e12, 0.3, 0.5), 0.055, -0.004, 0.024, Math.PI / 2);
        add(cyl(0.012, 0.02, 0xd5dbe2, 0.7, 0.25), 0.095, -0.004, 0.016, Math.PI / 2);
        add(cyl(0.008, 0.016, 0x0c0e12, 0.3, 0.5), 0.095, -0.004, 0.024, Math.PI / 2);
        add(box(0.01, 0.05, 0.012, 0xb7c0c8, 0.65, 0.28), 0.118, 0, 0.004);
        add(box(0.01, 0.008, 0.004, 0x3ddc84, 0.15, 0.4), -0.09, -0.024, 0.01);
        add(box(0.01, 0.008, 0.004, 0xf5c542, 0.15, 0.4), -0.07, -0.024, 0.01);
      } else if (id === "bmc") {
        add(box(0.18, 0.11, 0.007, 0x0f6b32, 0.1, 0.48));
        add(box(0.05, 0.036, 0.01, 0x161a1e, 0.45, 0.32), 0.03, 0.012, 0.008);
        add(box(0.028, 0.02, 0.006, 0x2a3140, 0.4, 0.4), 0.03, 0.012, 0.014);
        add(box(0.04, 0.026, 0.016, 0xd5dbe3, 0.6, 0.28), -0.045, -0.01, 0.01);
        add(box(0.022, 0.012, 0.01, 0x1a1e24, 0.3, 0.5), -0.045, -0.01, 0.016);
        for (let i = 0; i < 5; i++) add(box(0.004, 0.012, 0.008, 0xc5a15a, 0.7, 0.3), 0.06 + i * 0.008, -0.03, 0.008);
        add(box(0.01, 0.01, 0.005, 0x3ddc84, 0.15, 0.4), 0.07, 0.035, 0.008);
        add(box(0.01, 0.01, 0.005, 0xe10600, 0.15, 0.4), 0.05, 0.035, 0.008);
      } else if (id === "bios") {
        add(box(0.09, 0.09, 0.012, 0x141414, 0.3, 0.38));
        add(box(0.07, 0.07, 0.004, 0x1c1c1c, 0.25, 0.45), 0, 0, 0.008);
        add(box(0.016, 0.01, 0.003, 0xf4f4f4, 0.1, 0.5), 0, 0.02, 0.01);
        add(cyl(0.004, 0.004, 0xc5a15a, 0.6, 0.3), -0.02, 0.02, 0.012);
        for (let i = 0; i < 8; i++) {
          add(box(0.004, 0.014, 0.004, 0xe6d7a8, 0.75, 0.25), -0.048, -0.032 + i * 0.009, 0);
          add(box(0.004, 0.014, 0.004, 0xe6d7a8, 0.75, 0.25), 0.048, -0.032 + i * 0.009, 0);
        }
      } else {
        add(box(0.34, 0.08, 0.014, 0x121820, 0.5, 0.38));
        add(box(0.32, 0.06, 0.006, 0x1a2836, 0.35, 0.4), 0, 0.004, 0.008);
        for (let i = 0; i < 8; i++) {
          add(box(0.022, 0.028, 0.012, 0x243040, 0.45, 0.35), -0.12 + i * 0.034, -0.004, 0.014);
          add(box(0.012, 0.012, 0.004, 0x8fd0ff, 0.3, 0.3), -0.12 + i * 0.034, -0.004, 0.02);
        }
        add(box(0.012, 0.012, 0.006, 0x3ddc84, 0.15, 0.4), 0.15, 0.02, 0.012);
        add(box(0.012, 0.012, 0.006, 0xf5c542, 0.15, 0.4), 0.15, -0.004, 0.012);
      }
      g.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(g);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const rim = new THREE.LineSegments(
        keep(new THREE.EdgesGeometry(new THREE.BoxGeometry(Math.max(size.x, 0.08) + 0.03, Math.max(size.y, 0.06) + 0.03, Math.max(size.z, 0.02) + 0.03))),
        mat(new THREE.LineBasicMaterial({ color: 0x3ddc84, toneMapped: false })),
      );
      rim.position.copy(center);
      rim.userData.isRim = true;
      rim.visible = false;
      g.add(rim);
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 96;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "rgba(8, 12, 16, 0.78)";
        ctx.fillRect(28, 14, 200, 68);
        ctx.fillStyle = "#f4fff4";
        ctx.font = "700 52px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 128, 48);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      labelTex.push(tex);
      const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      mats.push(spriteMat);
      const sprite = new THREE.Sprite(spriteMat);
      sprite.position.set(center.x, center.y + size.y / 2 + 0.07, center.z);
      sprite.scale.set(0.34, 0.09, 1);
      sprite.userData.partId = id;
      g.add(sprite);
      g.visible = false;
      return g;
    };
    const placed = [
      { id: "cpu", x: -1.05, y: 0.5, scale: 1.85 },
      { id: "gpu", x: 0, y: 0.48, scale: 1.7 },
      { id: "mem", x: 1.05, y: 0.5, scale: 1.85 },
      { id: "bmc", x: -1.05, y: 1.18, scale: 1.6 },
      { id: "bios", x: 0, y: 1.18, scale: 1.6 },
      { id: "nic", x: 1.05, y: 1.18, scale: 1.6 },
      { id: "switch", x: 0, y: 0.62, scale: 1.9 },
    ];
    placed.forEach((spec) => {
      const g = makePart(spec.id, partSpecs.find((row) => row.id === spec.id)?.label || spec.id);
      g.scale.setScalar(spec.scale);
      g.userData.home = new THREE.Vector3(spec.x, spec.y, 0.16);
      bench.add(g);
      partGroups.set(spec.id, g);
    });
    const benchLamp = new THREE.PointLight(0xfff4e4, 6, 7, 1.4);
    benchLamp.position.set(0, 1.7, 0.9);
    bench.add(benchLamp);
    scene.add(bench);

    let pointerRack: string | null = null;
    let pointerNode: string | null = null;
    const openedAt = new Map<string, number>();
    let benchT = 0;
    let baked = "";
    const clock = new THREE.Clock();
    let fly: CameraFly | null = null;
    let flyKey = "";
    const raycaster = new THREE.Raycaster();
    // Default line threshold is 1 world unit. These trays are a few centimeters
    // tall, so that catches the outline of a tray a full cage away.
    raycaster.params.Line.threshold = 0;
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const homeScratch = new THREE.Vector3(0.9, 0.9, 1.15);
    const wpScratch = new THREE.Vector3();
    const fromScratch = new THREE.Vector3();
    const destScratch = new THREE.Vector3();
    let sliding = false;
    const tick = () => {
      const dt = Math.min(0.05, clock.getDelta());
      const now = clock.elapsedTime;
      sliding = false;
      const selectedRacks = new Set(selRackRef.current);
      const selectedNodes = new Set(selNodeRef.current);
      const openId = selectedRacks.size === 1 ? [...selectedRacks][0] : null;
      const nodeKey = nodesRef.current.map((node) => `${node.id}:${node.kind}:${node.index}`).join("|");
      const slotKey = openId ? `${openId}|${nodeKey}` : "";
      if (slotKey !== slottedKey) {
        clearSlots();
        openedAt.clear();
        if (openId) buildSlots(openId);
        slottedKey = slotKey;
      }
      const pickedParts = partsRef.current;
      const benchNode = pickedParts.length ? [...selectedNodes].at(-1) || null : null;
      root.children.forEach((g) => {
        const id = String(g.userData.rackId);
        const selected = selectedRacks.has(id);
        const ring = g.children.find((ch) => ch.userData.isRing);
        if (ring) ring.visible = selected;
        const hover = g.children.find((ch) => ch.userData.isHover);
        if (hover) hover.visible = pointerRack === id && !selected;
      });
      root.traverse((obj) => {
        const id = obj.userData?.nodeId as string | undefined;
        if (!id || obj.userData.homeZ == null) return;
        const on = selectedNodes.has(id);
        if (on && !openedAt.has(id)) openedAt.set(id, now);
        if (!on) openedAt.delete(id);
        const wait = (openedAt.get(id) || now) + Number(obj.userData.index || 0) * 0.045;
        const goal = on && now >= wait ? 1 : 0;
        const slide = Number(obj.userData.slide) || 0;
        const next = slide + (goal - slide) * 0.16;
        obj.userData.slide = next;
        if (Math.abs(next - goal) > 0.004 || (on && now < wait)) sliding = true;
        obj.position.z = Number(obj.userData.homeZ) + next * 0.92;
        const gap = obj.userData.gap as THREE.Mesh | undefined;
        if (gap) gap.visible = next > 0.25;
        for (const child of obj.children) {
          if (child.userData?.isSled) child.visible = !(id === benchNode && benchT > 0.08);
          if (child.userData?.isMark) {
            const line = child as THREE.LineSegments;
            const matLine = line.material as THREE.LineBasicMaterial;
            const hot = id === pointerNode || selectedNodes.has(id);
            matLine.opacity = hot ? 1 : 0.62;
          }
        }
      });

      const goalT = benchNode ? 1 : 0;
      if (Math.abs(goalT - benchT) > 0.002) {
        sliding = true;
        benchT += (goalT - benchT) * 0.07;
      } else {
        benchT = goalT;
      }
      bench.visible = benchT > 0.03;
      bench.traverse((obj) => {
        if (obj.userData?.isLeg) obj.visible = benchT > 0.72;
      });
      // The hall racks sit in the same frame as the bench. Hide them once the
      // sled has left the rack so the parts and their labels are the picture.
      root.visible = !(benchNode && benchT > 0.4);
      const home = homeScratch;
      home.set(0.9, 0.9, 1.15);
      let slotObj: THREE.Object3D | null = null;
      root.traverse((obj) => {
        if (obj.userData?.nodeId === benchNode) slotObj = obj;
      });
      const openRack = root.children.find((g) => g.userData.rackId === openId);
      if (openRack) {
        openRack.getWorldPosition(wpScratch);
        home.set(wpScratch.x + 2.35, 0.72, wpScratch.z + 1.55);
      }
      if (slotObj && benchT < 0.98) {
        (slotObj as THREE.Object3D).getWorldPosition(fromScratch);
        bench.position.lerpVectors(fromScratch, home, Math.min(1, benchT * 1.15));
      } else {
        bench.position.copy(home);
      }
      lid.position.y = 0.04 + benchT * 0.14;
      const pose = (slotObj as THREE.Object3D | null)?.userData?.pose as Pose | undefined;
      if (pose && baked !== `${benchNode}`) {
        const uv = benchFace.geometry.getAttribute("uv");
        for (let i = 0; i < uv.count; i++) uv.setXY(i, benchUv.getX(i), benchUv.getY(i));
        cropUvs(benchFace.geometry, pose);
        baked = String(benchNode);
      }
      const kind = (slotObj as THREE.Object3D | null)?.userData?.kind as string | undefined;
      const pop = Math.max(0, (benchT - 0.42) / 0.58);
      const rawHot = hotRef.current;
      const hotKey = rawHot === "nic_mode" ? "nic" : rawHot;
      partGroups.forEach((g, id) => {
        const allowed = kind === "switch" ? id === "switch" : id !== "switch";
        g.visible = allowed && pop > 0.05;
        const hot = id === hotKey;
        const picked = pickedParts.includes(id) || (id === "nic" && pickedParts.includes("nic_mode"));
        destScratch.copy(g.userData.home as THREE.Vector3);
        if (hot) destScratch.y += 0.06;
        g.position.copy(destScratch).multiplyScalar(pop);
        g.traverse((ch) => {
          if (ch.userData?.isRim) {
            ch.visible = picked || hot;
            return;
          }
          const mesh = ch as THREE.Mesh;
          const std = mesh.material as THREE.MeshStandardMaterial | undefined;
          if (!std?.emissive) return;
          std.emissive.setHex(hot ? 0x145c32 : 0x000000);
          std.emissiveIntensity = hot ? 0.35 : 0;
        });
      });

      const nodesOut = selectedNodes.size > 0 && !benchNode;
      const mode = benchNode ? `bench:${benchNode}` : openId ? (nodesOut ? `sled:${openId}` : `rack:${openId}`) : "hall";
      if (mode !== flyKey) {
        flyKey = mode;
        const toT = benchNode ? home.clone().add(new THREE.Vector3(0, 0.85, 0)) : openRack ? openRack.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.05, 0);
        const toP = benchNode
          // dy must clear tan(maxPolar) * 4.05 or the handoff to OrbitControls pops.
          ? home.clone().add(new THREE.Vector3(0, 1.06, 4.05))
          : openId
            ? toT.clone().add(nodesOut ? new THREE.Vector3(0.85, 1.05, 2.2) : new THREE.Vector3(0.45, 0.35, 2.15))
            : new THREE.Vector3(0, 2.5, hallZ);
        const parked = camera.position.distanceTo(toP) < 0.04 && controls.target.distanceTo(toT) < 0.04;
        if (parked) {
          fly = null;
          releaseOrbit(controls);
        } else {
          fly = { t: 0, dur: 0.8, fromP: camera.position.clone(), toP, fromT: controls.target.clone(), toT };
          holdOrbit(controls);
        }
      }
      let damping = false;
      if (fly) {
        if (!stepCameraFly(camera, controls, fly, dt)) fly = null;
      }
      if (!fly) damping = controls.update();
      rig.follow(camera);
      renderer.render(scene, camera);
      const drifting = readStageTheme() === "christmas" && readStageBg() === "dusk";
      if (stopped) loopOn = false;
      else if (fly || damping || sliding) raf = requestAnimationFrame(tick);
      else if (drifting) {
        snowTimer = window.setTimeout(() => {
          snowTimer = 0;
          if (stopped) loopOn = false;
          else raf = requestAnimationFrame(tick);
        }, 32);
      } else loopOn = false;
    };
    let loopOn = false;
    let stopped = false;
    let raf = 0;
    let snowTimer = 0;
    const kick = () => {
      if (stopped || dead) return;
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

    const hit = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(scene.children, true);
      for (const h of hits) {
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
          if (o.userData?.partId) return { kind: "part" as const, id: String(o.userData.partId) };
          if (o.userData?.nodeId && o.userData.homeZ != null) {
            return { kind: "node" as const, id: String(o.userData.nodeId), rackId: String(o.userData.rackId || "") };
          }
          if (o.userData?.rackId && o.parent === root) return { kind: "rack" as const, id: String(o.userData.rackId) };
          o = o.parent;
        }
      }
      return null;
    };
    const onDown = (event: PointerEvent) => {
      kick();
      downX = event.clientX;
      downY = event.clientY;
    };
    const onUp = (event: PointerEvent) => {
      kick();
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return;
      const found = hit(event);
      if (!found) return;
      if (found.kind === "part") pickRef.current(found.id);
      else if (found.kind === "node") toggleNodeRef.current(found.id);
      else toggleRackRef.current(found.id);
    };
    const onMove = (event: PointerEvent) => {
      kick();
      const found = hit(event);
      pointerNode = found?.kind === "node" ? found.id : null;
      pointerRack = found?.kind === "rack" ? found.id : found?.kind === "node" ? found.rackId || null : null;
      renderer.domElement.style.cursor = found ? "pointer" : "grab";
      hoverRef.current(found?.kind === "part" ? found.id : null);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);

    return () => {
      camPose.current = { p: camera.position.clone(), t: controls.target.clone() };
      dead = true;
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
      window.removeEventListener(STAGE_BG_EVENT, applyLook);
      rig.dispose();
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      controls.dispose();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      labelTex.forEach((tex) => tex.dispose());
      rackTex?.dispose();
      faceMat.dispose();
      rackMat.dispose();
      releaseRenderer(renderer);
    };
    // Selection and the node list are read from refs. Rebuilding this scene
    // on a click put the camera back in the hall and played the dolly again.
  }, [rackSig]);

  return <div ref={hostRef} className="fw-stage-canvas" />;
}

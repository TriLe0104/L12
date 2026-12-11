import * as THREE from "three";

import { readStageBg, type StageBg } from "@/lib/stageBg";
import { mountWorkshop } from "@/lib/stageWorkshop";

export type StageTheme = "meow" | "scc" | "christmas";

type Look = {
  bg: number;
  fog: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  key: number;
  keyInt: number;
  keyPos: [number, number, number];
  fill: number;
  fillInt: number;
  fillPos: [number, number, number];
  rim: number;
  rimInt: number;
  rimPos: [number, number, number];
  face: number;
  faceInt: number;
  facePos: [number, number, number];
  exposure: number;
  floor: number;
  gridMajor: number;
  gridMinor: number;
  horizon: { top: string; teal: string; ember: string; ground: string };
};

/** Shared dusk (meow) and daylight (scc) rig. Directions are identical on every stage. */
export const STAGE_LOOK: Record<StageTheme, Look> = {
  meow: {
    bg: 0x10161e,
    fog: 0x1c2836,
    hemiSky: 0xc5d4e4,
    hemiGround: 0x4a2c22,
    hemiInt: 0.72,
    key: 0xfff3df,
    keyInt: 1.85,
    keyPos: [14, 22, 12],
    fill: 0x8eafc8,
    fillInt: 0.55,
    fillPos: [-16, 8, -6],
    rim: 0xe10600,
    rimInt: 0.35,
    rimPos: [-6, 3, -14],
    face: 0xffffff,
    faceInt: 0.7,
    facePos: [2.2, 4.4, 7.5],
    exposure: 1.12,
    floor: 0x1c2c3a,
    gridMajor: 0x3e5568,
    gridMinor: 0x243848,
    horizon: { top: "#070b12", teal: "#1c4d68", ember: "#e07a3d", ground: "#102838" },
  },
  scc: {
    bg: 0xd7e3f2,
    fog: 0xd5e2f0,
    hemiSky: 0xf8fafc,
    hemiGround: 0xc5d0de,
    hemiInt: 0.95,
    key: 0xfff7ea,
    keyInt: 1.35,
    keyPos: [14, 22, 12],
    fill: 0x9eb6d4,
    fillInt: 0.48,
    fillPos: [-16, 8, -6],
    rim: 0x1d4ed8,
    rimInt: 0.22,
    rimPos: [-6, 3, -14],
    face: 0xffffff,
    faceInt: 0.65,
    facePos: [2.2, 4.4, 7.5],
    exposure: 1.02,
    floor: 0xf4f7fb,
    gridMajor: 0x93c5fd,
    gridMinor: 0xdbe3ee,
    horizon: { top: "#c5d7ee", teal: "#d5e4f4", ember: "#f6e2c4", ground: "#e7eef6" },
  },
  christmas: {
    bg: 0xd5e3ee,
    fog: 0xd4e2ee,
    hemiSky: 0xf4f8ff,
    hemiGround: 0xc5d0dc,
    hemiInt: 0.95,
    key: 0xfff6ee,
    keyInt: 1.25,
    keyPos: [14, 22, 12],
    fill: 0x9eb8cc,
    fillInt: 0.38,
    fillPos: [-16, 8, -6],
    rim: 0xd0121c,
    rimInt: 0.22,
    rimPos: [-6, 3, -14],
    face: 0xffffff,
    faceInt: 0.72,
    facePos: [2.2, 4.4, 7.5],
    exposure: 1.04,
    floor: 0xeef3f8,
    gridMajor: 0xb7c6d4,
    gridMinor: 0xd5e1ea,
    horizon: { top: "#1b3358", teal: "#8eabc4", ember: "#ffb067", ground: "#e7eef4" },
  },
};

/** Previous flat black stage. Horizon stays hidden so ACES does not crush a fake ground line. */
const VOID_LOOK: Look = {
  bg: 0x070707,
  fog: 0x070707,
  hemiSky: 0x6a6a70,
  hemiGround: 0x101010,
  hemiInt: 1.05,
  key: 0xffffff,
  keyInt: 1.45,
  keyPos: [14, 22, 12],
  fill: 0xe10600,
  fillInt: 0.22,
  fillPos: [-16, 8, -6],
  rim: 0xe10600,
  rimInt: 0.12,
  rimPos: [-6, 3, -14],
  face: 0xffffff,
  faceInt: 0.55,
  facePos: [2.2, 4.4, 7.5],
  exposure: 1.08,
  floor: 0x0c0c0c,
  gridMajor: 0x2a2a2a,
  gridMinor: 0x161616,
  horizon: { top: "#070707", teal: "#070707", ember: "#070707", ground: "#070707" },
};

/** Closed room. The shell is the background, so the dusk horizon stays hidden. */
const DC_LOOK: Look = {
  bg: 0x0c1218,
  fog: 0x141c26,
  hemiSky: 0xb7c6d4,
  hemiGround: 0x2a2420,
  hemiInt: 0.5,
  key: 0xfff6e8,
  keyInt: 1.05,
  keyPos: [14, 22, 12],
  fill: 0x6f8ea8,
  fillInt: 0.32,
  fillPos: [-16, 8, -6],
  rim: 0x3d6d88,
  rimInt: 0.16,
  rimPos: [-6, 3, -14],
  face: 0xffffff,
  faceInt: 0.8,
  facePos: [2.2, 4.4, 7.5],
  exposure: 1.05,
  floor: 0x2a343e,
  gridMajor: 0x465868,
  gridMinor: 0x1c2832,
  horizon: { top: "#0c1218", teal: "#0c1218", ember: "#0c1218", ground: "#0c1218" },
};

export function stageLook(theme: StageTheme, bg: StageBg = readStageBg()): Look {
  if (bg === "void") return VOID_LOOK;
  if (bg === "datacenter") return DC_LOOK;
  return STAGE_LOOK[theme];
}

export function currentLook(theme: StageTheme): Look {
  return stageLook(theme, readStageBg());
}

export function readStageTheme(): StageTheme {
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme === "scc" || theme === "christmas") return theme;
  return "meow";
}

function horizonTexture(horizon: Look["horizon"]) {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, horizon.top);
    g.addColorStop(0.4, horizon.top);
    g.addColorStop(0.47, horizon.teal);
    g.addColorStop(0.5, horizon.ember);
    g.addColorStop(0.54, horizon.teal);
    g.addColorStop(0.66, horizon.ground);
    g.addColorStop(1, horizon.ground);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function mute<T extends THREE.Object3D>(obj: T): T {
  obj.raycast = () => {};
  return obj;
}

/**
 * Axis-aligned room around the origin. Racks keep their own yaw (face is local +Z).
 * The shell is DoubleSide so the interior stays visible if the camera backs out of the box.
 * Every mesh is raycast-muted; recursive raycasts still visit children of a muted group.
 */
function buildRoom(radius: number) {
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const room = new THREE.Group();
  room.name = "stage-room";
  const keepG = (geo: THREE.BufferGeometry) => {
    geos.push(geo);
    return geo;
  };
  const keepM = (mat: THREE.Material) => {
    mats.push(mat);
    return mat;
  };

  // Keep the shell inside the hall shot. A floor camera sits near z=14, y=3.8;
  // a firmware camera sits nearer. Both stay inside this box, so the walls read.
  const roomW = Math.min(42, Math.max(26, radius * 0.28));
  const roomD = roomW * 1.05;
  const roomH = 6.4;
  const shell = mute(
    new THREE.Mesh(
      keepG(new THREE.BoxGeometry(roomW, roomH, roomD)),
      keepM(
        new THREE.MeshStandardMaterial({
          color: 0x3a4d60,
          side: THREE.DoubleSide,
          metalness: 0.08,
          roughness: 0.72,
        }),
      ),
    ),
  );
  // Interior floor sits 8 cm under the hall tiles so the two planes do not z-fight.
  shell.position.y = roomH / 2 - 0.08;
  room.add(shell);

  const barMat = keepM(
    new THREE.MeshStandardMaterial({
      color: 0xfff6e4,
      emissive: 0xfff1d4,
      emissiveIntensity: 2.6,
      roughness: 0.28,
    }),
  );
  const barGeo = keepG(new THREE.BoxGeometry(3.2, 0.08, 0.42));
  for (const z of [-6, -2, 2, 6]) {
    for (const x of [-4.2, 0, 4.2]) {
      const bar = mute(new THREE.Mesh(barGeo, barMat));
      bar.position.set(x, roomH - 0.22, z);
      room.add(bar);
    }
  }
  const trayMat = keepM(new THREE.MeshStandardMaterial({ color: 0x1c242c, metalness: 0.55, roughness: 0.4 }));
  for (const x of [-6.4, 6.4]) {
    const tray = mute(new THREE.Mesh(keepG(new THREE.BoxGeometry(0.35, 0.12, 14)), trayMat));
    tray.position.set(x, roomH - 0.85, 0);
    room.add(tray);
  }

  const crahMat = keepM(new THREE.MeshStandardMaterial({ color: 0x4a6274, metalness: 0.4, roughness: 0.4 }));
  const ventMat = keepM(new THREE.MeshBasicMaterial({ color: 0x9ad8ff }));
  const side = roomW / 2 - 1.2;
  for (const x of [side, -side]) {
    for (const z of [-3, 3]) {
      const unit = mute(new THREE.Mesh(keepG(new THREE.BoxGeometry(1.15, 2.35, 2.4)), crahMat));
      unit.position.set(x, 1.18, z);
      room.add(unit);
      const vent = mute(new THREE.Mesh(keepG(new THREE.PlaneGeometry(0.72, 1.45)), ventMat));
      // Plane local +Z is the face. rotation.y > 0 sends +Z toward +X (CCW from above).
      // +X unit faces inward (−X) with −π/2; −X unit faces inward (+X) with +π/2.
      vent.position.set(x > 0 ? x - 0.58 : x + 0.58, 1.25, z);
      vent.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2;
      room.add(vent);
    }
  }

  room.visible = readStageBg() === "datacenter";
  return { room, geos, mats };
}

export type StageRig = {
  follow: (camera: THREE.Camera) => void;
  apply: (theme: StageTheme) => void;
  dispose: () => void;
};

/**
 * Hemisphere, warm key, cool fill, brand rim, face light, and a horizon shell.
 * Fog near/far stay with the caller; apply() only recolors fog.
 * The shell follows the camera but keeps world-up so the ember line stays level.
 * Background mode (dusk / data center / void) is read at apply time.
 */
export function mountStage(scene: THREE.Scene, theme: StageTheme, radius: number): StageRig {
  const look = currentLook(theme);
  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiInt);
  const key = new THREE.DirectionalLight(look.key, look.keyInt);
  key.position.set(...look.keyPos);
  const fill = new THREE.DirectionalLight(look.fill, look.fillInt);
  fill.position.set(...look.fillPos);
  const rim = new THREE.DirectionalLight(look.rim, look.rimInt);
  rim.position.set(...look.rimPos);
  const face = new THREE.DirectionalLight(look.face, look.faceInt);
  face.position.set(...look.facePos);

  const geo = new THREE.SphereGeometry(radius, 24, 16);
  const mat = new THREE.MeshBasicMaterial({
    map: horizonTexture(look.horizon),
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const horizon = new THREE.Mesh(geo, mat);
  horizon.frustumCulled = false;
  horizon.renderOrder = -1;
  horizon.raycast = () => {};
  horizon.visible = readStageBg() === "dusk";
  scene.add(hemi, key, fill, rim, face, horizon);

  let room: ReturnType<typeof buildRoom> | null = null;
  let workshop: ReturnType<typeof mountWorkshop> | null = null;
  let painted = 0;
  let themeNow = theme;

  const syncEnv = () => {
    const bg = readStageBg();
    if (themeNow === "christmas" && bg === "dusk") {
      if (!workshop) {
        workshop = mountWorkshop(radius);
        scene.add(workshop.group);
      }
      workshop.setVisible(true);
    } else if (workshop) {
      workshop.setVisible(false);
    }
    if (bg === "datacenter") {
      if (!room) {
        room = buildRoom(radius);
        scene.add(room.room);
      }
      room.room.visible = true;
    } else if (room) {
      room.room.visible = false;
    }
  };

  return {
    follow(camera) {
      horizon.position.copy(camera.position);
      painted += 1;
      // First call is the first render. Build the yard on the next frame
      // so the racks paint before those geometries and shaders exist.
      if (painted > 1) syncEnv();
      if (!workshop) return;
      workshop.group.position.set(camera.position.x, 0, camera.position.z);
      workshop.tick();
    },
    apply(next) {
      themeNow = next;
      const bg = readStageBg();
      const row = stageLook(next, bg);
      if (scene.background instanceof THREE.Color) scene.background.setHex(row.bg);
      else scene.background = new THREE.Color(row.bg);
      if (scene.fog instanceof THREE.Fog) scene.fog.color.setHex(row.fog);
      hemi.color.setHex(row.hemiSky);
      hemi.groundColor.setHex(row.hemiGround);
      hemi.intensity = row.hemiInt;
      key.color.setHex(row.key);
      key.intensity = row.keyInt;
      fill.color.setHex(row.fill);
      fill.intensity = row.fillInt;
      rim.color.setHex(row.rim);
      rim.intensity = row.rimInt;
      face.color.setHex(row.face);
      face.intensity = row.faceInt;
      const map = horizonTexture(row.horizon);
      mat.map?.dispose();
      mat.map = map;
      mat.needsUpdate = true;
      horizon.visible = bg === "dusk";
    },
    dispose() {
      scene.remove(hemi, key, fill, rim, face, horizon);
      if (room) scene.remove(room.room);
      if (workshop) scene.remove(workshop.group);
      geo.dispose();
      mat.map?.dispose();
      mat.dispose();
      room?.geos.forEach((item) => item.dispose());
      room?.mats.forEach((item) => item.dispose());
      workshop?.dispose();
    },
  };
}

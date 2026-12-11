import * as THREE from "three";

/**
 * Santa's workshop, parked on the horizon of the Christmas dusk stage.
 * The group follows the camera's ground position so the yard stays behind
 * the racks instead of landing on a hall. Every mesh skips raycasts.
 * Void and the data-center room never show it.
 */

function mute<T extends THREE.Object3D>(obj: T): T {
  obj.raycast = () => {};
  return obj;
}

function flakeTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const glow = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    glow.addColorStop(0, "rgba(255,255,255,1)");
    glow.addColorStop(0.45, "rgba(255,255,255,0.75)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 32, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function stripeTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    for (let i = 0; i < 8; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? "#c81e2b" : "#f7f4f2";
      ctx.fillRect(0, i * 8, 16, 8);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export type Workshop = {
  group: THREE.Group;
  setVisible: (on: boolean) => void;
  tick: () => void;
  dispose: () => void;
};

export function mountWorkshop(radius: number): Workshop {
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const instances: THREE.InstancedMesh[] = [];
  const keepG = (geo: THREE.BufferGeometry) => {
    geos.push(geo);
    return geo;
  };
  const keepM = (mat: THREE.Material) => {
    mats.push(mat);
    return mat;
  };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => mute(new THREE.Mesh(keepG(geo), keepM(mat)));

  const s = radius > 80 ? 1 : 0.72;
  const dist = radius > 80 ? 46 : 32;
  const group = new THREE.Group();
  group.name = "santa-workshop";

  // Lambert stays off the rack Standard program. A point light here used to
  // recompile every rack shader the moment the yard became visible.
  const wall = keepM(new THREE.MeshLambertMaterial({ color: 0x8e2430 }));
  const trim = keepM(new THREE.MeshLambertMaterial({ color: 0xf4efe6 }));
  const snow = keepM(new THREE.MeshLambertMaterial({ color: 0xf4f8fb }));
  const timber = keepM(new THREE.MeshLambertMaterial({ color: 0x5a3828 }));
  const pine = keepM(new THREE.MeshLambertMaterial({ color: 0x146c3a }));
  const pineDeep = keepM(new THREE.MeshLambertMaterial({ color: 0x0e5a34 }));
  const giftRed = keepM(new THREE.MeshLambertMaterial({ color: 0xc81e2b }));
  const giftGreen = keepM(new THREE.MeshLambertMaterial({ color: 0x0b8457 }));
  const windowMat = keepM(new THREE.MeshBasicMaterial({ color: 0xffc56e }));
  const stripes = stripeTexture();
  textures.push(stripes);
  const caneMat = keepM(new THREE.MeshLambertMaterial({ map: stripes }));

  const house = new THREE.Group();
  const body = mesh(new THREE.BoxGeometry(8.6 * s, 4.2 * s, 6.4 * s), wall);
  body.position.y = 2.1 * s;
  const roof = mesh(new THREE.ConeGeometry(6.5 * s, 2.7 * s, 4), snow);
  roof.position.y = 5.15 * s;
  roof.rotation.y = Math.PI / 4;
  const chimney = mesh(new THREE.BoxGeometry(0.7 * s, 1.5 * s, 0.7 * s), trim);
  chimney.position.set(-1.7 * s, 6.05 * s, 0.4 * s);
  const door = mesh(new THREE.BoxGeometry(1.5 * s, 2.3 * s, 0.12 * s), timber);
  door.position.set(0, 1.15 * s, 3.26 * s);
  const wreath = mesh(new THREE.TorusGeometry(0.38 * s, 0.08 * s, 6, 14), pine);
  wreath.position.set(0, 1.35 * s, 3.36 * s);
  const sill = mesh(new THREE.BoxGeometry(8.8 * s, 0.18 * s, 6.6 * s), trim);
  sill.position.y = 0.09 * s;
  for (const x of [-2.15, 2.15]) {
    const pane = mesh(new THREE.PlaneGeometry(1.35 * s, 1.15 * s), windowMat);
    pane.position.set(x * s, 2.45 * s, 3.22 * s);
    house.add(pane);
  }
  const pad = mesh(new THREE.CircleGeometry(7.2 * s, 22), snow);
  // Circle is in XY. -π/2 lays it on the ground, normal +Y, visible from the camera.
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.02 * s;
  house.add(body, roof, chimney, door, wreath, sill, pad);
  // The cluster camera sits at (+2.4, +14) and looks at the hall, so the
  // view center at this depth is near x=-8, not x=0. x=-19 puts the facade
  // in the open sky left of the rack name labels. Roof radius is 6.5.
  const anchorX = -19 * s;
  house.position.set(anchorX, 0, -dist);
  group.add(house);

  const caneGeo = keepG(new THREE.CylinderGeometry(0.13 * s, 0.13 * s, 2.4 * s, 8));
  // Arc starts on +X and sweeps through +Y: the upper half, face-on to a camera on +Z.
  const hookGeo = keepG(new THREE.TorusGeometry(0.34 * s, 0.13 * s, 6, 10, Math.PI));
  const placed = (geo: THREE.BufferGeometry, mat: THREE.Material) => mute(new THREE.Mesh(geo, mat));
  for (const side of [-1, 1]) {
    const pole = placed(caneGeo, caneMat);
    pole.position.set(side * 1.35 * s, 1.2 * s, 3.7 * s);
    const hook = placed(hookGeo, caneMat);
    hook.position.set(side * 1.35 * s, 2.4 * s, 3.7 * s);
    house.add(pole, hook);
  }

  for (const [dx, color] of [
    [-1.15, giftRed],
    [1.2, giftGreen],
    [0.15, giftRed],
  ] as const) {
    const box = mesh(new THREE.BoxGeometry(0.7 * s, 0.55 * s, 0.7 * s), color);
    box.position.set(dx * s, 0.28 * s, 4.3 * s);
    box.rotation.y = dx;
    const ribbon = mesh(new THREE.BoxGeometry(0.12 * s, 0.58 * s, 0.72 * s), trim);
    ribbon.position.copy(box.position);
    ribbon.rotation.y = box.rotation.y;
    house.add(box, ribbon);
  }

  const trunkGeo = keepG(new THREE.CylinderGeometry(0.12 * s, 0.16 * s, 0.55 * s, 6));
  // Cones are authored at height 1. Instance scale h restores the old sizes,
  // including the extra * s on the radius: 0.85 * s * (h / 3.4).
  const lowerGeo = keepG(new THREE.ConeGeometry((0.85 * s) / 3.4, 0.55, 7));
  const upperGeo = keepG(new THREE.ConeGeometry((0.58 * s) / 3.4, 0.42, 7));
  const capGeo = keepG(new THREE.ConeGeometry((0.22 * s) / 3.4, 0.16, 6));
  // x and dz are in units of s. The house roof covers about x=-25.5 to -12.5,
  // so pines stay outside that span. Two depths make a thicker treeline.
  const trees: [number, number, number][] = [
    [-27.6, -2.4, 4.8],
    [-26.6, 0.4, 3.6],
    [-26.2, -4.2, 5.2],
    [-11.4, 0.5, 5.4],
    [-11.2, -2.6, 3.5],
    [-9.2, 2.2, 4.1],
    [-9.0, -1.2, 5.6],
    [-7.0, -3.8, 3.3],
    [-6.6, 0.4, 4.7],
    [-4.6, 2.6, 3.6],
    [-4.4, -1.6, 5.2],
    [-2.4, -3.4, 3.4],
    [-2.0, 1.0, 4.5],
    [0.2, 2.8, 3.5],
    [0.4, -1.0, 5.5],
    [2.4, -3.2, 3.3],
    [2.6, 0.8, 4.8],
    [4.6, 2.4, 3.7],
    [4.8, -1.4, 5.3],
    [6.8, -3.0, 3.4],
    [7.0, 1.2, 4.6],
    [9.0, 2.8, 3.4],
    [9.2, -0.6, 5.6],
    [11.2, -2.8, 3.6],
    [11.4, 1.4, 4.8],
    [13.4, 2.6, 3.5],
    [13.6, -1.0, 5.1],
    [15.6, -2.6, 3.6],
    [15.8, 0.8, 4.4],
    [17.8, 2.2, 3.7],
    [18.0, -1.2, 4.9],
    [20.0, 0.6, 3.8],
    [20.2, -2.2, 4.6],
  ];
  const dummy = new THREE.Object3D();
  const plant = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    yAt: (h: number) => number,
    scaleAt: (h: number) => number,
  ) => {
    const batch = mute(new THREE.InstancedMesh(geo, mat, trees.length));
    // The default bounds ignore instance transforms, which would cull the treeline.
    batch.frustumCulled = false;
    for (let i = 0; i < trees.length; i += 1) {
      const [x, dz, tableH] = trees[i];
      const h = tableH * s;
      const scale = scaleAt(h);
      dummy.position.set(x * s, yAt(h), -dist + dz * s);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      batch.setMatrixAt(i, dummy.matrix);
    }
    batch.instanceMatrix.needsUpdate = true;
    instances.push(batch);
    group.add(batch);
    return batch;
  };

  plant(trunkGeo, timber, () => 0.27 * s, () => 1);
  const lowerBatch = plant(lowerGeo, pineDeep, (h) => 0.45 * s + h * 0.22, (h) => h);
  plant(upperGeo, pine, (h) => 0.45 * s + h * 0.5, (h) => h);
  plant(capGeo, snow, (h) => 0.45 * s + h * 0.68, (h) => h);
  if (process.env.NODE_ENV !== "production") {
    const probe = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    lowerBatch.getMatrixAt(0, probe);
    probe.decompose(pos, quat, scl);
    const [x0, dz0, table0] = trees[0];
    const h0 = table0 * s;
    const baseRadius = (0.85 * s) / 3.4;
    if (Math.abs(pos.x - x0 * s) > 1e-4 || Math.abs(pos.z - (-dist + dz0 * s)) > 1e-4) {
      throw new Error("workshop pine instance left the treeline");
    }
    if (Math.abs(pos.y - (0.45 * s + h0 * 0.22)) > 1e-4) {
      throw new Error("workshop pine height drifted");
    }
    if (Math.abs(baseRadius * scl.x - 0.85 * s * (h0 / 3.4)) > 1e-4 || Math.abs(0.55 * scl.y - h0 * 0.55) > 1e-4) {
      throw new Error("workshop pine scale drifted");
    }
  }

  const count = 180;
  const snowGeo = keepG(new THREE.BufferGeometry());
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const span = 14;
  const near = 12;
  const far = dist + 8;
  for (let i = 0; i < count; i += 1) {
    const z = -(near + Math.random() * (far - near));
    const half = Math.abs(z) * 0.32;
    positions[i * 3] = (Math.random() - 0.5) * 2 * half;
    positions[i * 3 + 1] = Math.random() * span;
    positions[i * 3 + 2] = z;
    speeds[i] = 0.7 + Math.random() * 1.6;
  }
  snowGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const flakesTex = flakeTexture();
  textures.push(flakesTex);
  const snowMat = keepM(
    new THREE.PointsMaterial({
      color: 0xffffff,
      map: flakesTex,
      size: 0.34 * s,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const flakes = mute(new THREE.Points(snowGeo, snowMat));
  group.add(flakes);

  const homeY = new Float32Array(count);
  for (let i = 0; i < count; i += 1) homeY[i] = positions[i * 3 + 1];

  return {
    group,
    setVisible(on) {
      group.visible = on;
    },
    tick() {
      if (!group.visible) return;
      const attr = snowGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const t = performance.now() * 0.001;
      for (let i = 0; i < count; i += 1) {
        let y = homeY[i] - ((t * speeds[i]) % span);
        if (y < 0) y += span;
        arr[i * 3 + 1] = y;
      }
      attr.needsUpdate = true;
    },
    dispose() {
      instances.forEach((batch) => batch.dispose());
      geos.forEach((geo) => geo.dispose());
      mats.forEach((mat) => mat.dispose());
      textures.forEach((tex) => tex.dispose());
    },
  };
}

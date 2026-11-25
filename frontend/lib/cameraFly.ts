import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type CameraFly = {
  t: number;
  dur: number;
  fromP: THREE.Vector3;
  toP: THREE.Vector3;
  fromT: THREE.Vector3;
  toT: THREE.Vector3;
};

type OrbitInternals = OrbitControls & {
  _sphericalDelta: { set: (x: number, y: number, z: number) => void };
  _panOffset: { set: (x: number, y: number, z: number) => void };
  _scale: number;
};

const fromOff = new THREE.Vector3();
const toOff = new THREE.Vector3();
const dirA = new THREE.Vector3();
const dirB = new THREE.Vector3();
const swing = new THREE.Quaternion();
const partial = new THREE.Quaternion();

/** Drop a click's leftover rotate/pan so it cannot fight the scripted move. */
export function holdOrbit(controls: OrbitControls) {
  const ctl = controls as OrbitInternals;
  ctl.enabled = false;
  ctl._sphericalDelta.set(0, 0, 0);
  ctl._panOffset.set(0, 0, 0);
  ctl._scale = 1;
}

/** Hand the posed camera back. Call only when the end pose is inside the polar limit. */
export function releaseOrbit(controls: OrbitControls) {
  const ctl = controls as OrbitInternals;
  ctl._sphericalDelta.set(0, 0, 0);
  ctl._panOffset.set(0, 0, 0);
  ctl._scale = 1;
  ctl.enabled = true;
  ctl.update();
}

/**
 * Ease the camera along the arc between two orbits.
 * Smoothstep has zero slope at both ends, so a long frame does not kick the view.
 * Returns false once the fly has been released to OrbitControls.
 */
export function stepCameraFly(camera: THREE.Camera, controls: OrbitControls, fly: CameraFly, dt: number): boolean {
  fly.t += Math.max(0, dt);
  const k = Math.min(1, fly.t / fly.dur);
  const e = k * k * (3 - 2 * k);
  controls.target.lerpVectors(fly.fromT, fly.toT, e);
  fromOff.copy(fly.fromP).sub(fly.fromT);
  toOff.copy(fly.toP).sub(fly.toT);
  const aLen = fromOff.length();
  const bLen = toOff.length();
  if (aLen < 1e-4 || bLen < 1e-4) {
    camera.position.lerpVectors(fly.fromP, fly.toP, e);
  } else {
    dirA.copy(fromOff).multiplyScalar(1 / aLen);
    dirB.copy(toOff).multiplyScalar(1 / bLen);
    const dot = THREE.MathUtils.clamp(dirA.dot(dirB), -1, 1);
    if (dot > 0.9995) {
      dirA.lerp(dirB, e).normalize();
    } else {
      // setFromUnitVectors rotates dirA onto dirB. Slerp that swing by e.
      swing.setFromUnitVectors(dirA, dirB);
      partial.identity().slerp(swing, e);
      dirA.applyQuaternion(partial);
    }
    const len = aLen + (bLen - aLen) * e;
    camera.position.copy(controls.target).addScaledVector(dirA, len);
  }
  camera.lookAt(controls.target);
  if (k < 1) return true;
  camera.position.copy(fly.toP);
  controls.target.copy(fly.toT);
  camera.lookAt(controls.target);
  releaseOrbit(controls);
  return false;
}

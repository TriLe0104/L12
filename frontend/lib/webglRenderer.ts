import * as THREE from "three";

type RendererOptions = {
  antialias?: boolean;
  alpha?: boolean;
};

/**
 * Open WebGL2 without `powerPreference: "high-performance"`.
 * That hint makes Chrome bind a second GPU stream, and the bind fails with
 * "BindToCurrentSequence failed". A context `dispose()` does not free also
 * counts toward Chrome's live-context cap, so the next page cannot start.
 */
export function createWebGLRenderer(options: RendererOptions = {}) {
  const alpha = options.alpha ?? false;
  const antialias = options.antialias ?? false;
  const attempts: WebGLContextAttributes[] = [
    { alpha, depth: true, stencil: false, antialias, failIfMajorPerformanceCaveat: false, powerPreference: "default" },
    { alpha, depth: true, stencil: false, antialias: false, failIfMajorPerformanceCaveat: false, powerPreference: "low-power" },
    { alpha, depth: true, stencil: false, antialias: false, failIfMajorPerformanceCaveat: false },
  ];
  for (const attributes of attempts) {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", attributes);
    if (!gl) continue;
    try {
      return new THREE.WebGLRenderer({
        canvas,
        context: gl,
        antialias: Boolean(attributes.antialias),
        alpha: Boolean(attributes.alpha),
      });
    } catch {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
  return null;
}

export function releaseRenderer(renderer: THREE.WebGLRenderer) {
  renderer.dispose();
  renderer.forceContextLoss();
  renderer.domElement.remove();
}

export type StageBg = "dusk" | "void" | "datacenter";

export const STAGE_BGS: { id: StageBg; label: string }[] = [
  { id: "dusk", label: "Dusk" },
  { id: "datacenter", label: "Data center" },
  { id: "void", label: "Black void" },
];

const KEY = "l12-stage-bg";
export const STAGE_BG_EVENT = "l12-stage-bg";

export function readStageBg(): StageBg {
  if (typeof window === "undefined") return "dusk";
  try {
    const value = localStorage.getItem(KEY);
    if (value === "void" || value === "datacenter" || value === "dusk") return value;
  } catch {
    /* private mode */
  }
  return "dusk";
}

export function ensureStageBg() {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.stageBg = readStageBg();
}

export function writeStageBg(bg: StageBg) {
  try {
    localStorage.setItem(KEY, bg);
  } catch {
    /* private mode */
  }
  if (typeof document !== "undefined") document.documentElement.dataset.stageBg = bg;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STAGE_BG_EVENT, { detail: bg }));
  }
}

"use client";

import { useSyncExternalStore, type CSSProperties } from "react";

import type { UiTheme } from "@/lib/ui-theme";

/** Fractions of the cat face. x/y is the image's top-left. w is its width. */
export type HatFit = { x: number; y: number; w: number };

export type HatId = "none" | "santa" | "elf" | "party" | "beanie" | "tophat";

export type HatState = HatFit & { id: HatId };

const THEMES: UiTheme[] = ["meow", "scc", "christmas"];
/** v3 ignores the old shared box. Those x/y/w values seated the wrong edge. */
const KEY = "l12-mona-hats-v3";

const CAT = 5.2 * 16;
export const HAT_DEFAULT: HatFit = {
  x: (1.68 * 16 - 4) / CAT,
  y: (-0.1 * 16 - 4) / CAT,
  w: (2.5 * 16) / CAT,
};

/**
 * Each number seats the hat's underside opening on the crown between Mona's
 * ears (face x 0.423, y 0.255). Party and beanie use the dark oval. Elf and
 * Santa use the fur's under-curve. The top hat uses the brim ellipse.
 */
const HAT_FITS: Record<Exclude<HatId, "none">, HatFit> = {
  santa: { x: 0.2565, y: 0.0516, w: 0.3255 },
  elf: { x: 0.2524, y: -0.0379, w: 0.449 },
  party: { x: 0.2662, y: -0.1752, w: 0.3237 },
  beanie: { x: 0.2471, y: -0.0518, w: 0.3353 },
  tophat: { x: 0.2685, y: 0.0354, w: 0.3967 },
};

export const HAT_OPTIONS: { id: Exclude<HatId, "none">; label: string; src: string }[] = [
  { id: "santa", label: "Santa", src: "/brand/santa-hat.png?v=5" },
  { id: "elf", label: "Elf", src: "/brand/hats/elf.png?v=5" },
  { id: "party", label: "Party", src: "/brand/hats/party.png?v=5" },
  { id: "beanie", label: "Beanie", src: "/brand/hats/beanie.png?v=5" },
  { id: "tophat", label: "Top hat", src: "/brand/hats/tophat.png?v=5" },
];

const HAT_IDS = new Set<string>(["none", ...HAT_OPTIONS.map((hat) => hat.id)]);

type WearId = Exclude<HatId, "none">;
type Slot = { id: HatId; custom: Partial<Record<WearId, HatFit>> };
type Book = Record<UiTheme, Slot>;
type View = Record<UiTheme, HatState>;

const DEFAULT_ID: Record<UiTheme, HatId> = {
  meow: "none",
  scc: "none",
  christmas: "santa",
};

const X_MIN = -0.6;
const X_MAX = 0.95;
const Y_MIN = -0.85;
const Y_MAX = 0.85;
const W_MIN = 0.16;
const W_MAX = 1.35;

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

function isTheme(value: string): value is UiTheme {
  return value === "meow" || value === "scc" || value === "christmas";
}

export function isHatId(value: unknown): value is HatId {
  return typeof value === "string" && HAT_IDS.has(value);
}

function isWearId(value: string): value is WearId {
  return value !== "none" && HAT_IDS.has(value);
}

export function hatSrc(id: string | null | undefined) {
  return HAT_OPTIONS.find((hat) => hat.id === id)?.src ?? null;
}

export function clampHat(fit: HatFit): HatFit {
  return {
    x: round4(Math.min(X_MAX, Math.max(X_MIN, fit.x))),
    y: round4(Math.min(Y_MAX, Math.max(Y_MIN, fit.y))),
    w: round4(Math.min(W_MAX, Math.max(W_MIN, fit.w))),
  };
}

export function defaultHatFit(id: HatId): HatFit {
  if (id === "none") return HAT_DEFAULT;
  return HAT_FITS[id];
}

function fitFor(id: HatId, custom: Slot["custom"]): HatFit {
  if (id === "none") return HAT_DEFAULT;
  return custom[id] ?? HAT_FITS[id];
}

function sameFit(a: HatFit, b: HatFit) {
  return round4(a.x) === round4(b.x) && round4(a.y) === round4(b.y) && round4(a.w) === round4(b.w);
}

export function hatIsDefault(theme: UiTheme, state: HatState) {
  if (state.id !== DEFAULT_ID[theme]) return false;
  return sameFit(state, defaultHatFit(state.id));
}

export function hatBoxStyle(fit: HatFit & { r?: number }): CSSProperties {
  const turn = typeof fit.r === "number" && Number.isFinite(fit.r) ? fit.r : 0;
  return {
    left: `${fit.x * 100}%`,
    top: `${fit.y * 100}%`,
    width: `${fit.w * 100}%`,
    maxWidth: "none",
    maxHeight: "none",
    transform: turn ? `rotate(${turn}deg)` : undefined,
    transformOrigin: "center center",
  };
}

function parseFit(value: unknown): HatFit | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<HatFit>;
  if (typeof row.x !== "number" || typeof row.y !== "number" || typeof row.w !== "number") return null;
  if (!Number.isFinite(row.x) || !Number.isFinite(row.y) || !Number.isFinite(row.w)) return null;
  return clampHat({ x: row.x, y: row.y, w: row.w });
}

function emptySlot(theme: UiTheme): Slot {
  return { id: DEFAULT_ID[theme], custom: {} };
}

function parseSlot(theme: UiTheme, value: unknown): Slot {
  const slot = emptySlot(theme);
  if (!value || typeof value !== "object") return slot;
  const row = value as { id?: unknown; custom?: unknown };
  if (isHatId(row.id)) slot.id = row.id;
  if (!row.custom || typeof row.custom !== "object") return slot;
  for (const [key, fit] of Object.entries(row.custom as Record<string, unknown>)) {
    if (!isWearId(key)) continue;
    const parsed = parseFit(fit);
    if (!parsed || sameFit(parsed, HAT_FITS[key])) continue;
    slot.custom[key] = parsed;
  }
  return slot;
}

function resolve(slot: Slot): HatState {
  return { id: slot.id, ...fitFor(slot.id, slot.custom) };
}

function toView(book: Book): View {
  return {
    meow: resolve(book.meow),
    scc: resolve(book.scc),
    christmas: resolve(book.christmas),
  };
}

const SERVER_BOOK: Book = {
  meow: emptySlot("meow"),
  scc: emptySlot("scc"),
  christmas: emptySlot("christmas"),
};
const SERVER_VIEW: View = toView(SERVER_BOOK);

function readStored(): Book {
  const book: Book = {
    meow: emptySlot("meow"),
    scc: emptySlot("scc"),
    christmas: emptySlot("christmas"),
  };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return book;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    for (const theme of THEMES) {
      if (parsed && typeof parsed === "object" && theme in parsed) book[theme] = parseSlot(theme, parsed[theme]);
    }
  } catch {
    /* ignore */
  }
  return book;
}

let slots: Book = SERVER_BOOK;
let view: View = SERVER_VIEW;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function write(next: Book) {
  try {
    const slim: Partial<Book> = {};
    for (const theme of THEMES) {
      const slot = next[theme];
      const moved = slot.id !== DEFAULT_ID[theme] || Object.keys(slot.custom).length > 0;
      if (moved) slim[theme] = slot;
    }
    if (Object.keys(slim).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(slim));
  } catch {
    /* ignore */
  }
}

function replace(next: Book) {
  slots = next;
  view = toView(slots);
  write(slots);
  emit();
}

if (typeof window !== "undefined") {
  slots = readStored();
  view = toView(slots);
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== KEY) return;
    slots = readStored();
    view = toView(slots);
    emit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return view;
}

function getServerSnapshot() {
  return SERVER_VIEW;
}

export function setHatFit(theme: UiTheme, fit: HatFit) {
  if (!isTheme(theme)) return;
  const current = slots[theme];
  if (current.id === "none") return;
  const nextFit = clampHat(fit);
  const custom = { ...current.custom };
  if (sameFit(nextFit, HAT_FITS[current.id])) delete custom[current.id];
  else custom[current.id] = nextFit;
  const next = { id: current.id, custom };
  if (resolve(next).x === view[theme].x && resolve(next).y === view[theme].y && resolve(next).w === view[theme].w) return;
  replace({ ...slots, [theme]: next });
}

export function setHatId(theme: UiTheme, id: HatId) {
  if (!isTheme(theme) || !isHatId(id)) return;
  if (slots[theme].id === id) return;
  replace({ ...slots, [theme]: { id, custom: slots[theme].custom } });
}

export function resetHat(theme: UiTheme) {
  if (!isTheme(theme)) return;
  const current = slots[theme];
  const id = DEFAULT_ID[theme];
  const custom = { ...current.custom };
  if (id !== "none") delete custom[id];
  if (current.id === id && Object.keys(custom).length === Object.keys(current.custom).length) return;
  replace({ ...slots, [theme]: { id, custom } });
}

/** Drop every saved photo-hat seat for a theme. Reset outfit uses this. */
export function clearHatCustoms(theme: UiTheme) {
  if (!isTheme(theme)) return;
  const id = DEFAULT_ID[theme];
  const current = slots[theme];
  if (current.id === id && Object.keys(current.custom).length === 0) return;
  replace({ ...slots, [theme]: { id, custom: {} } });
}

export function useMonaHat(theme: UiTheme) {
  const all = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return all[theme];
}

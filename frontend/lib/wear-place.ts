"use client";

import { useSyncExternalStore } from "react";

import { isPngHat, wearFit, type WearSlot } from "@/lib/cosmetics";
import { clampHat, defaultHatFit, isHatId, type HatFit } from "@/lib/santa-hat";
import type { UiTheme } from "@/lib/ui-theme";

/** Where a worn piece sits on Mona. r is degrees, clockwise. */
export type WearPlace = HatFit & { r: number };

const THEMES: UiTheme[] = ["meow", "scc", "christmas"];
const KEY = "l12-mona-place-v1";

type Book = Record<UiTheme, Record<string, WearPlace>>;

function emptyBook(): Book {
  return { meow: {}, scc: {}, christmas: {} };
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

export function clampTurn(value: number) {
  if (!Number.isFinite(value)) return 0;
  const wrapped = ((((value + 180) % 360) + 360) % 360) - 180;
  return round1(wrapped);
}

export function clampPlace(fit: WearPlace): WearPlace {
  const box = clampHat(fit);
  return { ...box, r: clampTurn(fit.r) };
}

export function defaultPlace(id: string, slot: WearSlot): WearPlace {
  const box = isPngHat(id) && isHatId(id) && id !== "none" ? defaultHatFit(id) : wearFit(slot);
  return { ...box, r: 0 };
}

function samePlace(a: WearPlace, b: WearPlace) {
  const left = clampPlace(a);
  const right = clampPlace(b);
  return left.x === right.x && left.y === right.y && left.w === right.w && left.r === right.r;
}

function parsePlace(value: unknown): WearPlace | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<WearPlace>;
  if (typeof row.x !== "number" || typeof row.y !== "number" || typeof row.w !== "number") return null;
  if (!Number.isFinite(row.x) || !Number.isFinite(row.y) || !Number.isFinite(row.w)) return null;
  const turn = typeof row.r === "number" && Number.isFinite(row.r) ? row.r : 0;
  return clampPlace({ x: row.x, y: row.y, w: row.w, r: turn });
}

function readStored(): Book {
  const book = emptyBook();
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return book;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    for (const theme of THEMES) {
      const rows = parsed?.[theme];
      if (!rows || typeof rows !== "object") continue;
      for (const [id, fit] of Object.entries(rows as Record<string, unknown>)) {
        const place = parsePlace(fit);
        if (place) book[theme][id] = place;
      }
    }
  } catch {
    /* ignore */
  }
  return book;
}

const SERVER_BOOK = emptyBook();
let book: Book = SERVER_BOOK;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function write(next: Book) {
  try {
    const slim: Partial<Book> = {};
    for (const theme of THEMES) {
      if (Object.keys(next[theme]).length > 0) slim[theme] = next[theme];
    }
    if (Object.keys(slim).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(slim));
  } catch {
    /* ignore */
  }
}

function replace(next: Book) {
  book = next;
  write(book);
  emit();
}

if (typeof window !== "undefined") {
  book = readStored();
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== KEY) return;
    book = readStored();
    emit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return book;
}

function getServerSnapshot() {
  return SERVER_BOOK;
}

export function setWearPlace(theme: UiTheme, id: string, slot: WearSlot, fit: WearPlace) {
  if (!THEMES.includes(theme) || !id) return;
  const nextFit = clampPlace(fit);
  const themeRows = { ...book[theme] };
  if (samePlace(nextFit, defaultPlace(id, slot))) delete themeRows[id];
  else themeRows[id] = nextFit;
  const prev = book[theme][id];
  if (prev && samePlace(prev, nextFit)) return;
  if (!prev && !themeRows[id]) return;
  replace({ ...book, [theme]: themeRows });
}

export function resetWearTheme(theme: UiTheme) {
  if (!THEMES.includes(theme) || Object.keys(book[theme]).length === 0) return;
  replace({ ...book, [theme]: {} });
}

export function useWearTheme(theme: UiTheme): Record<string, WearPlace> {
  const all = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return all[theme];
}

"use client";

import { useSyncExternalStore } from "react";

import { API_BASE, ApiError, getToken } from "@/lib/api";
import type { Tier, WearSlot } from "@/lib/cosmetics";

export type Cosmetic = { id: string; name: string; tier: Tier; slot: WearSlot };
export type Drop = Cosmetic & { is_new: boolean };

type Equipped = Record<"meow" | "scc" | "christmas", Record<WearSlot, string | null>>;

export type LootView = {
  ready: boolean;
  points: number;
  chestCost: number;
  items: Record<string, number>;
  equipped: Equipped;
  catalog: Cosmetic[];
  weights: Partial<Record<Tier, number>>;
  error: string | null;
  queued: number;
};

type Payload = {
  points: number;
  chest_cost: number;
  items: Record<string, number>;
  equipped: Equipped;
  catalog: Cosmetic[];
  weights: Partial<Record<Tier, number>>;
  granted?: number;
  drop?: Drop;
  drops?: Drop[];
};

const EMPTY_EQUIPPED: Equipped = {
  meow: { head: null, face: null, neck: null },
  scc: { head: null, face: null, neck: null },
  christmas: { head: null, face: null, neck: null },
};

let serverPoints = 0;
let pending = 0;
let inflight = 0;
let timer: number | null = null;
let loading: Promise<void> | null = null;
let flushChain: Promise<void> = Promise.resolve();
const INITIAL: LootView = {
  ready: false,
  points: 0,
  chestCost: 100,
  items: {},
  equipped: EMPTY_EQUIPPED,
  catalog: [],
  weights: {},
  error: null,
  queued: 0,
};
let view: LootView = INITIAL;

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function publish() {
  view = { ...view, points: serverPoints + pending + inflight, queued: pending + inflight };
  emit();
}

function take(payload: Payload) {
  serverPoints = payload.points;
  view = {
    ready: true,
    points: payload.points + pending + inflight,
    chestCost: payload.chest_cost || 100,
    items: payload.items || {},
    equipped: payload.equipped || EMPTY_EQUIPPED,
    catalog: payload.catalog || [],
    weights: payload.weights || {},
    error: null,
    queued: pending + inflight,
  };
  emit();
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

/** Replace the server balance after a bet or a payout. Queued clicks stay on top. */
export function noteLootPoints(points: number) {
  serverPoints = points;
  if (!view.ready) view = { ...view, ready: true };
  publish();
}

export function ensureLoot(): Promise<void> {
  if (view.ready) return Promise.resolve();
  if (loading) return loading;
  loading = request<Payload>("/api/loot")
    .then((payload) => {
      take(payload);
    })
    .catch((err: unknown) => {
      view = { ...view, error: err instanceof Error ? err.message : "Could not load the closet" };
      emit();
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

function schedule() {
  if (pending >= 15) {
    void flushLoot();
    return;
  }
  if (timer == null) timer = window.setTimeout(() => void flushLoot(), 4000);
}

let pointFrame: number | null = null;

/** One point per trusted click. The dock repaints once per frame, and the API is flushed in batches. */
export function noteLootClick() {
  if (pending + inflight >= 40) return;
  pending += 1;
  view = { ...view, points: serverPoints + pending + inflight, queued: pending + inflight };
  if (pointFrame == null && typeof window !== "undefined") {
    pointFrame = window.requestAnimationFrame(() => {
      pointFrame = null;
      emit();
    });
  }
  if (!view.ready) {
    void ensureLoot().then(() => flushLoot());
    return;
  }
  schedule();
}

async function drainLoot() {
  if (timer != null) {
    window.clearTimeout(timer);
    timer = null;
  }
  if (!view.ready) await ensureLoot();
  while (pending > 0) {
    const n = Math.min(25, pending);
    pending -= n;
    inflight += n;
    publish();
    try {
      const payload = await request<Payload>("/api/loot/tap", {
        method: "POST",
        body: JSON.stringify({ n }),
      });
      inflight = 0;
      take(payload);
    } catch {
      pending += n;
      inflight = 0;
      publish();
      timer = window.setTimeout(() => void flushLoot(), 2000);
      return;
    }
  }
}

/** Sends queued clicks. Overlapping calls wait their turn so a chest cannot overwrite a tap. */
export function flushLoot(): Promise<void> {
  const run = flushChain.then(drainLoot, drainLoot);
  flushChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function openChest(count = 1): Promise<Drop[]> {
  await flushLoot();
  const payload = await request<Payload>("/api/loot/open", {
    method: "POST",
    body: JSON.stringify({ n: count }),
  });
  take(payload);
  const drops = payload.drops ?? (payload.drop ? [payload.drop] : []);
  if (drops.length === 0) throw new ApiError(500, "The chest came back empty");
  return drops;
}

export async function tradeTier(tier: Tier): Promise<Drop> {
  await flushLoot();
  const payload = await request<Payload>("/api/loot/trade", {
    method: "POST",
    body: JSON.stringify({ tier }),
  });
  take(payload);
  if (!payload.drop) throw new ApiError(500, "The trade came back empty");
  return payload.drop;
}

export async function equipWear(theme: string, slot: WearSlot, id: string | null) {
  await flushLoot();
  const payload = await request<Payload>("/api/loot/equip", {
    method: "POST",
    body: JSON.stringify({ theme, slot, id }),
  });
  take(payload);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return view;
}

function getServerSnapshot() {
  return INITIAL;
}

export function useLoot() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Closet and Mona ignore the point counter, so a click does not redraw them. */
export type LootWardrobe = {
  ready: boolean;
  chestCost: number;
  items: Record<string, number>;
  equipped: Equipped;
  catalog: Cosmetic[];
  weights: Partial<Record<Tier, number>>;
};

const SERVER_WARDROBE: LootWardrobe = {
  ready: false,
  chestCost: INITIAL.chestCost,
  items: INITIAL.items,
  equipped: INITIAL.equipped,
  catalog: INITIAL.catalog,
  weights: INITIAL.weights,
};

let wardrobeCache: LootWardrobe = SERVER_WARDROBE;

function getWardrobeSnapshot(): LootWardrobe {
  const prev = wardrobeCache;
  if (
    prev.ready === view.ready &&
    prev.chestCost === view.chestCost &&
    prev.items === view.items &&
    prev.equipped === view.equipped &&
    prev.catalog === view.catalog &&
    prev.weights === view.weights
  ) {
    return prev;
  }
  wardrobeCache = {
    ready: view.ready,
    chestCost: view.chestCost,
    items: view.items,
    equipped: view.equipped,
    catalog: view.catalog,
    weights: view.weights,
  };
  return wardrobeCache;
}

function getWardrobeServerSnapshot() {
  return SERVER_WARDROBE;
}

export function useLootWardrobe() {
  return useSyncExternalStore(subscribe, getWardrobeSnapshot, getWardrobeServerSnapshot);
}

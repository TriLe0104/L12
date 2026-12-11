import type { HatFit } from "@/lib/santa-hat";

/** Slots Mona can wear. Ids match backend/app/loot_catalog.py. */
export type WearSlot = "head" | "face" | "neck";

export type Tier = "common" | "uncommon" | "rare" | "legendary" | "limited";

const PNG_HATS = new Set(["party", "beanie", "tophat", "elf", "santa"]);

export function isPngHat(id: string | null | undefined): boolean {
  return !!id && PNG_HATS.has(id);
}

/**
 * SVG pieces are drawn in a square. The head's contact point is (0.5, 0.88),
 * which lands on the crown. Glasses center on the eye. Collars sit on the neck.
 */
export function wearFit(slot: WearSlot): HatFit {
  if (slot === "face") return { x: 0.137, y: 0.149, w: 0.36 };
  if (slot === "neck") return { x: 0.24, y: 0.2, w: 0.44 };
  return { x: 0.193, y: -0.157, w: 0.46 };
}

export const TIER_COLOR: Record<Tier, string> = {
  common: "#c5c8d4",
  uncommon: "#3dba6a",
  rare: "#4c8dff",
  legendary: "#f0a202",
  limited: "#ff4d6a",
};

export const TIER_LABEL: Record<Tier, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  legendary: "Legendary",
  limited: "Limited",
};

export function isTier(value: string): value is Tier {
  return value in TIER_LABEL;
}

"use client";

import { memo, useState } from "react";

import { CosmeticMark } from "@/components/CosmeticMark";
import { LootChest } from "@/components/LootChest";
import { TIER_COLOR, TIER_LABEL, isPngHat, isTier, type Tier, type WearSlot } from "@/lib/cosmetics";
import { equipWear, tradeTier, useLootWardrobe, type Cosmetic, type Drop } from "@/lib/loot-client";
import { hatSrc } from "@/lib/santa-hat";
import { useUiTheme } from "@/lib/ui-theme";

const SLOT_LABEL: Record<WearSlot, string> = {
  head: "Hats",
  face: "Glasses",
  neck: "Collars and capes",
};

const TRADE: Tier[] = ["common", "uncommon", "rare", "legendary"];

function Art({ id }: { id: string }) {
  const src = isPngHat(id) ? hatSrc(id) : null;
  return (
    <span className="closet-art">
      {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <CosmeticMark id={id} />}
    </span>
  );
}

export const MonaCloset = memo(function MonaCloset() {
  const loot = useLootWardrobe();
  const { theme } = useUiTheme();
  const [drop, setDrop] = useState<Drop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const worn = loot.equipped[theme];

  async function wear(item: Cosmetic) {
    const current = worn?.[item.slot];
    const next = current === item.id ? null : item.id;
    setError(null);
    try {
      await equipWear(theme, item.slot, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not wear that");
    }
  }

  async function trade(tier: Tier) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setDrop(await tradeTier(tier));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Trade failed");
    } finally {
      setBusy(false);
    }
  }

  const slots: WearSlot[] = ["head", "face", "neck"];

  return (
    <div className="closet">
      <p>
        Each click anywhere in the app is one point. {loot.chestCost} points opens a chest. Trade three items of one
        tier for a random item in the next tier. Odds:{" "}
        {(["common", "uncommon", "rare", "legendary", "limited"] as Tier[])
          .map((tier) => `${TIER_LABEL[tier]} ${loot.weights[tier] ?? 0}%`)
          .join(", ")}
        .
      </p>
      {slots.map((slot) => (
        <div key={slot} className="closet-block">
          <h3>{SLOT_LABEL[slot]}</h3>
          <div className="closet-grid">
            {loot.catalog
              .filter((item) => item.slot === slot)
              .map((item) => {
                const count = loot.items[item.id] ?? 0;
                const tier = isTier(item.tier) ? item.tier : "common";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="closet-card"
                    disabled={count < 1}
                    data-on={worn?.[slot] === item.id ? "true" : undefined}
                    onClick={() => void wear(item)}
                  >
                    <Art id={item.id} />
                    <b>{item.name}</b>
                    <small style={{ color: TIER_COLOR[tier] }}>
                      {TIER_LABEL[tier]}
                      {count > 0 ? ` ×${count}` : " · locked"}
                    </small>
                  </button>
                );
              })}
          </div>
        </div>
      ))}
      <div className="closet-block">
        <h3>Trade three for the next tier</h3>
        <div className="closet-trade">
          {TRADE.map((tier) => {
            const owned = loot.catalog
              .filter((item) => item.tier === tier)
              .reduce((sum, item) => sum + (loot.items[item.id] ?? 0), 0);
            const next = tier === "common" ? "uncommon" : tier === "uncommon" ? "rare" : tier === "rare" ? "legendary" : "limited";
            return (
              <button key={tier} type="button" className="btn" disabled={busy || owned < 3} onClick={() => void trade(tier)}>
                3 {TIER_LABEL[tier]} → {TIER_LABEL[next]} ({owned})
              </button>
            );
          })}
        </div>
      </div>
      {error ? <p className="loot-dock-error" style={{ position: "static", marginTop: "0.6rem" }}>{error}</p> : null}
      {drop ? (
        <LootChest
          drops={[drop]}
          onClose={() => setDrop(null)}
          onEquip={(item) => {
            void equipWear(theme, item.slot, item.id).finally(() => setDrop(null));
          }}
        />
      ) : null}
    </div>
  );
});

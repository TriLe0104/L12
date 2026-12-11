"use client";

import { useEffect, useMemo, useState } from "react";

import { CosmeticMark } from "@/components/CosmeticMark";
import { TIER_COLOR, TIER_LABEL, isPngHat, isTier } from "@/lib/cosmetics";
import type { Drop } from "@/lib/loot-client";
import { hatSrc } from "@/lib/santa-hat";

import "./loot.css";

type Phase = "shake" | "open" | "reveal";

function RewardCard({
  drop,
  delay,
  onEquip,
}: {
  drop: Drop;
  delay: number;
  onEquip: (drop: Drop) => void;
}) {
  const tier = isTier(drop.tier) ? drop.tier : "common";
  const src = isPngHat(drop.id) ? hatSrc(drop.id) : null;
  return (
    <article
      className="loot-reward"
      data-tier={tier}
      style={{ ["--tier" as string]: TIER_COLOR[tier], animationDelay: `${delay}s` }}
    >
      <p className="loot-kicker">{drop.is_new ? "New" : "Duplicate"}</p>
      <div className="loot-card-art">{src ? <img src={src} alt="" /> : <CosmeticMark id={drop.id} />}</div>
      <h3>{drop.name}</h3>
      <p className="loot-tier">{TIER_LABEL[tier]}</p>
      <button type="button" className="btn loot-wear" onClick={() => onEquip(drop)}>
        Wear it
      </button>
    </article>
  );
}

function HelixMarks() {
  return (
    <>
      <path className="loot-ribbon" d="M96 452 C 8 392, 198 348, 78 286 C 4 230, 196 176, 124 112 C 52 58, 156 28, 100 4" />
      <path className="loot-ribbon" d="M112 452 C 204 400, 6 352, 132 292 C 208 228, 2 168, 74 108 C 146 52, 48 24, 100 4" />
      <path className="loot-ribbon-run" d="M96 452 C 8 392, 198 348, 78 286 C 4 230, 196 176, 124 112 C 52 58, 156 28, 100 4" />
      <path className="loot-ribbon-run" d="M112 452 C 204 400, 6 352, 132 292 C 208 228, 2 168, 74 108 C 146 52, 48 24, 100 4" />
      <path className="loot-ribbon-run" d="M70 452 C 36 320, 58 160, 42 0" />
      <path className="loot-ribbon-run" d="M130 452 C 164 320, 142 160, 158 0" />
    </>
  );
}

function PixelChest({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 160 96" shapeRendering="crispEdges">
      <rect x="18" y="78" width="112" height="8" fill="#6a4218" />
      <rect x="14" y="50" width="116" height="32" fill="#d3923a" />
      <rect x="14" y="50" width="116" height="6" fill="#f6d78a" />
      <rect x="14" y="74" width="116" height="8" fill="#a56a22" />
      <rect x="26" y="50" width="10" height="32" fill="#fff1c4" />
      <rect x="108" y="50" width="10" height="32" fill="#fff1c4" />
      <rect x="36" y="58" width="76" height="16" fill="#8e142c" />
      <rect x="40" y="60" width="68" height="4" fill="#e23b4e" />
      <rect x="66" y="64" width="16" height="8" fill="#f0c56a" />
      <rect x="70" y="66" width="8" height="4" fill="#5c3a16" />
      {open ? (
        <>
          <rect x="14" y="16" width="116" height="38" fill="#14060a" />
          <rect x="22" y="22" width="100" height="26" fill="#9a1830" />
          <rect x="36" y="26" width="18" height="16" fill="#f6c453" />
          <rect x="62" y="28" width="16" height="14" fill="#f7f8fb" />
          <rect x="86" y="26" width="14" height="12" fill="#ffe7a3" />
          <rect x="10" y="10" width="124" height="8" fill="#fff1c4" />
          <rect x="10" y="10" width="124" height="3" fill="#fff" />
          <rect x="10" y="48" width="124" height="6" fill="#e6b34d" />
        </>
      ) : (
        <>
          <rect x="10" y="28" width="124" height="26" fill="#e6b34d" />
          <rect x="10" y="28" width="124" height="5" fill="#fff6dc" />
          <rect x="28" y="36" width="88" height="14" fill="#8e142c" />
          <rect x="34" y="38" width="76" height="4" fill="#e23b4e" />
          <rect x="64" y="42" width="18" height="6" fill="#f0c56a" />
          <rect x="36" y="14" width="18" height="16" fill="#f2c56a" />
          <rect x="62" y="6" width="30" height="24" fill="#ffe7a3" />
          <rect x="70" y="12" width="12" height="8" fill="#fff" />
        </>
      )}
      <rect x="128" y="34" width="26" height="50" fill="#2c313c" />
      <rect x="132" y="24" width="18" height="16" fill="#3d4454" />
      <rect x="132" y="40" width="4" height="18" fill="#c5cad6" />
      <rect x="138" y="50" width="8" height="12" fill="#1b1e27" />
    </svg>
  );
}

export function LootChest({
  drops,
  onClose,
  onEquip,
}: {
  drops: Drop[];
  onClose: () => void;
  onEquip: (drop: Drop) => void;
}) {
  const [phase, setPhase] = useState<Phase>("shake");
  const many = drops.length > 1;
  const bits = useMemo(
    () =>
      Array.from({ length: 128 }, (_, i) => {
        const side = i % 2 === 0 ? -1 : 1;
        const band = i % 11;
        const kind = i % 5 === 0 ? "coin" : i % 5 === 1 ? "silver" : i % 17 === 0 ? "book" : "star";
        return {
          id: i,
          x: side * (18 + band * 46 + (i % 5) * 12),
          y: -(80 + (i % 16) * 34 + (i % 3) * 24),
          delay: 0.2 + (i % 20) * 0.02,
          spin: (i % 2 === 0 ? 1 : -1) * (90 + (i % 7) * 48),
          size: kind === "star" ? 8 + (i % 5) * 5 : kind === "book" ? 18 : 13 + (i % 4) * 5,
          kind,
          tone: i % 3 === 0 ? "pink" : "white",
        };
      }),
    [],
  );
  const streaks = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        id: i,
        x: (i % 2 === 0 ? -1 : 1) * (8 + (i % 14) * 18),
        delay: (i % 10) * 0.035,
        tall: 16 + (i % 5) * 7,
      })),
    [],
  );
  const fireworks = useMemo(() => {
    const centers = [
      { id: 0, x: 0, y: -120, delay: 0 },
      { id: 1, x: -210, y: -250, delay: 0.16 },
      { id: 2, x: 230, y: -210, delay: 0.28 },
      { id: 3, x: -40, y: -420, delay: 0.08 },
      { id: 4, x: 120, y: -80, delay: 0.4 },
      { id: 5, x: -280, y: -90, delay: 0.5 },
      { id: 6, x: 300, y: -360, delay: 0.22 },
      { id: 7, x: -140, y: -520, delay: 0.34 },
      { id: 8, x: 60, y: -300, delay: 0.12 },
    ];
    return centers.map((center) => ({
      ...center,
      sparks: Array.from({ length: 12 }, (_, i) => {
        const angle = (i / 12) * Math.PI * 2 + center.id * 0.4;
        const dist = 46 + (i % 5) * 26;
        return {
          id: i,
          x: Math.round(Math.cos(angle) * dist),
          y: Math.round(Math.sin(angle) * dist),
          size: i % 4 === 0 ? 22 : 9,
          tone: i % 4 === 0 ? "bloom" : i % 2 === 0 ? "pink" : "white",
        };
      }),
    }));
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setPhase("reveal");
      return;
    }
    setPhase("shake");
    const openTimer = window.setTimeout(() => setPhase("open"), 560);
    const revealTimer = window.setTimeout(() => setPhase("reveal"), 1320);
    return () => {
      window.clearTimeout(openTimer);
      window.clearTimeout(revealTimer);
    };
  }, [drops]);

  const open = phase !== "shake";

  return (
    <div
      className="loot-stage"
      data-phase={phase}
      data-many={many ? "true" : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="Loot chest"
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest(".loot-reward")) return;
        onClose();
      }}
    >
      <button type="button" className="loot-skip" onClick={onClose}>
        Close
      </button>
      <div className="loot-flash" aria-hidden="true" />
      <div className="loot-shock" aria-hidden="true" />
      <div className="loot-burst" aria-hidden="true" />
      <div className="loot-beams" aria-hidden="true">
        <i data-side="l" />
        <i data-side="c" />
        <i data-side="r" />
      </div>
      <div className="loot-spiral" aria-hidden="true">
        <div className="loot-helix-spin">
          <svg className="loot-helix" viewBox="0 0 200 460">
            <HelixMarks />
          </svg>
          <svg className="loot-helix loot-helix-back" viewBox="0 0 200 460">
            <HelixMarks />
          </svg>
        </div>
      </div>
      <div className="loot-streaks" aria-hidden="true">
        {streaks.map((streak) => (
          <i
            key={streak.id}
            style={{
              ["--x" as string]: `${streak.x}px`,
              ["--tall" as string]: `${streak.tall}%`,
              animationDelay: `${streak.delay}s`,
            }}
          />
        ))}
      </div>
      <div className="loot-fw" aria-hidden="true">
        {fireworks.map((burst) => (
          <span key={burst.id} style={{ ["--bx" as string]: `${burst.x}px`, ["--by" as string]: `${burst.y}px` }}>
            {burst.sparks.map((spark) => (
              <i
                key={spark.id}
                data-tone={spark.tone}
                style={{
                  ["--x" as string]: `${spark.x}px`,
                  ["--y" as string]: `${spark.y}px`,
                  ["--size" as string]: `${spark.size}px`,
                  animationDelay: `${burst.delay}s`,
                }}
              />
            ))}
          </span>
        ))}
      </div>
      <div className="loot-fountain" aria-hidden="true">
        {bits.map((bit) => (
          <i
            key={bit.id}
            data-kind={bit.kind}
            data-tone={bit.tone}
            style={{
              ["--x" as string]: `${bit.x}px`,
              ["--y" as string]: `${bit.y}px`,
              ["--size" as string]: `${bit.size}px`,
              ["--spin" as string]: `${bit.spin}deg`,
              animationDelay: `${bit.delay}s`,
            }}
          />
        ))}
      </div>
      <div className={many ? "loot-fan" : "loot-solo"}>
        {drops.map((drop, index) => (
          <RewardCard key={`${drop.id}-${index}`} drop={drop} delay={index * 0.045} onEquip={onEquip} />
        ))}
      </div>
      <div className="loot-chest" aria-hidden="true">
        <PixelChest open={open} />
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { LootChest } from "@/components/LootChest";
import { useUiTheme } from "@/lib/ui-theme";
import {
  ensureLoot,
  equipWear,
  flushLoot,
  noteLootClick,
  openChest,
  useLoot,
  type Drop,
} from "@/lib/loot-client";

import "./loot.css";

function ChestLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 10h14v9H3z" fill="currentColor" />
      <path d="M2.5 10 10 5.2 17.5 10" fill="currentColor" />
      <rect x="16" y="8" width="5" height="10" fill="#2c313c" />
      <rect x="10" y="13" width="3" height="3.2" fill="#1a1a1a" />
    </svg>
  );
}

export function LootDock() {
  const loot = useLoot();
  const { theme } = useUiTheme();
  const [drops, setDrops] = useState<Drop[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [anchor, setAnchor] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const oneReady = loot.points >= loot.chestCost && !busy;
  const tenCost = loot.chestCost * 10;
  const tenReady = loot.points >= tenCost && !busy;

  useEffect(() => {
    void ensureLoot();
    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted) return;
      noteLootClick();
    };
    window.addEventListener("click", onClick, true);
    const onHide = () => {
      if (document.visibilityState === "hidden") void flushLoot();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onHide);
      void flushLoot();
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setMenu(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenu(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  function toggleMenu() {
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      setAnchor({
        top: Math.max(8, Math.min(rect.bottom - 132, window.innerHeight - 148)),
        left: Math.min(rect.right + 8, window.innerWidth - 196),
      });
    }
    setMenu((open) => !open);
  }

  async function open(count: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMenu(false);
    try {
      setDrops(await openChest(count));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The chest did not open");
      setMenu(true);
    } finally {
      setBusy(false);
    }
  }

  async function wear(drop: Drop) {
    try {
      await equipWear(theme, drop.slot, drop.id);
      setDrops(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not wear that");
      setMenu(true);
    }
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="loot-account"
        data-ready={oneReady ? "true" : undefined}
        aria-expanded={menu}
        aria-haspopup="menu"
        title={`${loot.points.toLocaleString()} points`}
        aria-label={`${loot.points.toLocaleString()} points. Open the chest menu.`}
        onClick={toggleMenu}
      >
        <b className="loot-points">{loot.points.toLocaleString()}</b>
        <span className="loot-ico">
          <ChestLogo />
        </span>
      </button>
      {menu
        ? createPortal(
            <div
              ref={menuRef}
              className="loot-menu"
              role="menu"
              style={{ top: anchor.top, left: anchor.left }}
            >
              <p>{loot.points.toLocaleString()} points</p>
              {error ? <p className="loot-menu-error">{error}</p> : null}
              <button type="button" role="menuitem" disabled={!oneReady} onClick={() => void open(1)}>
                Open 1 · {loot.chestCost}
              </button>
              <button type="button" role="menuitem" disabled={!tenReady} onClick={() => void open(10)}>
                Open 10 · {tenCost.toLocaleString()}
              </button>
            </div>,
            document.body,
          )
        : null}
      {drops
        ? createPortal(
            <LootChest drops={drops} onClose={() => setDrops(null)} onEquip={(drop) => void wear(drop)} />,
            document.body,
          )
        : null}
    </>
  );
}

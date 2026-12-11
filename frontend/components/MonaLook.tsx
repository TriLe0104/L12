"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { CosmeticMark } from "@/components/CosmeticMark";
import { isPngHat, type WearSlot } from "@/lib/cosmetics";
import { useLootWardrobe } from "@/lib/loot-client";
import { hatBoxStyle, hatSrc, setHatId, useMonaHat, type HatId } from "@/lib/santa-hat";
import { useUiTheme } from "@/lib/ui-theme";
import { clampPlace, defaultPlace, setWearPlace, useWearTheme, type WearPlace } from "@/lib/wear-place";

type Props = {
  /** Settings preview lets every worn piece move, scale, and turn. */
  editing?: boolean;
};

type Drag = {
  mode: "move" | "size" | "turn";
  place: WearPlace;
  px: number;
  py: number;
  cw: number;
  ch: number;
  cx: number;
  cy: number;
  angle: number;
};

function pieceFit(id: string, slot: WearSlot, saved: WearPlace | undefined, png: WearPlace | null): WearPlace {
  if (saved) return saved;
  if (png) return png;
  return defaultPlace(id, slot);
}

function PlacedPiece({
  id,
  slot,
  fit,
  z,
  editing,
}: {
  id: string;
  slot: WearSlot;
  fit: WearPlace;
  z: number;
  editing: boolean;
}) {
  const { theme } = useUiTheme();
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const dragRef = useRef<Drag | null>(null);
  const pendingRef = useRef<WearPlace | null>(null);
  const src = isPngHat(id) ? hatSrc(id) : null;
  const shown = pendingRef.current ?? fit;

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!editing || event.button !== 0) return;
    const face = event.currentTarget.offsetParent as HTMLElement | null;
    if (!face) return;
    const rect = face.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const target = event.target as HTMLElement;
    const mode = target.dataset.mode === "turn" ? "turn" : target.dataset.mode === "size" ? "size" : "move";
    const box = event.currentTarget.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    dragRef.current = {
      mode,
      place: fitRef.current,
      px: event.clientX,
      py: event.clientY,
      cw: rect.width,
      ch: rect.height,
      cx,
      cy,
      angle: Math.atan2(event.clientY - cy, event.clientX - cx),
    };
  }

  function preview(node: HTMLDivElement, next: WearPlace) {
    pendingRef.current = next;
    const box = hatBoxStyle(next);
    node.style.left = String(box.left);
    node.style.top = String(box.top);
    node.style.width = String(box.width);
    node.style.transform = box.transform ?? "";
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const start = drag.place;
    if (drag.mode === "turn") {
      const angle = Math.atan2(event.clientY - drag.cy, event.clientX - drag.cx);
      const delta = ((angle - drag.angle) * 180) / Math.PI;
      preview(event.currentTarget, clampPlace({ ...start, r: start.r + delta }));
      return;
    }
    const dx = (event.clientX - drag.px) / drag.cw;
    const dy = (event.clientY - drag.py) / drag.ch;
    const next =
      drag.mode === "size"
        ? { ...start, w: start.w + dx }
        : { ...start, x: start.x + dx, y: start.y + dy };
    preview(event.currentTarget, clampPlace(next));
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const next = pendingRef.current;
    dragRef.current = null;
    pendingRef.current = null;
    if (next) setWearPlace(theme, id, slot, next);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!editing) return;
    const cur = fitRef.current;
    const step = event.shiftKey ? 0.05 : 0.01;
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      setWearPlace(theme, id, slot, { ...cur, w: cur.w + (event.key === "ArrowRight" ? step : -step) });
      return;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      setWearPlace(theme, id, slot, { ...cur, r: cur.r + (event.key === "ArrowUp" ? -8 : 8) });
      return;
    }
    if (event.key === "ArrowLeft") setWearPlace(theme, id, slot, { ...cur, x: cur.x - step });
    else if (event.key === "ArrowRight") setWearPlace(theme, id, slot, { ...cur, x: cur.x + step });
    else if (event.key === "ArrowUp") setWearPlace(theme, id, slot, { ...cur, y: cur.y - step });
    else if (event.key === "ArrowDown") setWearPlace(theme, id, slot, { ...cur, y: cur.y + step });
    else return;
    event.preventDefault();
  }

  return (
    <div
      className={editing ? "hat-piece" : "p5-santa-hat"}
      style={{ ...hatBoxStyle(shown), zIndex: z }}
      onPointerDown={editing ? onPointerDown : undefined}
      onPointerMove={editing ? onPointerMove : undefined}
      onPointerUp={editing ? endDrag : undefined}
      onPointerCancel={editing ? endDrag : undefined}
      onKeyDown={editing ? onKeyDown : undefined}
      tabIndex={editing ? 0 : undefined}
      role={editing ? "group" : undefined}
      aria-label={editing ? "Drag to move. Corner resizes. Top knob turns. Alt and arrows resize or turn." : undefined}
    >
      {src ? <img src={src} alt="" draggable={false} decoding="async" /> : <CosmeticMark id={id} />}
      {editing ? (
        <>
          <span className="hat-rotate" data-mode="turn" aria-hidden="true" />
          <span className="hat-handle" data-mode="size" aria-hidden="true" />
        </>
      ) : null}
    </div>
  );
}

export function MonaLook({ editing = false }: Props) {
  const { theme } = useUiTheme();
  const loot = useLootWardrobe();
  const local = useMonaHat(theme);
  const saved = useWearTheme(theme);
  const worn = loot.equipped[theme] ?? { head: null, face: null, neck: null };
  const headId = loot.ready ? worn.head : local.id === "none" ? null : local.id;

  useEffect(() => {
    if (!loot.ready) return;
    const next: HatId = worn.head && isPngHat(worn.head) ? (worn.head as HatId) : "none";
    setHatId(theme, next);
  }, [loot.ready, theme, worn.head]);

  const pngFallback: WearPlace | null =
    headId && isPngHat(headId) && local.id === headId ? { x: local.x, y: local.y, w: local.w, r: 0 } : null;

  const slots: { slot: WearSlot; id: string | null; z: number }[] = [
    { slot: "neck", id: loot.ready ? worn.neck : null, z: 1 },
    { slot: "head", id: headId, z: 2 },
    { slot: "face", id: loot.ready ? worn.face : null, z: 3 },
  ];

  return (
    <>
      {slots.map((piece) => {
        if (!piece.id) return null;
        const fit = pieceFit(piece.id, piece.slot, saved[piece.id], piece.slot === "head" ? pngFallback : null);
        return (
          <PlacedPiece
            key={piece.slot}
            id={piece.id}
            slot={piece.slot}
            fit={fit}
            z={piece.z}
            editing={editing}
          />
        );
      })}
    </>
  );
}

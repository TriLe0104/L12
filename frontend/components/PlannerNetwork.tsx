"use client";

import { useMemo, useState } from "react";

import { fabricLinks } from "@/lib/fabricPlan";
import {
  catalogItem,
  cellName,
  itemRole,
  planCatalog,
  rowLabel,
  type CatalogItem,
  type Hall,
  type PlacedRack,
  type PlannerState,
} from "@/lib/planner";

type Box = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sub: string;
  role: "spine" | "leaf" | "rack";
  used?: number;
  ports?: number;
};

function center(box: Box) {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function isEndpoint(item: CatalogItem | undefined) {
  return item?.kind === "compute" || item?.kind === "storage";
}

export default function PlannerNetwork({
  halls,
  racks,
  items,
  activeId,
}: {
  halls: Hall[];
  racks: PlacedRack[];
  items: CatalogItem[];
  activeId: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const layout = useMemo(() => {
    const catalog = planCatalog({ catalog: items });
    const find = (id: string) => catalogItem(id, catalog);
    const gap = 8;
    const cellW = 62;
    const rackH = 36;
    const gutter = 78;
    let width = 1100;
    for (const hall of halls) {
      width = Math.max(width, gutter + 24 + hall.cols * cellW + Math.max(0, hall.cols - 1) * gap);
    }
    const boxes: Box[] = [];
    const rowMarks: { label: string; y: number }[] = [];
    const hallMarks: { id: string; name: string; y: number; active: boolean }[] = [];
    const links: { fromId: string; toId: string; kind: "downlink" | "uplink" }[] = [];
    let y = 36;
    const plan = { halls, racks, seq: 0, activeId, catalog: items } as PlannerState;
    for (const hall of halls) {
      const assigned = fabricLinks(plan, hall.id);
      links.push(...assigned.wires);
      const loadById = new Map(assigned.load.map((row) => [row.id, row]));
      const inHall = racks.filter((rack) => rack.hallId === hall.id);
      const spines = inHall.filter((rack) => itemRole(find(rack.itemId)) === "spine");
      const leaves = inHall.filter((rack) => itemRole(find(rack.itemId)) === "leaf");
      const ends = inHall.filter((rack) => isEndpoint(find(rack.itemId)));
      hallMarks.push({ id: hall.id, name: hall.name, y, active: hall.id === activeId });
      y += 18;
      const placeBand = (rows: PlacedRack[], role: "spine" | "leaf", bandW: number, bandH: number, title: string) => {
        if (!rows.length) return;
        const ordered = rows.slice().sort((a, b) => a.row - b.row || a.col - b.col || a.id.localeCompare(b.id));
        const span = ordered.length * bandW + (ordered.length - 1) * 18;
        let x = Math.max(gutter, (width - span) / 2);
        ordered.forEach((rack) => {
          const load = loadById.get(rack.id);
          boxes.push({
            id: rack.id,
            x,
            y,
            w: bandW,
            h: bandH,
            label: cellName(rack.col, rack.row),
            sub: load ? `${title} ${load.used}/${load.ports}` : title,
            role,
            used: load?.used,
            ports: load?.ports,
          });
          x += bandW + 18;
        });
        y += bandH + 28;
      };
      placeBand(spines, "spine", 108, 42, "Spine");
      placeBand(leaves, "leaf", 108, 40, "Leaf");
      let drewRow = false;
      for (let row = 0; row < hall.rows; row += 1) {
        const line = ends.filter((rack) => rack.row === row).sort((a, b) => a.col - b.col);
        if (!line.length) continue;
        drewRow = true;
        rowMarks.push({ label: `ROW ${rowLabel(row)}`, y });
        for (const rack of line) {
          const item = find(rack.itemId);
          boxes.push({
            id: rack.id,
            x: gutter + rack.col * (cellW + gap),
            y,
            w: cellW,
            h: rackH,
            label: cellName(rack.col, rack.row),
            sub: item?.name ?? "rack",
            role: "rack",
          });
        }
        y += rackH + 22;
      }
      if (!drewRow) y += 8;
      y += 26;
    }
    const byId = new Map(boxes.map((box) => [box.id, box]));
    const drawn = links.filter((link) => byId.has(link.fromId) && byId.has(link.toId));
    return { boxes, byId, links: drawn, rowMarks, hallMarks, width, height: Math.max(y + 24, 320) };
  }, [activeId, halls, items, racks]);

  const empty = layout.boxes.length === 0;

  return (
    <div className="network-map">
      <div className="network-map-canvas">
        {empty ? (
          <p className="planner-network-empty">Place compute or storage racks in the hall. Each row shows up here, connected to its leaf and spine.</p>
        ) : (
          <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Planner spine, leaf, and rack rows">
            {layout.boxes.some((box) => box.role === "spine") ? (
              <text className="nmap-label" x={layout.width / 2} y={20}>
                SPINE
              </text>
            ) : null}
            {layout.hallMarks.map((hall) => (
              <text key={hall.id} className="nmap-hall" data-active={hall.active ? "true" : "false"} x={78} y={hall.y + 12}>
                {hall.name}
              </text>
            ))}
            {layout.rowMarks.map((mark) => (
              <text key={`${mark.label}-${mark.y}`} className="nmap-label nmap-side" x={12} y={mark.y + 22}>
                {mark.label}
              </text>
            ))}
            {layout.links.map((link, index) => {
              const a = layout.byId.get(link.fromId)!;
              const b = layout.byId.get(link.toId)!;
              const upper = a.y <= b.y ? a : b;
              const lower = upper === a ? b : a;
              const uc = center(upper);
              const lc = center(lower);
              const sel = selectedId === link.fromId || selectedId === link.toId;
              const d = `M ${uc.x} ${upper.y + upper.h} C ${uc.x} ${upper.y + upper.h + 30}, ${lc.x} ${lower.y - 30}, ${lc.x} ${lower.y}`;
              return (
                <path
                  key={`${link.fromId}-${link.toId}-${index}`}
                  className="nmap-link"
                  d={d}
                  data-role={link.kind === "uplink" ? "uplink" : "downlink"}
                  data-sel={sel ? "true" : "false"}
                />
              );
            })}
            {layout.boxes.map((box) => (
              <g
                key={box.id}
                className="nmap-node"
                data-role={box.role}
                data-used={box.used ?? undefined}
                data-ports={box.ports ?? undefined}
                data-selected={box.id === selectedId ? "true" : "false"}
                transform={`translate(${box.x} ${box.y})`}
                onClick={() => setSelectedId((current) => (current === box.id ? null : box.id))}
              >
                <rect width={box.w} height={box.h} rx={2} />
                <text x={box.w / 2} y={box.role === "rack" ? box.h / 2 - 1 : box.h / 2 - 2}>
                  {box.label}
                </text>
                <text className="sub" x={box.w / 2} y={box.h / 2 + 11}>
                  {box.sub}
                </text>
              </g>
            ))}
          </svg>
        )}
      </div>
      <div className="network-legend">
        <span>
          <b data-k="spine" /> Spine
        </span>
        <span>
          <b /> Leaf
        </span>
        <span>
          <b data-k="node" /> Rack row
        </span>
        <span>
          <b data-k="up" /> Link
        </span>
        <span>Each rack uses 2 ports on its leaf. Each uplink uses 1 port on the leaf and 1 on the spine. The count on a switch is how many of its ports are used.</span>
      </div>
    </div>
  );
}

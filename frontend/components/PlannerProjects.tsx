"use client";

import type { CSSProperties } from "react";

import { catalogItem, formatPlannerMw, itemRole, planCatalog, totals, type PlannerLibrary, type PlannerState } from "@/lib/planner";

type Props = {
  library: PlannerLibrary;
  max: number;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onNew: () => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
};

function edited(ms: number) {
  if (!ms) return "Not edited yet";
  const seconds = Math.max(0, Date.now() - ms) / 1000;
  if (seconds < 45) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

function Mini({ plan }: { plan: PlannerState }) {
  const hall = plan.halls.find((row) => row.id === plan.activeId) ?? plan.halls[0];
  const items = planCatalog(plan);
  const cells = new Map<string, string>();
  for (const rack of plan.racks) {
    if (rack.hallId !== hall.id) continue;
    const item = catalogItem(rack.itemId, items);
    if (!item || itemRole(item) !== "floor") continue;
    cells.set(`${rack.col}:${rack.row}`, item.kind);
  }
  const style = { "--cols": String(hall.cols), "--rows": String(hall.rows) } as CSSProperties;
  return (
    <div className="planner-mini" style={style} aria-hidden="true">
      {Array.from({ length: hall.cols * hall.rows }, (_, index) => (
        <i key={index} data-kind={cells.get(`${index % hall.cols}:${Math.floor(index / hall.cols)}`)} />
      ))}
    </div>
  );
}

export default function PlannerProjects({ library, max, onOpen, onRename, onNew, onDuplicate, onDelete, onClose }: Props) {
  return (
    <div className="planner-library" role="dialog" aria-modal="true" aria-label="Saved projects">
      <div className="planner-library-head">
        <div>
          <h2>Projects</h2>
          <p>Layouts stay in this browser. Open one to keep building.</p>
        </div>
        <button type="button" className="planner-add" onClick={onNew} disabled={library.projects.length >= max}>
          New project
        </button>
        <button type="button" className="planner-remove" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="planner-library-grid">
        {library.projects.map((project) => {
          const stat = totals(project.plan.racks, planCatalog(project.plan));
          const current = project.id === library.activeId;
          return (
            <article key={project.id} className="planner-card" data-active={current ? "true" : undefined}>
              <Mini plan={project.plan} />
              <input
                aria-label={`Rename ${project.name}`}
                value={project.name}
                maxLength={48}
                onChange={(event) => onRename(project.id, event.target.value)}
                onBlur={() => {
                  if (!project.name.trim()) onRename(project.id, "Untitled layout");
                }}
              />
              <p>
                {stat.count} rack{stat.count === 1 ? "" : "s"} · {formatPlannerMw(stat.kw)} · {project.plan.halls.length} hall
                {project.plan.halls.length === 1 ? "" : "s"}
                <br />
                {edited(project.updatedAt)}
              </p>
              <div className="planner-card-actions">
                <button type="button" onClick={() => onOpen(project.id)} disabled={current} aria-label={current ? `Current project ${project.name}` : `Load ${project.name}`}>
                  {current ? "Current" : "Load"}
                </button>
                <button type="button" onClick={() => onDuplicate(project.id)} disabled={library.projects.length >= max} aria-label={`Duplicate ${project.name}`}>
                  Duplicate
                </button>
                <button type="button" onClick={() => onDelete(project.id)} aria-label={`Delete ${project.name}`}>
                  Delete
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

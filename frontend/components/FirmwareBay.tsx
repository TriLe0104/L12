"use client";

import { useEffect, useMemo, useState } from "react";

import type { FloorNode, FwJob, FwOverview, FwRackDetail } from "@/lib/firmware";
import { PHASE_LABEL, PHASE_ORDER, phaseForNode } from "@/lib/firmware";

type Props = {
  overview: FwOverview | null;
  detail: FwRackDetail | null;
  node: FloorNode | null;
  error: string | null;
  canEdit: boolean;
  busy: boolean;
  onCloseNode: () => void;
  onStart: (phases: string[]) => void;
  onCancel: (jobId: string) => void;
  onPicked: (phases: string[]) => void;
};

function when(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function FirmwareBay({ overview, detail, node, error, canEdit, busy, onCloseNode, onStart, onCancel, onPicked }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [openJob, setOpenJob] = useState<string | null>(null);
  const jobs = overview?.jobs || [];
  const version = overview?.catalog?.active_version;

  const phases = useMemo(() => {
    const rows = detail?.phases || [];
    return [...rows].sort((a, b) => PHASE_ORDER.indexOf(a.name as (typeof PHASE_ORDER)[number]) - PHASE_ORDER.indexOf(b.name as (typeof PHASE_ORDER)[number]));
  }, [detail]);

  const nodePhases = node ? phases.filter((phase) => phaseForNode(phase, node) === "ready" || phase.component_group === (node.kind === "switch" ? "switches" : "nodes")) : [];

  function toggle(name: string) {
    setPicked((cur) => {
      const has = cur.includes(name);
      const next = has ? cur.filter((item) => item !== name) : [...cur, name];
      const groups = new Set(next.map((item) => (item === "switch" ? "switches" : "nodes")));
      const kept = groups.size > 1 ? [name] : next;
      onPicked(kept);
      return kept;
    });
  }

  useEffect(() => {
    setPicked([]);
    onPicked([]);
  }, [node?.id, onPicked]);

  const selectedJob = jobs.find((job) => job.job_id === openJob) || null;

  return (
    <aside className="fw-bay" data-mona="firmware" aria-label="Firmware">
      <header className="fw-bay-head">
        <div>
          <div className="fw-bay-kicker">Argus firmware{version ? ` · ${version}` : ""}</div>
          <strong>{node ? node.label : "Jobs"}</strong>
        </div>
        {node ? (
          <button type="button" className="icon-btn" onClick={onCloseNode} aria-label="Close node">
            ×
          </button>
        ) : null}
      </header>

      {error ? <p className="fw-bay-error">{error}</p> : null}

      {node ? (
        <div className="fw-bay-node">
          <span>{node.kind === "switch" ? "NVSwitch tray" : "Compute tray"}</span>
          <span>{node.bmcIp || "no BMC"}</span>
          <span>{node.osIp || "no OS"}</span>
          <div className="fw-bay-phases">
            {nodePhases.map((phase) => {
              const state = phaseForNode(phase, node);
              const ready = state === "ready";
              return (
                <label key={phase.name} data-ready={ready ? "true" : "false"} data-on={picked.includes(phase.name) ? "true" : "false"} title={ready ? "Ready" : state}>
                  <input
                    type="checkbox"
                    disabled={!ready || !canEdit}
                    checked={picked.includes(phase.name)}
                    onChange={() => toggle(phase.name)}
                  />
                  <b>{PHASE_LABEL[phase.name] || phase.name}</b>
                  <em>{ready ? `${phase.hosts.length} hosts` : state}</em>
                </label>
              );
            })}
          </div>
          <button
            type="button"
            className="btn fw-bay-go"
            disabled={!canEdit || busy || picked.length === 0}
            onClick={() => onStart(picked)}
          >
            {busy ? "Starting…" : `Flash ${picked.map((name) => PHASE_LABEL[name] || name).join(", ") || "…"}`}
          </button>
        </div>
      ) : (
        <p className="fw-bay-hint">Click a tray, then pick a firmware option. That part opens on the node and lights up.</p>
      )}

      <ul className="fw-jobs">
        {jobs.length === 0 ? <li className="fw-job-empty">No firmware jobs yet.</li> : null}
        {jobs.slice(0, 8).map((job) => (
          <li key={job.job_id} data-status={job.status}>
            <button type="button" className="fw-job" onClick={() => setOpenJob((cur) => (cur === job.job_id ? null : job.job_id))}>
              <b>{job.rack_name}</b>
              <span>{job.status}</span>
              <em>{when(job.created_at)}</em>
            </button>
            <div className="fw-job-phases">
              {job.phases.map((phase) => (
                <i key={phase.name} data-status={phase.status} title={`${phase.name} ${phase.status}`}>
                  {PHASE_LABEL[phase.name] || phase.name}
                </i>
              ))}
            </div>
            {selectedJob?.job_id === job.job_id ? <JobLog job={job} canEdit={canEdit} busy={busy} onCancel={onCancel} /> : null}
          </li>
        ))}
      </ul>
    </aside>
  );
}

function JobLog({
  job,
  canEdit,
  busy,
  onCancel,
}: {
  job: FwJob;
  canEdit: boolean;
  busy: boolean;
  onCancel: (jobId: string) => void;
}) {
  const live = job.status === "running" || job.status === "queued" || job.status === "cancelling";
  const tasks = job.tasks || [];
  return (
    <div className="fw-job-log">
      {job.error ? <p className="fw-bay-error">{job.error}</p> : null}
      <ol>
        {tasks.slice(-12).map((task, i) => (
          <li key={`${task.at || i}-${task.task}`} data-status={task.status}>
            <b>{task.phase || "task"}</b> {task.task}
            {task.host ? <em> {task.host}</em> : null}
          </li>
        ))}
      </ol>
      {live && canEdit ? (
        <button type="button" className="btn" disabled={busy} onClick={() => onCancel(job.job_id)}>
          Cancel job
        </button>
      ) : null}
    </div>
  );
}

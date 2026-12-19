"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";

import { StageBgSelect } from "@/components/StageBgSelect";
import { api } from "@/lib/api";
import type { Campus } from "@/lib/cluster";
import type { FloorNode, FwCatalog, FwJob, FwOverview, FwRackDetail, FwSlot } from "@/lib/firmware";
import { PHASE_LABEL, matchArgusRack, nodesFromComponents, phaseForNode } from "@/lib/firmware";

import type { FwRack } from "./FirmwareStage";

const FirmwareStage = dynamic(() => import("./FirmwareStage").then((m) => m.FirmwareStage), { ssr: false });

const PARTS = [
  { id: "bmc", phase: "bmc", label: "BMC", kinds: ["compute"] },
  { id: "bios", phase: "bios", label: "BIOS", kinds: ["compute"] },
  { id: "cpu", phase: "compute", label: "CPU", kinds: ["compute"] },
  { id: "gpu", phase: "compute", label: "GPU", kinds: ["compute"] },
  { id: "mem", phase: "compute", label: "DIMM", kinds: ["compute"] },
  { id: "nic", phase: "nic", label: "NIC", kinds: ["compute"] },
  { id: "nic_mode", phase: "nic_mode", label: "NIC mode", kinds: ["compute"] },
  { id: "switch", phase: "switch", label: "NVSwitch", kinds: ["switch"] },
] as const;

function when(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function FirmwareDesk({ canEdit }: { canEdit: boolean }) {
  const [campus, setCampus] = useState<Campus | null>(null);
  const [fw, setFw] = useState<FwOverview | null>(null);
  const [detail, setDetail] = useState<FwRackDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [nodeIds, setNodeIds] = useState<string[]>([]);
  const [parts, setParts] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openJob, setOpenJob] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const pull = () => {
      api.firmwareOverview().then((row) => {
        if (stop) return;
        setFw(row);
        if (row.error) setError(row.error);
      }).catch((err: Error) => {
        if (!stop) setError(err.message);
      });
    };
    api
      .campus()
      .then((row) => {
        if (!stop) setCampus(row);
      })
      .catch((err: Error) => {
        if (!stop) setError(err.message);
      });
    pull();
    const timer = window.setInterval(pull, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  const racks: FwRack[] = useMemo(() => {
    const rows = (campus?.halls || []).flatMap((hall) => hall.racks);
    const argus = fw?.racks || [];
    return rows.map((rack) => {
      const hit = matchArgusRack(rack, argus);
      return { id: rack.id, name: rack.name, serial: hit?.serial_number || rack.serial || "" };
    });
  }, [campus, fw?.racks]);

  const openId = picked.length === 1 ? picked[0] : null;
  const openRack = racks.find((rack) => rack.id === openId) || null;

  useEffect(() => {
    if (!openRack?.serial || !openRack.name) {
      setDetail(null);
      return;
    }
    let stop = false;
    api.firmwareRack(openRack.serial, openRack.name).then((row) => {
      if (!stop) setDetail(row);
    }).catch((err: Error) => {
      if (!stop) setError(err.message);
    });
    return () => {
      stop = true;
    };
  }, [openRack?.serial, openRack?.name]);

  const nodes = useMemo(() => (detail && openRack && detail.rack_name === openRack.name ? nodesFromComponents(detail.components) : []), [detail, openRack]);
  const selectedNodes = nodes.filter((node) => nodeIds.includes(node.id));
  const lit = hover || parts[parts.length - 1] || null;
  const jobs = fw?.jobs || [];

  function toggleRack(id: string) {
    setPicked((cur) => {
      const next = cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id];
      if (next.length !== 1) {
        setNodeIds([]);
        setParts([]);
      }
      return next;
    });
  }

  function toggleNode(id: string) {
    setNodeIds((cur) => (cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id]));
  }

  const visibleParts = PARTS.filter((row) => {
    if (!selectedNodes.length) return true;
    const kinds = new Set(selectedNodes.map((node) => node.kind));
    return row.kinds.some((kind) => kinds.has(kind));
  });
  const visibleIds: string[] = visibleParts.map((row) => row.id);
  const allOn = visibleIds.length > 0 && visibleIds.every((id) => parts.includes(id));

  function togglePart(id: string) {
    setParts((cur) => (cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id]));
  }

  function toggleAllParts() {
    setParts(allOn ? parts.filter((id) => !visibleIds.includes(id)) : [...new Set([...parts, ...visibleIds])]);
  }

  async function updatePart() {
    const chosen = PARTS.filter((row) => parts.includes(row.id));
    const phases = [...new Set(chosen.map((row) => row.phase))];
    if (!phases.length || !canEdit) return;
    const targets = openRack && selectedNodes.length
      ? [{ rack: openRack, nodes: selectedNodes }]
      : picked
          .map((id) => racks.find((rack) => rack.id === id))
          .filter((rack): rack is FwRack => !!rack && !!rack.serial)
          .map((rack) => ({ rack, nodes: [] as FloorNode[] }));
    if (!targets.length) {
      setError("Select a rack Argus knows, then a component.");
      return;
    }
    setBusy(true);
    try {
      for (const phase of phases) {
        for (const target of targets) {
          const compute = phase === "switch" ? [] : target.nodes.filter((node) => node.kind === "compute");
          const switches = phase === "switch" ? target.nodes.filter((node) => node.kind === "switch") : [];
          if (target.nodes.length && phase === "switch" && !switches.length) {
            setError("Pick an NVSwitch tray for that update.");
            return;
          }
          if (target.nodes.length && phase !== "switch" && !compute.length) {
            setError("Pick a compute node for that update.");
            return;
          }
          await api.firmwareStart({
            rack_serial_number: target.rack.serial,
            rack_name: target.rack.name,
            phases: [phase],
            bmc_ips: compute.map((node) => node.bmcIp).filter(Boolean),
            os_ips: compute.map((node) => node.osIp).filter(Boolean),
            switch_os_ips: switches.map((node) => node.osIp).filter(Boolean),
          });
        }
      }
      setFw(await api.firmwareOverview());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Firmware job failed");
    } finally {
      setBusy(false);
    }
  }

  const versions = fw?.catalog?.versions || [];
  const activeVersion = fw?.catalog?.active_version || versions.find((row) => row.active)?.version || "";
  const activeSlots = versions.find((row) => row.version === activeVersion)?.slots || [];

  function applyCatalog(catalog: FwCatalog) {
    setFw((cur) => (cur ? { ...cur, catalog, error: null } : cur));
  }

  async function chooseVersion(version: string) {
    if (!version || version === activeVersion || !canEdit) return;
    setBusy(true);
    try {
      applyCatalog(await api.firmwareSetActive(version));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not select that version");
    } finally {
      setBusy(false);
    }
  }

  async function chooseFile(slot: FwSlot, filename: string) {
    if (!filename || !activeVersion || filename === slot.in_use || !canEdit) return;
    setBusy(true);
    try {
      applyCatalog(await api.firmwareSetFile(activeVersion, slot.id, filename));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not select that file");
    } finally {
      setBusy(false);
    }
  }

  async function cancel(jobId: string) {
    setBusy(true);
    try {
      await api.firmwareCancel(jobId);
      setFw(await api.firmwareOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed");
    } finally {
      setBusy(false);
    }
  }

  const readyNote = (() => {
    if (!parts.length || !detail || !selectedNodes.length) return "";
    const spec = PARTS.find((row) => parts.includes(row.id));
    if (!spec) return "";
    const phase = detail.phases.find((row) => row.name === spec.phase);
    if (!phase) return "";
    const blocked = selectedNodes.map((node) => phaseForNode(phase, node)).filter((state) => state !== "ready");
    return blocked[0] || "";
  })();

  return (
    <div className="fw-desk" data-mona="firmware" data-open={openId ? "rack" : "hall"} data-bench={parts.length ? "true" : "false"}>
      <div className="fw-desk-stage">
        <FirmwareStage
          racks={racks}
          nodes={nodes}
          selectedRackIds={picked}
          selectedNodeIds={nodeIds}
          parts={parts}
          hotId={lit}
          onToggleRack={toggleRack}
          onToggleNode={toggleNode}
          onHoverPart={setHover}
          onPickPart={(id) => {
            setHover(null);
            togglePart(id);
          }}
        />
        <div className="stage-bg-float">
          <StageBgSelect />
        </div>
        <p className="fw-desk-hint">
          {picked.length > 1
            ? `${picked.length} racks selected. Pick a component, then update those racks.`
            : openRack
              ? `${openRack.name} · ${nodes.length} trays. Click nodes from the bottom up, then a component.`
              : "Click racks to select them. One rack opens its 18 nodes and NVSwitch trays."}
        </p>
        {selectedNodes.length > 0 ? (
          <div className="fw-desk-picks">
            {selectedNodes
              .slice()
              .sort((a, b) => a.index - b.index)
              .map((node) => (
                <button key={node.id} type="button" onClick={() => toggleNode(node.id)}>
                  {node.label}
                </button>
              ))}
          </div>
        ) : null}
      </div>
      <aside className="fw-desk-side">
        <div className="fw-version-card">
          <label className="fw-version">
            <span>Version</span>
            <select
              aria-label="Firmware version"
              value={activeVersion}
              disabled={!canEdit || busy || versions.length === 0}
              onChange={(event) => void chooseVersion(event.target.value)}
            >
              {versions.length === 0 ? <option value="">No versions</option> : null}
              {versions.map((row) => (
                <option key={row.version} value={row.version}>
                  {row.version}
                </option>
              ))}
            </select>
          </label>
          {activeSlots.length ? (
            <ul className="fw-slots">
              {activeSlots.map((slot) => {
                const current = slot.in_use || "";
                const choices = !current || slot.files.includes(current) ? slot.files : [current, ...slot.files];
                const missing = slot.in_use_exists === false;
                return (
                  <li key={slot.id}>
                    <span>{slot.label}</span>
                    {choices.length > 1 ? (
                      <select
                        aria-label={slot.label}
                        value={slot.in_use || ""}
                        disabled={!canEdit || busy}
                        onChange={(event) => void chooseFile(slot, event.target.value)}
                      >
                        {slot.in_use ? null : <option value="">Choose file</option>}
                        {choices.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <em title={slot.in_use || "No file"} data-missing={missing ? "true" : "false"}>
                        {slot.in_use || "No file"}
                        {missing ? " · missing" : ""}
                      </em>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <div className="fw-parts">
          <header>
            <label className="fw-check">
              <input type="checkbox" checked={allOn} onChange={toggleAllParts} aria-label="Select all components" />
              <b>Component</b>
            </label>
            <span>{parts.length ? `${parts.length} selected` : "Select components"}</span>
          </header>
          <table>
            <tbody>
              {visibleParts.map((row) => (
                <tr
                  key={row.id}
                  data-on={parts.includes(row.id) ? "true" : "false"}
                  data-hot={hover === row.id ? "true" : "false"}
                  onMouseEnter={() => setHover(row.id)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => togglePart(row.id)}
                >
                  <td className="fw-check">
                    <input type="checkbox" checked={parts.includes(row.id)} readOnly tabIndex={-1} aria-label={row.label} />
                  </td>
                  <td>{row.label}</td>
                  <td>{PHASE_LABEL[row.phase] || row.phase}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn-primary" disabled={!canEdit || busy || !parts.length || (!selectedNodes.length && picked.length === 0)} onClick={() => void updatePart()}>
            {busy ? "Starting…" : parts.length > 1 ? `Update ${parts.length} components` : `Update ${PARTS.find((row) => row.id === parts[0])?.label || "component"}`}
          </button>
          {parts.some((id) => ["cpu", "gpu", "mem"].includes(id)) ? <p>CPU, GPU, and DIMM run as the compute bundle on that tray.</p> : null}
          {readyNote ? <p>{readyNote}</p> : null}
        </div>
        {error ? <p className="fw-bay-error">{error}</p> : null}
        <div className="fw-bay fw-bay-dock">
          <header className="fw-bay-head">
            <div>
              <div className="fw-bay-kicker">Argus firmware</div>
              <strong>Jobs</strong>
            </div>
          </header>
          <ul className="fw-jobs">
            {jobs.length === 0 ? <li className="fw-job-empty">No firmware jobs yet.</li> : null}
            {jobs.slice(0, 10).map((job) => (
              <JobRow key={job.job_id} job={job} open={openJob === job.job_id} canEdit={canEdit} busy={busy} onOpen={() => setOpenJob((cur) => (cur === job.job_id ? null : job.job_id))} onCancel={cancel} />
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function JobRow({
  job,
  open,
  canEdit,
  busy,
  onOpen,
  onCancel,
}: {
  job: FwJob;
  open: boolean;
  canEdit: boolean;
  busy: boolean;
  onOpen: () => void;
  onCancel: (id: string) => void;
}) {
  const live = job.status === "running" || job.status === "queued" || job.status === "cancelling";
  return (
    <li data-status={job.status}>
      <button type="button" className="fw-job" onClick={onOpen}>
        <b>{job.rack_name}</b>
        <span>{job.status}</span>
        <em>{when(job.created_at)}</em>
      </button>
      <div className="fw-job-phases">
        {job.phases.map((phase) => (
          <i key={phase.name} data-status={phase.status}>
            {PHASE_LABEL[phase.name] || phase.name}
          </i>
        ))}
      </div>
      {open ? (
        <div className="fw-job-log">
          {job.error ? <p className="fw-bay-error">{job.error}</p> : null}
          <ol>
            {(job.tasks || []).slice(-12).map((task, i) => (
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
      ) : null}
    </li>
  );
}

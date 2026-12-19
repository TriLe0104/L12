"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { api } from "@/lib/api";
import { canEdit, useAuth } from "@/lib/auth";
import type {
  ClusterHealth,
  ClusterHealthCard,
  ClusterHealthNode,
  ClusterMetrics,
  MaxLpsInvRack,
  PowerLimiter as PowerLimiterData,
} from "@/lib/cluster";
import { formatKw, formatRackKw, formatSampleTime } from "@/lib/cluster";
import { NodeConsole } from "@/components/NodeConsole";
import { PodPowerBoard, type PickedNode } from "@/components/PodPowerBoard";

type TelemKind = "racks" | "compute" | "leak" | "temperature" | "system" | "power_shelf" | "psu" | "fans";
type HealthKind = Exclude<TelemKind, "racks" | "compute">;

const HEALTH_CARDS: { key: HealthKind; title: string }[] = [
  { key: "leak", title: "Leak detection" },
  { key: "temperature", title: "Temperature" },
  { key: "system", title: "System" },
  { key: "power_shelf", title: "Power shelf" },
  { key: "psu", title: "PSU" },
  { key: "fans", title: "Fans" },
];

const TELEM_TITLE: Record<TelemKind, string> = {
  racks: "Racks",
  compute: "Compute nodes",
  leak: "Leak detection",
  temperature: "Temperature",
  system: "System",
  power_shelf: "Power shelf",
  psu: "PSU",
  fans: "Fans",
};

function HealthSummary({
  health,
  open,
  onOpen,
}: {
  health: ClusterHealth | null;
  open?: TelemKind | null;
  onOpen?: (kind: TelemKind) => void;
}) {
  const waiting = !(health?.node_count);
  return (
    <div className="summary-strip" data-k="health" data-mona="health">
      {HEALTH_CARDS.map(({ key, title }) => {
        const card = health?.[key] as ClusterHealthCard | undefined;
        const status = waiting ? "unknown" : (card?.status ?? "unknown");
        const counts = card?.counts;
        const clickable = Boolean(onOpen);
        const when = waiting ? null : formatSampleTime(card?.read_at ?? health?.sampled_at);
        const body =
          key === "leak" && !waiting ? (
            <>
              <div className="health-cats">
                <i data-status="ok" data-n={String(counts?.dry ?? 0)}>
                  Dry {counts?.dry ?? 0}
                </i>
                <i data-status="warning" data-n={String(counts?.warn ?? 0)}>
                  Warn {counts?.warn ?? 0}
                </i>
                <i data-status="critical" data-n={String(counts?.leak ?? 0)}>
                  {`Leak ${counts?.leak ?? 0}`}
                </i>
              </div>
              <small>
                Unknown {counts?.unknown ?? 0}
                {counts?.total != null ? ` · ${counts.total} nodes` : ""}
              </small>
            </>
          ) : key === "temperature" && !waiting ? (
            <>
              <div className="health-cats">
                <i data-status="ok" data-n={String(counts?.ok ?? 0)}>
                  OK {counts?.ok ?? 0}
                </i>
                <i data-status="warning" data-n={String(counts?.warn ?? counts?.warning ?? 0)}>
                  Warn {counts?.warn ?? counts?.warning ?? 0}
                </i>
                <i
                  data-status="critical"
                  data-n={String(counts?.critical ?? 0)}
                  className={(counts?.critical ?? 0) > 0 ? "health-hot" : undefined}
                >{`Hot ${counts?.critical ?? 0}`}{(counts?.critical ?? 0) > 0 ? <span className="flame" aria-hidden="true"><span /><span /><span /></span> : null}</i>
              </div>
              <small>
                hottest {fmtC(card?.celsius)}
                {counts?.total != null ? ` · ${counts.total} nodes` : ""}
              </small>
            </>
          ) : (
            <>
              <b>{waiting ? "—" : (card?.value ?? "—")}</b>
              <small>{waiting ? "No registered BMC" : (card?.label || card?.detail || "")}</small>
            </>
          );
        const stamped = (
          <>
            <span>{title}</span>
            {body}
            {when ? <small className="health-stamp">{when}</small> : null}
          </>
        );
        if (!clickable) {
          return (
            <div key={key} data-status={status}>
              {stamped}
            </div>
          );
        }
        return (
          <button
            key={key}
            type="button"
            data-status={status}
            data-open={open === key ? "true" : undefined}
            aria-pressed={open === key}
            aria-label={title}
            onClick={() => onOpen?.(key)}
          >
            {stamped}
          </button>
        );
      })}
    </div>
  );
}

function fmtC(v?: number | null) {
  return v == null || !Number.isFinite(v) ? "—" : `${Math.round(v)}°C`;
}

function fmtW(v?: number | null) {
  if (v == null || !Number.isFinite(v)) return "—";
  return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} kW` : `${Math.round(v)} W`;
}

function fmtRpm(v?: number | null) {
  if (v == null || !Number.isFinite(v)) return "—";
  return v >= 1000 ? `${(v / 1000).toFixed(1)}k RPM` : `${Math.round(v)} RPM`;
}

function Stamp({ ts }: { ts?: number | null }) {
  const text = formatSampleTime(ts);
  if (!text) return null;
  return <small className="telem-stamp">{text}</small>;
}

type FanItem = NonNullable<NonNullable<ClusterHealthNode["fans"]>["items"]>[number];
type TempItem = NonNullable<NonNullable<ClusterHealthNode["thermal"]>["temps"]>[number];

type FanModule = {
  id: number;
  label: string;
  pwm?: number | null;
  front?: number | null;
  rear?: number | null;
  status: string;
};

function groupFanModules(items?: FanItem[] | null): FanModule[] {
  const map = new Map<number, FanModule>();
  const extra: FanModule[] = [];
  let extraId = 1000;
  for (const it of items || []) {
    const name = it.name || "";
    const idMatch = name.match(/FAN\s*#?\s*(\d+)/i);
    const role = (name.match(/\b(PWM|FRONT|REAR)\b/i)?.[1] || it.kind || "").toUpperCase();
    if (!idMatch) {
      extra.push({
        id: extraId++,
        label: name || "Fan",
        pwm: it.kind === "pwm" ? it.pct : null,
        front: it.kind === "rpm" ? it.rpm : null,
        rear: null,
        status: it.status || "ok",
      });
      continue;
    }
    const id = Number(idMatch[1]);
    const row = map.get(id) || { id, label: `FAN ${id}`, pwm: null, front: null, rear: null, status: "ok" };
    if (role === "PWM" || it.kind === "pwm") row.pwm = it.pct ?? row.pwm;
    else if (role === "FRONT") row.front = it.rpm ?? row.front;
    else if (role === "REAR") row.rear = it.rpm ?? row.rear;
    else if (it.kind === "rpm") {
      if (row.front == null) row.front = it.rpm ?? null;
      else row.rear = it.rpm ?? row.rear;
    }
    if (it.status === "critical") row.status = "critical";
    else if (it.status === "warning" && row.status !== "critical") row.status = "warning";
    map.set(id, row);
  }
  const grouped = [...map.values()].sort((a, b) => a.id - b.id);
  for (const row of grouped) {
    if ((row.pwm ?? 1) === 0 && row.status === "ok") row.status = "warning";
  }
  return grouped.concat(extra);
}

function isNicTemp(t: TempItem) {
  if (/network/i.test(String(t.context || ""))) return true;
  return /bf3|bluefield|cx\d|connectx|\bnic\b|ethernet/i.test(`${t.name || ""} ${t.label || ""}`);
}

function isGpuTemp(t: TempItem) {
  if (/gpusubsystem/i.test(String(t.context || ""))) return true;
  return /ProcessorModule_|GPU\s*\d/i.test(`${t.name || ""} ${t.label || ""}`);
}

function gpuIndexFromName(name?: string | null) {
  const text = String(name || "");
  const die = text.match(/(?:^|_)GPU(?:_SXM)?_(\d+)_(?:TEMP|Temp|Temperature)_0$/i);
  if (die) {
    const idx = Number(die[1]);
    return idx >= 0 && idx <= 3 ? idx : null;
  }
  const moduleDie = text.match(/ProcessorModule_(\d+)_GPU_(\d+)_(?:TEMP|Temp|Temperature)_0$/i);
  if (moduleDie) {
    const idx = Number(moduleDie[1]) * 2 + Number(moduleDie[2]);
    return idx >= 0 && idx <= 3 ? idx : null;
  }
  const inlet = text.match(/ProcessorModule_(\d+)_(?:Inlet|Exhaust)_Temp_(\d+)/i);
  if (!inlet) return null;
  const idx = Number(inlet[1]) * 2 + Number(inlet[2]);
  return idx >= 0 && idx <= 3 ? idx : null;
}

function gpuTemps(live?: ClusterHealthNode | null): { index: number; label: string; celsius: number | null }[] {
  const fromCard = live?.thermal?.gpu_temps;
  if (fromCard?.length) {
    const map = new Map(fromCard.map((g) => [g.index ?? -1, g.celsius ?? null]));
    return [0, 1, 2, 3].map((i) => ({ index: i, label: `GPU ${i}`, celsius: map.get(i) ?? null }));
  }
  const found = new Map<number, number>();
  for (const t of live?.thermal?.temps || []) {
    if (t.celsius == null || !Number.isFinite(t.celsius)) continue;
    const idx = gpuIndexFromName(t.name);
    if (idx == null) continue;
    if (/exhaust/i.test(t.name || "")) continue;
    const prev = found.get(idx);
    if (prev == null || t.celsius > prev) found.set(idx, t.celsius);
  }
  return [0, 1, 2, 3].map((i) => ({ index: i, label: `GPU ${i}`, celsius: found.get(i) ?? null }));
}

function tempTone(c?: number | null) {
  if (c == null || !Number.isFinite(c)) return "unknown";
  if (c >= 85) return "critical";
  if (c >= 75) return "warning";
  return "ok";
}

function sortedTemps(temps?: TempItem[] | null): TempItem[] {
  return [...(temps || [])].sort((a, b) => {
    const rank = (t: TempItem) => (isNicTemp(t) ? 0 : isGpuTemp(t) ? 1 : 2);
    const d = rank(a) - rank(b);
    if (d) return d;
    return (b.celsius ?? 0) - (a.celsius ?? 0);
  });
}

const POWER_OPTS: { id: string; label: string; warn?: boolean }[] = [
  { id: "On", label: "Power on" },
  { id: "GracefulShutdown", label: "Shut down", warn: true },
  { id: "ForceOff", label: "Force off", warn: true },
  { id: "GracefulRestart", label: "Restart", warn: true },
  { id: "ForceRestart", label: "Force restart", warn: true },
];

function NodePanel({
  picked,
  live,
  consoleOpen,
  onConsole,
  onClose,
}: {
  picked: PickedNode;
  live: ClusterHealthNode | null;
  consoleOpen: boolean;
  onConsole: () => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const editor = canEdit(user);
  const [powerOpen, setPowerOpen] = useState(false);
  const [powerBusy, setPowerBusy] = useState(false);
  const [powerNote, setPowerNote] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const st = live?.status || (picked.bmcIp ? "unknown" : "empty");
  const leak = live?.leak;
  const th = live?.thermal;
  const sys = live?.system;
  const fans = live?.fans;
  const pw = live?.power;
  const cbc = live?.cbc;
  const powerLabel = sys?.power_state || "Power";
  const gpuLine = gpuTemps(live)
    .filter((g) => g.celsius != null)
    .map((g) => `GPU${g.index} ${fmtC(g.celsius)}`)
    .join(" · ");

  useEffect(() => {
    if (!powerOpen) return;
    function onDoc(e: MouseEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setPowerOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [powerOpen]);

  async function applyPower(resetType: string, warn?: boolean) {
    if (!picked.bmcIp || !editor) return;
    if (warn && !window.confirm(`${resetType} on ${picked.hostname || picked.bmcIp}?`)) return;
    setPowerBusy(true);
    setPowerNote(null);
    setPowerOpen(false);
    try {
      await api.nodePower(picked.bmcIp, resetType);
      setPowerNote(`${resetType} sent`);
    } catch (err) {
      setPowerNote(err instanceof Error ? err.message : "Power command failed");
    } finally {
      setPowerBusy(false);
    }
  }

  function openConsole() {
    onConsole();
  }

  return (
    <aside className="rack-panel node-telem-panel" aria-label="Node telemetry" onPointerDown={(e) => e.stopPropagation()}>
      <header className="rack-panel-head">
        <nav className="rack-panel-tabs">
          <button type="button" data-active="true">
            Node telemetry
          </button>
        </nav>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className="rack-panel-title">
        <strong>{picked.hostname || picked.label || `Node ${picked.index}`}</strong>
        <span>
          Slot {picked.index}
          {picked.bmcIp ? ` · ${picked.bmcIp}` : " · no BMC"}
          {live?.serial ? ` · ${live.serial}` : ""}
          {live?.vendor ? ` · ${live.vendor}` : ""}
        </span>
        <div className="rack-chips">
          <span className="chip" data-tone={st === "ok" ? "on" : st === "critical" ? "off" : "idle"}>
            {st === "ok" ? "OK" : st === "empty" ? "Empty" : live?.error ? "Unreachable" : st}
          </span>
          <div className="power-ctl" ref={menuRef}>
            <button
              type="button"
              className="chip chip-btn"
              data-tone={String(powerLabel).toLowerCase() === "on" ? "on" : "off"}
              disabled={!picked.bmcIp || !editor || powerBusy}
              aria-haspopup="menu"
              aria-expanded={powerOpen}
              onClick={() => setPowerOpen((v) => !v)}
            >
              {powerBusy ? "…" : powerLabel}
              <span aria-hidden>▾</span>
            </button>
            {powerOpen ? (
              <menu className="power-menu">
                {POWER_OPTS.map((opt) => (
                  <button key={opt.id} type="button" data-warn={opt.warn || undefined} onClick={() => void applyPower(opt.id, opt.warn)}>
                    {opt.label}
                  </button>
                ))}
              </menu>
            ) : null}
          </div>
          <button
            type="button"
            className="chip chip-btn"
            data-open={consoleOpen ? "true" : undefined}
            aria-pressed={consoleOpen}
            onClick={openConsole}
            disabled={!picked.bmcIp && !picked.osIp}
          >
            Console
          </button>
        </div>
        {powerNote ? <small className="power-note">{powerNote}</small> : null}
      </div>
      <dl className="node-telem-dl node-login">
        <div>
          <dt>BMC</dt>
          <dd>
            {picked.bmcUser || "—"} / {picked.bmcPassword || "—"}
          </dd>
          <small>{picked.bmcIp || "no IP"}</small>
        </div>
        <div>
          <dt>OS</dt>
          <dd>
            {picked.osUser || "—"} / {picked.osPassword || "—"}
          </dd>
          <small>{picked.osIp || "no IP"}</small>
        </div>
      </dl>
      {!picked.bmcIp ? (
        <p className="widget-empty">No BMC address on this slot.</p>
      ) : !live || live.error ? (
        <p className="widget-empty">{live?.error || "Waiting for Redfish…"}</p>
      ) : (
        <dl className="node-telem-dl">
          <div>
            <dt>Leak detection</dt>
            <dd data-status={leak?.status}>
              {leak?.status === "ok" ? "Dry" : leak?.status === "critical" ? "Leak" : leak?.status || "—"}
              {leak?.total ? ` · ${leak.ok ?? 0}/${leak.total}` : ""}
            </dd>
            <Stamp ts={leak?.read_at} />
            {(leak?.detectors || []).map((d) => (
              <small key={d.label}>
                {d.label} · {d.detector_state || d.status}
              </small>
            ))}
          </div>
          <div>
            <dt>Temperature</dt>
            <dd data-status={th?.status}>
              {gpuLine || `${fmtC(th?.hottest_c)}${th?.hottest ? ` · ${th.hottest}` : ""}`}
            </dd>
            <Stamp ts={th?.read_at} />
            <small>
              Inlet {fmtC(th?.inlet_c)} · Exhaust {fmtC(th?.exhaust_c)}
            </small>
            {sortedTemps(th?.temps).map((t, i) => (
              <small key={t.name || t.label || i} data-kind={isNicTemp(t) ? "nic" : undefined}>
                {isNicTemp(t) ? "NIC · " : ""}
                {t.label || t.name} · {fmtC(t.celsius)}
              </small>
            ))}
          </div>
          <div>
            <dt>System</dt>
            <dd data-status={sys?.status}>{sys?.model || live.product || "GB NVL"}</dd>
            <Stamp ts={sys?.read_at} />
            <small>
              HGX {live.hgx?.status === "ok" ? "OK" : live.hgx?.status || "—"}
              {live.hgx?.model ? ` · ${live.hgx.model}` : ""}
            </small>
            {live.hgx?.power_limit_w != null ? <small>HGX limit {fmtW(live.hgx.power_limit_w)}</small> : null}
          </div>
          <div>
            <dt>Power shelf</dt>
            <dd data-status={pw?.status || cbc?.status}>{pw?.pdb_model || pw?.pdb || "PDB"}</dd>
            <Stamp ts={pw?.read_at} />
            <small>
              {cbc?.total ? `${cbc.ok ?? 0}/${cbc.total} CBC` : "No CBC"}
              {pw?.watts != null ? ` · ${fmtW(pw.watts)}` : ""}
            </small>
            {(cbc?.items || []).map((c) => (
              <small key={c.id || c.model}>
                {c.id || "CBC"} · {c.health || "—"}
                {c.power_state ? ` · ${c.power_state}` : ""}
              </small>
            ))}
          </div>
          <div>
            <dt>PSU</dt>
            <dd data-status={pw?.status}>{fmtW(pw?.watts)}</dd>
            <Stamp ts={pw?.read_at} />
            <small>{pw?.psu_count ? `${pw.psu_count} PSU` : "Chassis HSC meter"}</small>
          </div>
          <div>
            <dt>Fans</dt>
            <dd data-status={fans?.status}>
              {fans?.running != null && fans?.count
                ? `${fans.running}/${fans.count} running`
                : fans?.pwm_pct != null
                  ? `${Math.round(fans.pwm_pct)}%`
                  : fmtRpm(fans?.rpm_avg)}
            </dd>
            <Stamp ts={fans?.read_at} />
            <small>
              {fans?.pwm_pct != null ? `${Math.round(fans.pwm_pct)}% PWM` : ""}
              {fans?.rpm_avg != null ? `${fans?.pwm_pct != null ? " · " : ""}${fmtRpm(fans.rpm_avg)} avg` : ""}
              {fans?.rpm_min != null ? ` · min ${fmtRpm(fans.rpm_min)}` : ""}
            </small>
            {groupFanModules(fans?.items).map((f) => (
              <small key={f.id} data-status={f.status}>
                {f.label}
                {f.pwm != null ? ` · ${Math.round(f.pwm)}%` : ""}
                {f.front != null ? ` · F ${fmtRpm(f.front)}` : ""}
                {f.rear != null ? ` · R ${fmtRpm(f.rear)}` : ""}
              </small>
            ))}
          </div>
        </dl>
      )}
    </aside>
  );
}

function healthNodesUp(inv: MaxLpsInvRack[], health: ClusterHealth | null): number | null {
  if (!health?.nodes?.length) return null;
  let n = 0;
  for (const row of populatedNodes(inv, health)) {
    const st = liveForIp(health, row.bmcIp)?.status;
    if (st === "ok" || st === "warning" || st === "critical") n += 1;
  }
  return n;
}

function liveForIp(health: ClusterHealth | null, ip?: string | null) {
  const bmc = (ip || "").trim();
  if (!bmc) return undefined;
  return health?.nodes?.find((n) => n.bmc_ip === bmc);
}

function populatedNodes(inv: MaxLpsInvRack[], health: ClusterHealth | null) {
  const rows: { rack: MaxLpsInvRack; index: number; hostname: string | null; bmcIp: string; key: string }[] = [];
  for (const rack of inv) {
    for (const n of rack.nodes ?? []) {
      const bmc = (n.bmc_ip || "").trim();
      if (!bmc) continue;
      rows.push({
        rack,
        index: n.index,
        hostname: n.hostname,
        bmcIp: bmc,
        key: `${rack.id}:${n.index}`,
      });
    }
  }
  if (rows.length) return rows.sort((a, b) => a.rack.label.localeCompare(b.rack.label) || a.index - b.index);
  const byId = new Map(inv.map((r) => [r.id, r]));
  for (const n of health?.nodes ?? []) {
    const bmc = (n.bmc_ip || "").trim();
    if (!bmc) continue;
    const rack = (n.rack_id && byId.get(n.rack_id)) || inv[0];
    const index = Number(n.node_index);
    rows.push({
      rack: rack || {
        id: n.rack_id || "rack",
        label: n.rack_id || "Rack",
        serial: null,
        hall: null,
        model: "",
        notes: null,
        origin: "manual",
        enabled: true,
        power_state: "on",
        created_at: null,
        updated_at: null,
        node_count: 0,
        shelf_count: 0,
        gpu_count: 0,
        nodes: [],
        shelves: [],
        gpus: [],
      },
      index: Number.isFinite(index) && index > 0 ? index : rows.length + 1,
      hostname: null,
      bmcIp: bmc,
      key: `${n.rack_id || "rack"}:${n.node_index || rows.length + 1}`,
    });
  }
  return rows.sort((a, b) => a.rack.label.localeCompare(b.rack.label) || a.index - b.index);
}

function leakLabel(live?: ClusterHealthNode) {
  const st = live?.leak?.status;
  if (st === "ok") return live?.leak?.total ? `Dry · ${live.leak.ok ?? 0}/${live.leak.total}` : "Dry";
  if (st === "critical") return "Leak";
  if (st === "warning") return "Warn";
  if (live?.error) return "Unreachable";
  return live ? st || "—" : "—";
}

const NODE_COLORS = [
  "#e10600",
  "#3dd68c",
  "#e8b339",
  "#5b9dff",
  "#c084fc",
  "#f472b6",
  "#22d3ee",
  "#fb923c",
  "#a3e635",
  "#facc15",
  "#fb7185",
  "#818cf8",
  "#2dd4bf",
  "#fdba74",
  "#e879f9",
  "#86efac",
  "#f9a8d4",
  "#93c5fd",
];

type NodeHist = {
  bmc_ip: string;
  node_index?: number | null;
  rack_id?: string | null;
  points: { t: number; temp_c?: number | null; psu_w?: number | null }[];
};

function histNodeLabel(node: NodeHist, inv: MaxLpsInvRack[]) {
  const rack = inv.find((item) => item.id === node.rack_id);
  const slot =
    node.node_index != null && node.node_index > 0
      ? `n${String(node.node_index).padStart(2, "0")}`
      : node.bmc_ip;
  return rack?.label ? `${rack.label} ${slot}` : slot;
}

function NodeHistoryChart({
  kind,
  nodes,
  windowSec,
  inv,
}: {
  kind: "temperature" | "psu";
  nodes: NodeHist[];
  windowSec: number;
  inv: MaxLpsInvRack[];
}) {
  const [off, setOff] = useState<Record<string, boolean>>({});
  const field = kind === "temperature" ? "temp_c" : "psu_w";
  const format = kind === "temperature" ? fmtC : fmtW;
  const empty = kind === "temperature" ? "Collecting temperature history" : "Collecting PSU history";
  const drawn = nodes
    .map((node, index) => {
      const points = node.points
        .map((point) => ({ t: point.t, v: point[field] }))
        .filter((point): point is { t: number; v: number } => point.v != null && Number.isFinite(point.v));
      return {
        id: node.bmc_ip || String(index),
        label: histNodeLabel(node, inv),
        color: NODE_COLORS[index % NODE_COLORS.length],
        points,
      };
    })
    .filter((series) => series.points.length > 0);
  const visible = drawn.filter((series) => !off[series.id]);
  if (!drawn.length) return <p className="telem-list-empty">{empty}</p>;
  const times = visible.flatMap((series) => series.points.map((point) => point.t));
  const span = telemDrawSpan(windowSec, times.length ? times : drawn.flatMap((series) => series.points.map((point) => point.t)));
  const end = Math.max(...(times.length ? times : drawn.flatMap((series) => series.points.map((point) => point.t))));
  const start = end - span;
  const W = 640;
  const H = 140;
  const x = (t: number) => ((t - start) / span) * W;
  const peak = Math.max(1e-6, ...visible.flatMap((series) => series.points.map((point) => point.v)));
  const y = (v: number) => H - (v / peak) * (H - 4);
  const lineFor = (points: { t: number; v: number }[]) => {
    const seq =
      points.length === 1
        ? [
            { t: points[0].t - span * 0.2, v: points[0].v },
            points[0],
          ]
        : points;
    return seq.map((point) => `${x(point.t).toFixed(1)},${y(point.v).toFixed(1)}`).join(" ");
  };
  const ticks = [
    { y: 0, text: format(peak) },
    { y: 50, text: format(peak / 2) },
    { y: 100, text: format(0) },
  ];
  return (
    <div className="telem-history" onPointerDown={(e) => e.stopPropagation()}>
      <div className="chart-plot">
        <div className="chart-y" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick.y} style={{ top: `${tick.y}%`, transform: tickTransform(tick.y) }}>
              {tick.text}
            </span>
          ))}
        </div>
        <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={kind === "temperature" ? "Temperature by node" : "PSU power by node"}>
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="net-grid" />
          {visible.map((series) => (
            <polyline key={series.id} points={lineFor(series.points)} fill="none" stroke={series.color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <div className="chart-x">
          {[start, start + span / 2, end].map((stamp, index) => (
            <span key={`${index}-${stamp}`}>{axisTime(stamp, span)}</span>
          ))}
        </div>
      </div>
      <div className="telem-legend">
        {drawn.map((series) => (
          <button
            key={series.id}
            type="button"
            data-off={off[series.id] ? "true" : undefined}
            onClick={() => setOff((cur) => ({ ...cur, [series.id]: !cur[series.id] }))}
          >
            <i style={{ background: series.color }} />
            {series.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const GPU_COLORS = ["#5b9dff", "#e10600", "#e8b339", "#3dd68c"];

function mixHex(a: string, b: string, t: number) {
  const pa = Number.parseInt(a.slice(1), 16);
  const pb = Number.parseInt(b.slice(1), 16);
  const ch = (shift: number) => {
    const from = (pa >> shift) & 255;
    const to = (pb >> shift) & 255;
    return Math.round(from + (to - from) * t);
  };
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}

function heatColor(t: number) {
  const x = Math.max(0, Math.min(1, t));
  if (x < 0.5) return mixHex("#3dd68c", "#e8b339", x / 0.5);
  return mixHex("#e8b339", "#e10600", (x - 0.5) / 0.5);
}

type TempSlot = {
  key: string;
  slot: string;
  host: string;
  rack: string;
  gpus: (number | null)[];
  inlet: number | null;
  exhaust: number | null;
};

function tempSlots(
  nodes: { key: string; index: number; hostname: string | null; bmcIp: string; rack: { label: string } }[],
  health: ClusterHealth | null,
): TempSlot[] {
  return nodes.map((row) => {
    const live = liveForIp(health, row.bmcIp);
    const num = (v?: number | null) => (v != null && Number.isFinite(v) ? v : null);
    return {
      key: row.key,
      slot: `n${String(row.index).padStart(2, "0")}`,
      host: row.hostname || row.rack.label,
      rack: row.rack.label,
      gpus: gpuTemps(live).map((g) => num(g.celsius)),
      inlet: num(live?.thermal?.inlet_c),
      exhaust: num(live?.thermal?.exhaust_c),
    };
  });
}

function TempAnalytics({
  nodes,
  health,
}: {
  nodes: { key: string; index: number; hostname: string | null; bmcIp: string; rack: { label: string } }[];
  health: ClusterHealth | null;
}) {
  const [off, setOff] = useState<Record<number, boolean>>({});
  const slots = tempSlots(nodes, health);
  const points = slots.flatMap((row) =>
    row.gpus.flatMap((celsius, gpu) => (celsius == null ? [] : [{ slot: row.slot, host: row.host, gpu, celsius }])),
  );
  if (!points.length) return <p className="telem-list-empty">No GPU temperatures yet.</p>;
  const hottest = points.reduce((best, row) => (row.celsius > best.celsius ? row : best));
  const coolest = points.reduce((best, row) => (row.celsius < best.celsius ? row : best));
  const average = points.reduce((sum, row) => sum + row.celsius, 0) / points.length;
  const byGpu = [0, 1, 2, 3].map((gpu) => {
    const vals = points.filter((row) => row.gpu === gpu).map((row) => row.celsius);
    return vals.length ? vals.reduce((sum, value) => sum + value, 0) / vals.length : null;
  });
  const inlets = slots.map((row) => row.inlet).filter((value): value is number => value != null);
  const exhausts = slots.map((row) => row.exhaust).filter((value): value is number => value != null);
  const mean = (vals: number[]) => (vals.length ? vals.reduce((sum, value) => sum + value, 0) / vals.length : null);
  const reporting = slots.filter((row) => row.gpus.some((value) => value != null)).length;
  const warm = points.filter((row) => row.celsius >= 75).length;
  const hot = points.filter((row) => row.celsius >= 85).length;
  const pad = Math.max(1.5, (hottest.celsius - coolest.celsius) * 0.45);
  const lo = coolest.celsius - pad;
  const hi = hottest.celsius + pad;
  const span = Math.max(hi - lo, 1);
  const W = 640;
  const H = 120;
  const groupW = W / Math.max(slots.length, 1);
  const barW = (groupW * 0.78) / 4;
  const y = (value: number) => ((hi - value) / span) * H;
  const ticks = [
    { y: 0, text: fmtC(hi) },
    { y: 50, text: fmtC((hi + lo) / 2) },
    { y: 100, text: fmtC(lo) },
  ];
  const visibleGpu = (gpu: number) => !off[gpu];
  return (
    <div className="temp-analytics" onPointerDown={(e) => e.stopPropagation()}>
      <div className="temp-stats">
        <div>
          <span>Hottest</span>
          <b data-status={tempTone(hottest.celsius)}>{fmtC(hottest.celsius)}</b>
          <small>
            {hottest.slot} · GPU {hottest.gpu}
          </small>
        </div>
        <div>
          <span>Average</span>
          <b>{average.toFixed(1)}°C</b>
          <small>{points.length} GPUs</small>
        </div>
        <div>
          <span>Coolest</span>
          <b>{fmtC(coolest.celsius)}</b>
          <small>
            {coolest.slot} · GPU {coolest.gpu}
          </small>
        </div>
        <div>
          <span>Spread</span>
          <b>{(hottest.celsius - coolest.celsius).toFixed(1)}°C</b>
          <small>hottest − coolest</small>
        </div>
        <div>
          <span>Reporting</span>
          <b>
            {reporting}/{slots.length}
          </b>
          <small>nodes</small>
        </div>
        <div>
          <span>75°C or hotter</span>
          <b data-status={hot ? "critical" : warm ? "warning" : "ok"}>{warm}</b>
          <small>{hot ? `${hot} at 85°C+` : "GPUs"}</small>
        </div>
      </div>
      <p className="temp-note">
        {hot
          ? `${hot} GPUs are at 85°C or hotter.`
          : warm
            ? `${warm} GPUs are at 75°C or hotter.`
            : "Every reporting GPU is under 75°C."}
        {mean(inlets) != null ? ` Inlet ${fmtC(mean(inlets))}.` : ""}
        {mean(exhausts) != null ? ` Exhaust ${fmtC(mean(exhausts))}.` : ""}
      </p>
      <div className="temp-chart-head">
        <span>By node</span>
        <em>
          {coolest.celsius.toFixed(0)}–{hottest.celsius.toFixed(0)}°C
        </em>
      </div>
      <div className="chart-plot">
        <div className="chart-y" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick.y} style={{ top: `${tick.y}%`, transform: tickTransform(tick.y) }}>
              {tick.text}
            </span>
          ))}
        </div>
        <svg className="net-svg temp-bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="GPU temperature by node">
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} />
          {slots.map((row, index) => {
            const origin = index * groupW + (groupW - barW * 4) / 2;
            return row.gpus.map((celsius, gpu) => {
              if (celsius == null || !visibleGpu(gpu)) return null;
              const top = y(celsius);
              return (
                <rect
                  key={`${row.key}-${gpu}`}
                  x={origin + gpu * barW}
                  y={top}
                  width={Math.max(barW - 0.8, 0.8)}
                  height={Math.max(H - top, 0.8)}
                  fill={GPU_COLORS[gpu]}
                >
                  <title>{`${row.slot} ${row.host} GPU ${gpu} ${fmtC(celsius)}`}</title>
                </rect>
              );
            });
          })}
        </svg>
        <div className="temp-slots" style={{ gridTemplateColumns: `repeat(${Math.max(slots.length, 1)}, 1fr)` }}>
          {slots.map((row) => (
            <span key={row.key}>{row.slot.slice(1)}</span>
          ))}
        </div>
      </div>
      <div className="telem-legend">
        {[0, 1, 2, 3].map((gpu) => (
          <button
            key={gpu}
            type="button"
            data-off={off[gpu] ? "true" : undefined}
            onClick={() => setOff((cur) => ({ ...cur, [gpu]: !cur[gpu] }))}
          >
            <i style={{ background: GPU_COLORS[gpu] }} />
            GPU {gpu}
            {byGpu[gpu] != null ? ` ${byGpu[gpu]!.toFixed(0)}°` : ""}
          </button>
        ))}
      </div>
      <div className="temp-chart-head">
        <span>Average by GPU</span>
      </div>
      <div className="temp-avg">
        {byGpu.map((value, gpu) => (
          <div key={gpu}>
            <span>GPU {gpu}</span>
            <b>
              <i
                style={{
                  width: value == null ? "0%" : `${Math.max(4, ((value - lo) / span) * 100)}%`,
                  background: GPU_COLORS[gpu],
                }}
              />
            </b>
            <em>{value == null ? "—" : `${value.toFixed(1)}°C`}</em>
          </div>
        ))}
      </div>
      <div className="temp-chart-head">
        <span>All GPUs</span>
        <em>cool to hot</em>
      </div>
      <div className="temp-heat" style={{ gridTemplateColumns: `2.4rem repeat(${Math.max(slots.length, 1)}, 1fr)` }}>
        <span className="temp-heat-y" />
        {slots.map((row) => (
          <span key={`${row.key}-h`}>{row.slot.slice(1)}</span>
        ))}
        {[0, 1, 2, 3].map((gpu) => (
          <Fragment key={gpu}>
            <span className="temp-heat-y">G{gpu}</span>
            {slots.map((row) => {
              const celsius = row.gpus[gpu];
              const tone = celsius == null ? 0 : (celsius - coolest.celsius) / Math.max(hottest.celsius - coolest.celsius, 0.1);
              return (
                <i
                  key={`${row.key}-${gpu}`}
                  data-empty={celsius == null ? "true" : undefined}
                  data-off={off[gpu] ? "true" : undefined}
                  style={celsius == null ? undefined : { background: heatColor(tone) }}
                  title={celsius == null ? `${row.slot} GPU ${gpu} —` : `${row.slot} GPU ${gpu} ${fmtC(celsius)}`}
                />
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function PsuAnalytics({
  nodes,
  health,
}: {
  nodes: { key: string; index: number; hostname: string | null; bmcIp: string; rack: { label: string } }[];
  health: ClusterHealth | null;
}) {
  const rows = nodes.map((row) => {
    const watts = liveForIp(health, row.bmcIp)?.power?.watts;
    return {
      key: row.key,
      slot: `n${String(row.index).padStart(2, "0")}`,
      host: row.hostname || row.rack.label,
      watts: watts != null && Number.isFinite(watts) ? watts : null,
    };
  });
  const live = rows.filter((row): row is { key: string; slot: string; host: string; watts: number } => row.watts != null);
  if (!live.length) return <p className="telem-list-empty">No PSU readings yet.</p>;
  const total = live.reduce((sum, row) => sum + row.watts, 0);
  const peak = live.reduce((best, row) => (row.watts > best.watts ? row : best));
  const low = live.reduce((best, row) => (row.watts < best.watts ? row : best));
  const average = total / live.length;
  const hi = Math.max(peak.watts * 1.08, 1);
  const W = 640;
  const H = 100;
  const groupW = W / Math.max(rows.length, 1);
  return (
    <div className="temp-analytics" onPointerDown={(e) => e.stopPropagation()}>
      <div className="temp-stats">
        <div>
          <span>Total</span>
          <b>{fmtW(total)}</b>
          <small>{live.length} nodes</small>
        </div>
        <div>
          <span>Average</span>
          <b>{fmtW(average)}</b>
          <small>per reporting node</small>
        </div>
        <div>
          <span>Highest</span>
          <b>{fmtW(peak.watts)}</b>
          <small>
            {peak.slot} · {peak.host}
          </small>
        </div>
        <div>
          <span>Lowest</span>
          <b>{fmtW(low.watts)}</b>
          <small>{low.slot}</small>
        </div>
        <div>
          <span>Reporting</span>
          <b>
            {live.length}/{rows.length}
          </b>
          <small>nodes</small>
        </div>
        <div>
          <span>Spread</span>
          <b>{fmtW(peak.watts - low.watts)}</b>
          <small>highest − lowest</small>
        </div>
      </div>
      <div className="temp-chart-head">
        <span>PSU power by node</span>
        <em>{fmtW(peak.watts)} peak</em>
      </div>
      <div className="chart-plot">
        <div className="chart-y" aria-hidden>
          {[
            { y: 0, text: fmtW(hi) },
            { y: 50, text: fmtW(hi / 2) },
            { y: 100, text: fmtW(0) },
          ].map((tick) => (
            <span key={tick.y} style={{ top: `${tick.y}%`, transform: tickTransform(tick.y) }}>
              {tick.text}
            </span>
          ))}
        </div>
        <svg className="net-svg temp-bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="PSU power by node">
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} />
          {rows.map((row, index) => {
            if (row.watts == null) return null;
            const height = (row.watts / hi) * H;
            const width = groupW * 0.62;
            return (
              <rect key={row.key} x={index * groupW + (groupW - width) / 2} y={H - height} width={width} height={Math.max(height, 0.8)} fill="#e10600">
                <title>{`${row.slot} ${row.host} ${fmtW(row.watts)}`}</title>
              </rect>
            );
          })}
        </svg>
        <div className="temp-slots" style={{ gridTemplateColumns: `repeat(${Math.max(rows.length, 1)}, 1fr)` }}>
          {rows.map((row) => (
            <span key={row.key}>{row.slot.slice(1)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function ClusterTemp({
  nodes,
  health,
  history,
  historyWindow,
  readAt,
}: {
  nodes: { key: string; index: number; hostname: string | null; bmcIp: string; rack: { label: string } }[];
  health: ClusterHealth | null;
  history: NodeHist[];
  historyWindow: number;
  readAt?: number | null;
}) {
  const slots = tempSlots(nodes, health);
  const points = slots.flatMap((row) =>
    row.gpus.flatMap((celsius, gpu) => (celsius == null ? [] : [{ slot: row.slot, rack: row.rack, gpu, celsius }])),
  );
  if (!points.length) return <p className="telem-list-empty">No GPU temperatures yet.</p>;
  const hottest = points.reduce((best, row) => (row.celsius > best.celsius ? row : best));
  const coolest = points.reduce((best, row) => (row.celsius < best.celsius ? row : best));
  const average = points.reduce((sum, row) => sum + row.celsius, 0) / points.length;
  const spread = Math.max(hottest.celsius - coolest.celsius, 0.5);
  const bins = 6;
  const width = spread / bins;
  const counts = Array.from({ length: bins }, () => 0);
  for (const row of points) {
    let index = Math.floor((row.celsius - coolest.celsius) / width);
    if (index < 0) index = 0;
    if (index >= bins) index = bins - 1;
    counts[index] += 1;
  }
  const peakCount = Math.max(...counts, 1);
  const byGpu = [0, 1, 2, 3].map((gpu) => {
    const vals = points.filter((row) => row.gpu === gpu).map((row) => row.celsius);
    if (!vals.length) return null;
    return {
      gpu,
      avg: vals.reduce((sum, value) => sum + value, 0) / vals.length,
      min: Math.min(...vals),
      max: Math.max(...vals),
    };
  });
  const racks = [...new Set(slots.map((row) => row.rack))];
  const byRack = racks.map((rack) => {
    const vals = points.filter((row) => row.rack === rack).map((row) => row.celsius);
    if (!vals.length) return null;
    return {
      rack,
      avg: vals.reduce((sum, value) => sum + value, 0) / vals.length,
      max: Math.max(...vals),
    };
  }).filter((row): row is { rack: string; avg: number; max: number } => row != null);
  const inlets = slots.map((row) => row.inlet).filter((value): value is number => value != null);
  const exhausts = slots.map((row) => row.exhaust).filter((value): value is number => value != null);
  const mean = (vals: number[]) => (vals.length ? vals.reduce((sum, value) => sum + value, 0) / vals.length : null);
  const reporting = slots.filter((row) => row.gpus.some((value) => value != null)).length;
  const warm = points.filter((row) => row.celsius >= 75).length;
  const hot = points.filter((row) => row.celsius >= 85).length;
  const lo = coolest.celsius;
  const hi = Math.max(hottest.celsius, lo + 0.5);
  const span = hi - lo;
  const byTime = new Map<number, number[]>();
  for (const node of history) {
    for (const point of node.points) {
      if (point.temp_c == null || !Number.isFinite(point.temp_c)) continue;
      const list = byTime.get(point.t) ?? [];
      list.push(point.temp_c);
      byTime.set(point.t, list);
    }
  }
  const times = [...byTime.keys()].sort((a, b) => a - b);
  const clusterHot = times.map((t) => ({ t, v: Math.max(...(byTime.get(t) ?? [0])) }));
  const clusterAvg = times.map((t) => {
    const vals = byTime.get(t) ?? [];
    return { t, v: vals.reduce((sum, value) => sum + value, 0) / vals.length };
  });
  const drawn = [
    { id: "hot", label: "Cluster hottest", color: "#e10600", points: clusterHot },
    { id: "avg", label: "Cluster average", color: "#5b9dff", points: clusterAvg },
  ].filter((series) => series.points.length > 0);
  const histVals = drawn.flatMap((series) => series.points.map((point) => point.v));
  const histLo = histVals.length ? Math.min(...histVals) : 0;
  const histHi = histVals.length ? Math.max(...histVals) : 1;
  const histPad = Math.max(0.4, (histHi - histLo) * 0.25);
  const yLo = histLo - histPad;
  const yHi = histHi + histPad;
  const histSpan = telemDrawSpan(historyWindow, times);
  const histEnd = times.length ? times[times.length - 1] : 0;
  const histStart = histEnd - histSpan;
  const W = 640;
  const H = 120;
  const xOf = (t: number) => ((t - histStart) / histSpan) * W;
  const yOf = (v: number) => ((yHi - v) / Math.max(yHi - yLo, 0.5)) * H;
  const lineFor = (series: { t: number; v: number }[]) => {
    const seq = series.length === 1 ? [{ t: series[0].t - histSpan * 0.2, v: series[0].v }, series[0]] : series;
    return seq.map((point) => `${xOf(point.t).toFixed(1)},${yOf(point.v).toFixed(1)}`).join(" ");
  };
  return (
    <div className="temp-analytics" onPointerDown={(e) => e.stopPropagation()}>
      <div className="temp-stats">
        <div>
          <span>Hottest</span>
          <b data-status={tempTone(hottest.celsius)}>{fmtC(hottest.celsius)}</b>
          <small>
            {hottest.rack} · {hottest.slot} · GPU {hottest.gpu}
          </small>
        </div>
        <div>
          <span>Average</span>
          <b>{average.toFixed(1)}°C</b>
          <small>{points.length} GPUs</small>
        </div>
        <div>
          <span>Coolest</span>
          <b>{fmtC(coolest.celsius)}</b>
          <small>
            {coolest.slot} · GPU {coolest.gpu}
          </small>
        </div>
        <div>
          <span>Spread</span>
          <b>{(hottest.celsius - coolest.celsius).toFixed(1)}°C</b>
          <small>across the cluster</small>
        </div>
        <div>
          <span>Reporting</span>
          <b>
            {reporting}/{slots.length}
          </b>
          <small>
            {racks.length} rack{racks.length === 1 ? "" : "s"}
          </small>
        </div>
        <div>
          <span>75°C or hotter</span>
          <b data-status={hot ? "critical" : warm ? "warning" : "ok"}>{warm}</b>
          <small>{hot ? `${hot} at 85°C+` : "GPUs"}</small>
        </div>
      </div>
      <p className="temp-note">
        {hot
          ? `${hot} GPUs are at 85°C or hotter.`
          : warm
            ? `${warm} GPUs are at 75°C or hotter.`
            : "Every reporting GPU is under 75°C."}
        {mean(inlets) != null ? ` Inlet ${fmtC(mean(inlets))}.` : ""}
        {mean(exhausts) != null ? ` Exhaust ${fmtC(mean(exhausts))}.` : ""}
        {" Node charts open from a rack in Live Infrastructure."}
      </p>
      <div className="temp-chart-head">
        <span>Cluster GPU temperature</span>
        <em>
          {formatSampleTime(readAt) ? `${formatSampleTime(readAt)} · ` : ""}
          {coolest.celsius.toFixed(0)}–{hottest.celsius.toFixed(0)}°C
        </em>
      </div>
      <div className="temp-avg">
        {byGpu.map((row, index) => (
          <div key={index}>
            <span>GPU {index}</span>
            <b title={row ? `${row.min.toFixed(1)}–${row.max.toFixed(1)}°C` : undefined}>
              <i
                style={{
                  marginLeft: row ? `${((row.min - lo) / span) * 100}%` : 0,
                  width: row ? `${Math.max(4, ((row.max - row.min) / span) * 100)}%` : "0%",
                  background: GPU_COLORS[index],
                }}
              />
            </b>
            <em>{row ? `${row.avg.toFixed(1)}°C` : "—"}</em>
          </div>
        ))}
      </div>
      <div className="temp-chart-head">
        <span>GPUs in each band</span>
      </div>
      <div className="temp-avg">
        {counts.map((count, index) => {
          const from = coolest.celsius + index * width;
          const to = from + width;
          return (
            <div key={from}>
              <span>
                {from.toFixed(0)}–{to.toFixed(0)}
              </span>
              <b>
                <i style={{ width: `${Math.max(count ? 4 : 0, (count / peakCount) * 100)}%`, background: heatColor(index / Math.max(bins - 1, 1)) }} />
              </b>
              <em>{count}</em>
            </div>
          );
        })}
      </div>
      {byRack.length > 1 ? (
        <>
          <div className="temp-chart-head">
            <span>By rack</span>
          </div>
          <div className="temp-avg">
            {byRack.map((row) => (
              <div key={row.rack}>
                <span>{row.rack}</span>
                <b>
                  <i style={{ width: `${Math.max(4, ((row.avg - lo) / span) * 100)}%`, background: "#e10600" }} />
                </b>
                <em>
                  {row.avg.toFixed(1)}°C · {row.max.toFixed(0)} hot
                </em>
              </div>
            ))}
          </div>
        </>
      ) : null}
      {drawn.length ? (
        <>
          <div className="temp-chart-head">
            <span>Cluster history</span>
            <em>{telemCaption(historyWindow >= 7 * 86400 ? "1w" : historyWindow >= 3 * 86400 ? "3d" : "1d", times)}</em>
          </div>
          <div className="telem-history">
            <div className="chart-plot">
              <div className="chart-y" aria-hidden>
                {[
                  { y: 0, text: fmtC(yHi) },
                  { y: 50, text: fmtC((yHi + yLo) / 2) },
                  { y: 100, text: fmtC(yLo) },
                ].map((tick) => (
                  <span key={tick.y} style={{ top: `${tick.y}%`, transform: tickTransform(tick.y) }}>
                    {tick.text}
                  </span>
                ))}
              </div>
              <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Cluster temperature">
                <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="net-grid" />
                {drawn.map((series) => (
                  <polyline key={series.id} points={lineFor(series.points)} fill="none" stroke={series.color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
                ))}
              </svg>
              <div className="chart-x">
                {[histStart, histStart + histSpan / 2, histEnd].map((stamp, index) => (
                  <span key={`${index}-${stamp}`}>{axisTime(stamp, histSpan)}</span>
                ))}
              </div>
            </div>
            <div className="telem-legend">
              {drawn.map((series) => (
                <button key={series.id} type="button">
                  <i style={{ background: series.color }} />
                  {series.label}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <p className="temp-note">Cluster history is still collecting.</p>
      )}
    </div>
  );
}

function TelemList({
  kind,
  health,
  inv,
  power,
  history,
  historyWindow,
  series,
  onClose,
  onPick,
}: {
  kind: TelemKind;
  health: ClusterHealth | null;
  inv: MaxLpsInvRack[];
  power: PowerLimiterData | null;
  history?: NodeHist[];
  historyWindow?: number;
  series?: StatusPoint[];
  onClose: () => void;
  onPick: (node: PickedNode) => void;
}) {
  const nodes = populatedNodes(inv, health);
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setOpenKeys({});
  }, [kind]);
  const toggleOpen = (key: string, e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    setOpenKeys((cur) => ({ ...cur, [key]: !cur[key] }));
  };
  const pick = (row: (typeof nodes)[number]) =>
    onPick({
      key: row.key,
      rackId: row.rack.id,
      index: row.index,
      bmcIp: row.bmcIp,
      hostname: row.hostname,
      label: row.rack.label,
    });

  const columns =
    kind === "racks"
      ? ["Rack", "Nodes", "Power", "Status"]
      : kind === "compute"
        ? ["Slot", "Host", "BMC", "Status"]
        : kind === "leak"
          ? ["Slot", "Host", "Leak", "Detectors"]
          : kind === "temperature"
            ? ["Slot", "GPU 0", "GPU 1", "GPU 2", "GPU 3"]
            : kind === "system"
              ? ["Slot", "Host", "Power", "Model"]
              : kind === "power_shelf"
                ? ["Slot", "Host", "Shelves", "CBC"]
                : kind === "psu"
                  ? ["Slot", "Host", "Watts", "Source"]
                  : ["Slot", "Host", "Fans", "PWM"];

  return (
    <aside className="rack-panel node-telem-panel telem-list" aria-label={TELEM_TITLE[kind]} onPointerDown={(e) => e.stopPropagation()}>
      <header className="rack-panel-head">
        <nav className="rack-panel-tabs">
          <button type="button" data-active="true">
            {TELEM_TITLE[kind]}
          </button>
        </nav>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      {kind !== "racks" && kind !== "compute" ? (
        <div className="telem-status-chart">
          <div className="temp-chart-head">
            <span>Status</span>
            <em>
              {formatSampleTime(health?.[kind]?.read_at ?? health?.sampled_at ?? latestStatusTime(series, kind)) ||
                "Waiting for a sample"}
            </em>
          </div>
          <StatusChart
            points={series ?? []}
            field={kind}
            windowSec={historyWindow ?? 86400}
            label={TELEM_TITLE[kind]}
          />
        </div>
      ) : null}
      {kind === "temperature" ? (
        <ClusterTemp
          nodes={nodes}
          health={health}
          history={history ?? []}
          historyWindow={historyWindow ?? 86400}
          readAt={health?.temperature?.read_at ?? health?.sampled_at}
        />
      ) : null}
      {kind === "psu" ? <PsuAnalytics nodes={nodes} health={health} /> : null}
      {kind === "psu" && (history ?? []).some((node) => node.points.length > 0) ? (
        <NodeHistoryChart kind={kind} nodes={history ?? []} windowSec={historyWindow ?? 86400} inv={inv} />
      ) : null}
      {kind === "racks" ? (
        inv.length === 0 ? (
          <p className="telem-list-empty">No registered rack.</p>
        ) : (
          <table className="telem-list-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {inv.map((rack) => {
                const bmcNodes = (rack.nodes ?? []).filter((n) => (n.bmc_ip || "").trim());
                const lives = bmcNodes.map((n) => liveForIp(health, n.bmc_ip));
                const pr = power?.racks?.find((r) => r.id === rack.id);
                const watts = pr?.consumed_kw ?? 0;
                const liveMeter = pr?.meter_source === "redfish" || pr?.meter_source === "argus" || watts > 0.05;
                const bad = lives.find((l) => l?.status === "critical") ? "critical" : lives.find((l) => l?.status === "warning") ? "warning" : lives.some((l) => l?.status === "ok") ? "ok" : bmcNodes.length ? "unknown" : "empty";
                const first = bmcNodes[0];
                return (
                  <tr
                    key={rack.id}
                    onClick={() => {
                      if (!first) return;
                      onPick({
                        key: `${rack.id}:${first.index}`,
                        rackId: rack.id,
                        index: first.index,
                        bmcIp: first.bmc_ip,
                        hostname: first.hostname,
                        label: rack.label,
                      });
                    }}
                  >
                    <td>
                      {rack.label}
                      <small>{rack.origin || "manual"}</small>
                    </td>
                    <td>
                      {bmcNodes.length}/{rack.nodes?.length ?? 0}
                    </td>
                    <td>{liveMeter ? formatRackKw(watts) : "—"}</td>
                    <td data-status={bad}>{bad === "ok" ? "OK" : bad === "empty" ? "Empty" : bad}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      ) : kind === "temperature" ? null : nodes.length === 0 ? (
        <p className="telem-list-empty">No compute node with a BMC address.</p>
      ) : (
        <table className="telem-list-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {kind === "fans"
              ? nodes.flatMap((row) => {
                  const live = liveForIp(health, row.bmcIp);
                  const modules = groupFanModules(live?.fans?.items);
                  const slot = `n${String(row.index).padStart(2, "0")}`;
                  const host = row.hostname || row.rack.label;
                  const open = Boolean(openKeys[row.key]);
                  const st = live?.fans?.status || live?.status || "unknown";
                  const head = (
                    <tr key={row.key} onClick={() => pick(row)}>
                      <td>
                        <button
                          type="button"
                          className="telem-exp"
                          aria-expanded={open}
                          aria-label={open ? "Collapse fans" : "Expand fans"}
                          onClick={(e) => toggleOpen(row.key, e)}
                        >
                          {open ? "▾" : "▸"}
                        </button>
                        {slot}
                        <small title={row.rack.label}>{row.rack.label}</small>
                      </td>
                      <td title={host}>{host}</td>
                      <td data-status={st}>
                        <span className="telem-reading">
                          <span>
                            {live?.fans?.running != null && live?.fans?.count
                              ? `${live.fans.running}/${live.fans.count}`
                              : fmtRpm(live?.fans?.rpm_avg)}
                          </span>
                          <Stamp ts={live?.fans?.read_at} />
                        </span>
                      </td>
                      <td data-status={st}>{live?.fans?.pwm_pct != null ? `${Math.round(live.fans.pwm_pct)}%` : "—"}</td>
                    </tr>
                  );
                  if (!open) return [head];
                  if (!modules.length) {
                    return [
                      head,
                      <tr key={`${row.key}:empty`} className="telem-sub">
                        <td colSpan={4}>No fan telemetry.</td>
                      </tr>,
                    ];
                  }
                  return [
                    head,
                    ...modules.map((fan) => (
                      <tr key={`${row.key}:${fan.id}`} className="telem-sub" onClick={() => pick(row)}>
                        <td>{fan.label}</td>
                        <td data-status={fan.status}>{fan.pwm != null ? `${Math.round(fan.pwm)}% PWM` : "—"}</td>
                        <td data-status={fan.status}>{fmtRpm(fan.front)}</td>
                        <td data-status={fan.status}>{fmtRpm(fan.rear)}</td>
                      </tr>
                    )),
                  ];
                })
              : kind === "power_shelf"
                ? nodes.flatMap((row) => {
                    const live = liveForIp(health, row.bmcIp);
                    const shelves = [
                      {
                        id: "PDB",
                        label: "PDB",
                        model: live?.power?.pdb_model || "Power shelf",
                        health: live?.power?.pdb || live?.power?.status || "unknown",
                        power_state: live?.system?.power_state || "—",
                      },
                      ...(live?.cbc?.items || []).map((c, i) => ({
                        id: c.id || `CBC ${i}`,
                        label: c.id || `CBC ${i}`,
                        model: c.model || "CBC",
                        health: c.health || "unknown",
                        power_state: c.power_state || "—",
                      })),
                    ];
                    const slot = `n${String(row.index).padStart(2, "0")}`;
                    const host = row.hostname || row.rack.label;
                    const open = Boolean(openKeys[row.key]);
                    const st = live?.cbc?.status || live?.power?.status || live?.status || "unknown";
                    const head = (
                      <tr key={row.key} onClick={() => pick(row)}>
                        <td>
                          <button
                            type="button"
                            className="telem-exp"
                            aria-expanded={open}
                            aria-label={open ? "Collapse power shelves" : "Expand power shelves"}
                            onClick={(e) => toggleOpen(row.key, e)}
                          >
                            {open ? "▾" : "▸"}
                          </button>
                          {slot}
                          <small title={row.rack.label}>{row.rack.label}</small>
                        </td>
                        <td title={host}>{host}</td>
                        <td data-status={st}>
                          <span className="telem-reading">
                            <span>{live?.power?.pdb_model || live?.power?.pdb || "—"}</span>
                            <Stamp ts={live?.power?.read_at} />
                          </span>
                        </td>
                        <td data-status={st}>
                          {live?.cbc?.total ? `${live.cbc.ok ?? 0}/${live.cbc.total} CBC` : "—"}
                        </td>
                      </tr>
                    );
                    if (!open) return [head];
                    if (!shelves.length) {
                      return [
                        head,
                        <tr key={`${row.key}:empty`} className="telem-sub">
                          <td colSpan={4}>No power shelf telemetry.</td>
                        </tr>,
                      ];
                    }
                    return [
                      head,
                      <tr key={`${row.key}:subh`} className="telem-sub telem-sub-head">
                        <td>Shelf</td>
                        <td>Model</td>
                        <td>State</td>
                        <td>Health</td>
                      </tr>,
                      ...shelves.map((s) => (
                        <tr key={`${row.key}:${s.id}`} className="telem-sub" onClick={() => pick(row)}>
                          <td>{s.label}</td>
                          <td>{s.model}</td>
                          <td>{s.power_state}</td>
                          <td data-status={s.health}>{s.health === "ok" ? "OK" : s.health}</td>
                        </tr>
                      )),
                    ];
                  })
                : nodes.map((row) => {
                    const live = liveForIp(health, row.bmcIp);
                    const st = live?.status || "unknown";
                    const slot = `n${String(row.index).padStart(2, "0")}`;
                    const host = row.hostname || row.rack.label;
                    let c2 = row.bmcIp;
                    let c3 = st === "ok" ? "OK" : live?.error ? "Unreachable" : st;
                    let s3 = st;
                    let readAt: number | null | undefined = undefined;
                    if (kind === "leak") {
                      c2 = leakLabel(live);
                      c3 = (live?.leak?.detectors || []).map((d) => d.detector_state || d.status).filter(Boolean).join(", ") || "—";
                      s3 = live?.leak?.status || st;
                      readAt = live?.leak?.read_at;
                    } else if (kind === "system") {
                      c2 = live?.system?.power_state || "—";
                      c3 = live?.system?.model || live?.product || "—";
                      s3 = live?.system?.status || st;
                      readAt = live?.system?.read_at;
                    } else if (kind === "psu") {
                      c2 = fmtW(live?.power?.watts);
                      c3 = live?.power?.psu_count ? `${live.power.psu_count} PSU` : "Chassis HSC";
                      s3 = live?.power?.status || st;
                      readAt = live?.power?.read_at;
                    }
                    return (
                      <tr key={row.key} onClick={() => pick(row)}>
                        <td>
                          {slot}
                          <small title={row.rack.label}>{row.rack.label}</small>
                        </td>
                        <td title={host}>{host}</td>
                        <td data-status={kind === "compute" ? undefined : s3}>
                          <span className="telem-reading">
                            <span>{c2}</span>
                            <Stamp ts={readAt} />
                          </span>
                        </td>
                        <td data-status={s3}>{c3}</td>
                      </tr>
                    );
                  })}
          </tbody>
        </table>
      )}
    </aside>
  );
}

function Gauge({
  title,
  pct,
  value,
  used,
  total,
  detail,
}: {
  title: string;
  pct: number;
  value: string;
  used: string;
  total: string;
  detail?: string;
}) {
  const r = 42;
  const c = Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const dash = (clamped / 100) * c;
  return (
    <article className="gauge">
      <h2>{title}</h2>
      <div className="gauge-arc">
        <svg viewBox="0 0 120 74" aria-hidden>
          <path
            d="M16 66 A 44 44 0 0 1 104 66"
            fill="none"
            className="gauge-track"
            strokeWidth="8"
            strokeLinecap="butt"
          />
          <path
            d="M16 66 A 44 44 0 0 1 104 66"
            fill="none"
            className="gauge-used"
            strokeWidth="8"
            strokeDasharray={`${dash} ${c}`}
            strokeLinecap="butt"
          />
        </svg>
        <strong data-wide={value.length > 5 ? "true" : undefined}>{value}</strong>
      </div>
      <div className="gauge-foot">
        <div>
          <span>Used</span>
          <b>{used}</b>
        </div>
        <div>
          <span>Total</span>
          <b>{total}</b>
        </div>
      </div>
      {detail && <p className="gauge-detail">{detail}</p>}
    </article>
  );
}

function axisRate(v: number) {
  if (v >= 1000) return `${(v / 1000).toFixed(1)}T`;
  if (v >= 10) return `${v.toFixed(0)}G`;
  if (v >= 1) return `${v.toFixed(1)}G`;
  return `${(v * 1000).toFixed(0)}M`;
}

function axisTime(ts: number, spanSec: number) {
  const d = new Date(ts * 1000);
  if (spanSec >= 20 * 3600) {
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function tickTransform(y: number) {
  if (y <= 0) return "none";
  if (y >= 100) return "translateY(-100%)";
  return "translateY(-50%)";
}

function toLocalInput(ts: number) {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fromLocalInput(s: string) {
  const t = new Date(s).getTime();
  return Number.isFinite(t) ? t / 1000 : NaN;
}

function TimeChart({
  series,
  mode,
  label,
  field = "power_kw",
}: {
  series: ClusterMetrics["series"];
  mode: "net" | "disk" | "kw";
  field?: "power_kw" | "gpu_kw";
  label: string;
}) {
  const W = 600;
  const H = 120;
  const x = (i: number) => (i / Math.max(series.length - 1, 1)) * W;
  const spanSec = series.length > 1 ? series[series.length - 1].t - series[0].t : 300;
  const xLabels = [
    series[0] ? axisTime(series[0].t, spanSec) : "",
    series[Math.floor(series.length / 2)] ? axisTime(series[Math.floor(series.length / 2)].t, spanSec) : "",
    series.at(-1) ? axisTime(series[series.length - 1].t, spanSec) : "",
  ];

  if (mode === "kw") {
    const values = series.map((p) => Number(field === "gpu_kw" ? p.gpu_kw : p.power_kw) || 0);
    const peak = Math.max(1, ...values);
    const y = (v: number) => H - (v / peak) * (H - 4);
    const usedLine = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const usedArea = `0,${H} ${usedLine} ${W},${H}`;
    const ticks = [
      { y: 0, text: formatRackKw(peak) },
      { y: 50, text: formatRackKw(peak / 2) },
      { y: 100, text: "0" },
    ];
    return (
      <div className="chart-plot">
        <div className="chart-y" aria-hidden>
          {ticks.map((t) => (
            <span key={t.y} style={{ top: `${t.y}%`, transform: tickTransform(t.y) }}>
              {t.text}
            </span>
          ))}
        </div>
        <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="net-grid" />
          <polygon points={usedArea} className="net-fill-tx" />
          <polyline points={usedLine} className="net-line-tx" />
        </svg>
        <div className="chart-x">
          {xLabels.map((t, i) => (
            <span key={`${i}-${t}`}>{t}</span>
          ))}
        </div>
      </div>
    );
  }

  if (mode === "net") {
    const peak = Math.max(1, ...series.map((p) => Math.max(p.tx_gbps, p.rx_gbps)));
    const mid = H / 2;
    const yTx = (v: number) => mid - (v / peak) * (mid - 2);
    const yRx = (v: number) => mid + (v / peak) * (mid - 2);
    const txLine = series.map((p, i) => `${x(i).toFixed(1)},${yTx(p.tx_gbps).toFixed(1)}`).join(" ");
    const rxLine = series.map((p, i) => `${x(i).toFixed(1)},${yRx(p.rx_gbps).toFixed(1)}`).join(" ");
    const txArea = `0,${mid} ${txLine} ${W},${mid}`;
    const rxArea = `0,${mid} ${rxLine} ${W},${mid}`;
    const ticks = [
      { y: 0, text: `+${axisRate(peak)}` },
      { y: 50, text: "0" },
      { y: 100, text: `−${axisRate(peak)}` },
    ];
    return (
      <div className="chart-plot">
        <div className="chart-y" aria-hidden>
          {ticks.map((t) => (
            <span key={t.y} style={{ top: `${t.y}%`, transform: tickTransform(t.y) }}>
              {t.text}
            </span>
          ))}
        </div>
        <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          <line x1="0" x2={W} y1={mid} y2={mid} className="net-grid" />
          <line x1="0" x2={W} y1="0" y2="0" className="net-grid" />
          <line x1="0" x2={W} y1={H} y2={H} className="net-grid" />
          <polygon points={txArea} className="net-fill-tx" />
          <polygon points={rxArea} className="net-fill-rx" />
          <polyline points={txLine} className="net-line-tx" />
          <polyline points={rxLine} className="net-line-rx" />
        </svg>
        <div className="chart-x">
          {xLabels.map((t, i) => (
            <span key={`${i}-${t}`}>{t}</span>
          ))}
        </div>
      </div>
    );
  }

  const y = (v: number) => H - (v / 100) * H;
  const usedLine = series.map((p, i) => `${x(i).toFixed(1)},${y(p.disk_pct).toFixed(1)}`).join(" ");
  const usedArea = `0,${H} ${usedLine} ${W},${H}`;
  const ticks = [
    { y: 0, text: "100%" },
    { y: 50, text: "50%" },
    { y: 100, text: "0%" },
  ];
  return (
    <div className="chart-plot">
      <div className="chart-y" aria-hidden>
        {ticks.map((t) => (
          <span key={t.y} style={{ top: `${t.y}%`, transform: tickTransform(t.y) }}>
            {t.text}
          </span>
        ))}
      </div>
      <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="net-grid" />
        <polygon points={usedArea} className="net-fill-tx" />
        <polyline points={usedLine} className="net-line-tx" />
      </svg>
      <div className="chart-x">
        {xLabels.map((t, i) => (
          <span key={`${i}-${t}`}>{t}</span>
        ))}
      </div>
    </div>
  );
}

function ScalarChart({
  points,
  windowSec,
  label,
  format,
  empty,
}: {
  points: { t: number; v: number | null | undefined }[];
  windowSec: number;
  label: string;
  format: (v: number) => string;
  empty: string;
}) {
  const usable = points.filter((p): p is { t: number; v: number } => p.v != null && Number.isFinite(p.v));
  if (!usable.length) return <p className="widget-empty">{empty}</p>;
  const W = 600;
  const H = 120;
  const span = telemDrawSpan(windowSec, usable.map((p) => p.t));
  const end = Math.max(...usable.map((p) => p.t));
  const start = end - span;
  const x = (t: number) => ((t - start) / span) * W;
  const peak = Math.max(1e-6, ...usable.map((p) => p.v));
  const y = (v: number) => H - (v / peak) * (H - 4);
  const draw =
    usable.length === 1
      ? [
          { t: usable[0].t - span * 0.2, v: usable[0].v },
          { t: usable[0].t, v: usable[0].v },
        ]
      : usable;
  const usedLine = draw.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const x0 = x(draw[0].t).toFixed(1);
  const x1 = x(draw[draw.length - 1].t).toFixed(1);
  const usedArea = `${x0},${H} ${usedLine} ${x1},${H}`;
  const ticks = [
    { y: 0, text: format(peak) },
    { y: 50, text: format(peak / 2) },
    { y: 100, text: format(0) },
  ];
  const xLabels = [start, start + span / 2, end];
  return (
    <div className="chart-plot">
      <div className="chart-y" aria-hidden>
        {ticks.map((t) => (
          <span key={t.y} style={{ top: `${t.y}%`, transform: tickTransform(t.y) }}>
            {t.text}
          </span>
        ))}
      </div>
      <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="net-grid" />
        <polygon points={usedArea} className="net-fill-tx" />
        <polyline points={usedLine} className="net-line-tx" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="chart-x">
        {xLabels.map((t, i) => (
          <span key={`${i}-${t}`}>{axisTime(t, span)}</span>
        ))}
      </div>
    </div>
  );
}

const STATUS_RANK: Record<string, number> = { ok: 0, warning: 1, critical: 2 };

type StatusField = "leak" | "temperature" | "system" | "power_shelf" | "psu" | "fans";

type StatusPoint = {
  t: number;
  leak?: string | null;
  temperature?: string | null;
  system?: string | null;
  power_shelf?: string | null;
  psu?: string | null;
  fans?: string | null;
};

function latestStatusTime(points: StatusPoint[] | undefined, field: StatusField): number | null {
  if (!points?.length) return null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (STATUS_RANK[String(points[i][field] || "")] != null) return points[i].t;
  }
  return null;
}

function StatusChart({
  points,
  field,
  windowSec,
  label,
}: {
  points: StatusPoint[];
  field: StatusField;
  windowSec: number;
  label: string;
}) {
  const samples = points
    .map((point) => ({ t: point.t, status: String(point[field] || "") }))
    .filter((point) => STATUS_RANK[point.status] != null)
    .sort((a, b) => a.t - b.t);
  if (!samples.length) return <p className="widget-empty">Collecting {label.toLowerCase()} history</p>;
  const W = 600;
  const H = 120;
  // The axis is the selected range, not the span of the samples. A leak that
  // stays critical is one full-width line; a new sample of the same status
  // does not shorten it or slide the older steps.
  const span = Math.max(windowSec, 1);
  const end = samples[samples.length - 1].t;
  const start = end - span;
  const x = (t: number) => ((t - start) / span) * W;
  const y = (rank: number) => H - 10 - (rank / 2) * (H - 20);
  const changes: { t: number; status: string }[] = [];
  for (const sample of samples) {
    const prev = changes[changes.length - 1];
    if (!prev || prev.status !== sample.status) changes.push(sample);
  }
  let carry = changes[0].status;
  const interior: { t: number; status: string }[] = [];
  for (const change of changes) {
    if (change.t <= start) {
      carry = change.status;
      continue;
    }
    const held = interior.length ? interior[interior.length - 1].status : carry;
    if (change.status === held) continue;
    interior.push(change.t >= end ? { t: end, status: change.status } : change);
  }
  const knots = [{ t: start, status: carry }, ...interior];
  if (knots[knots.length - 1].t < end) knots.push({ t: end, status: knots[knots.length - 1].status });
  const segs: { status: string; pts: { t: number; rank: number }[] }[] = [];
  for (let i = 0; i < knots.length - 1; i += 1) {
    const from = knots[i];
    const to = knots[i + 1];
    segs.push({
      status: from.status,
      pts: [
        { t: from.t, rank: STATUS_RANK[from.status] },
        { t: to.t, rank: STATUS_RANK[from.status] },
      ],
    });
    if (to.status !== from.status) {
      segs.push({
        status: to.status,
        pts: [
          { t: to.t, rank: STATUS_RANK[from.status] },
          { t: to.t, rank: STATUS_RANK[to.status] },
        ],
      });
    }
  }
  const ticks = [
    { y: 0, text: "Critical" },
    { y: 50, text: "Warn" },
    { y: 100, text: "OK" },
  ];
  return (
    <div className="chart-plot">
      <div className="chart-y" aria-hidden>
        {ticks.map((tick) => (
          <span key={tick.y} style={{ top: `${tick.y}%`, transform: tickTransform(tick.y) }}>
            {tick.text}
          </span>
        ))}
      </div>
      <svg className="net-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label} status`}>
        <line x1="0" x2={W} y1={y(1)} y2={y(1)} className="net-grid" />
        {segs.map((seg, index) => (
          <polyline
            key={`${seg.status}-${index}`}
            points={seg.pts.map((point) => `${x(point.t).toFixed(1)},${y(point.rank).toFixed(1)}`).join(" ")}
            fill="none"
            className="status-line"
            data-status={seg.status}
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="chart-x">
        {[start, start + span / 2, end].map((stamp, index) => (
          <span key={`${index}-${stamp}`}>{axisTime(stamp, span)}</span>
        ))}
      </div>
    </div>
  );
}

type ClusterAlert = { id: "leak" | "power" | "gpu"; title: string; detail: string };

function overviewAlerts(
  data: ClusterMetrics | null,
  health: ClusterHealth | null,
  power: PowerLimiterData | null,
): ClusterAlert[] {
  if (!data || data.source !== "inventory") return [];
  const alerts: ClusterAlert[] = [];
  const leakN = Number(health?.leak?.counts?.leak ?? 0);
  const leakStatus = String(health?.leak?.status ?? "");
  if (leakN > 0 || leakStatus === "critical" || leakStatus === "leak") {
    alerts.push({
      id: "leak",
      title: "Leak",
      detail: leakN > 0 ? `${leakN} detector${leakN === 1 ? "" : "s"} reporting a leak` : "A leak is reported",
    });
  }
  const totalKw = power?.total_budget_kw ?? data.now.total_power_kw ?? 0;
  const availableKw = data.now.available_kw ?? 0;
  if (totalKw > 0 && availableKw < totalKw * 0.05) {
    alerts.push({
      id: "power",
      title: "Low available power",
      detail: `${formatRackKw(Math.max(0, availableKw))} left, under 5% of ${formatRackKw(totalKw)}`,
    });
  }
  const gpuLeft = data.now.gpu_left_kw;
  if (typeof gpuLeft === "number" && gpuLeft <= 0) {
    alerts.push({
      id: "gpu",
      title: "No GPU cap left",
      detail: "GPU cap left is 0",
    });
  }
  return alerts;
}

function ClusterAlertBell({ alerts, onLeak }: { alerts: ClusterAlert[]; onLeak: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  const n = alerts.length;
  return (
    <div className="alert-bell" ref={rootRef}>
      <button
        type="button"
        className="alert-bell-btn"
        data-on={n > 0 ? "true" : undefined}
        aria-label={n > 0 ? `${n} cluster alerts` : "No cluster alerts"}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path
            fill="currentColor"
            d="M12 3a5 5 0 0 0-5 5v2.1c0 .7-.2 1.3-.6 1.9L5 14.2V16h14v-1.8l-1.4-2.2c-.4-.6-.6-1.2-.6-1.9V8a5 5 0 0 0-5-5zm0 18a2.4 2.4 0 0 0 2.3-1.6h-4.6A2.4 2.4 0 0 0 12 21z"
          />
        </svg>
        {n > 0 ? <i className="alert-bell-badge">{n}</i> : null}
      </button>
      {open ? (
        <div className="alert-bell-panel" role="menu">
          {n === 0 ? (
            <p>No alerts</p>
          ) : (
            alerts.map((alert) => (
              <button
                key={alert.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  if (alert.id === "leak") onLeak();
                  setOpen(false);
                }}
              >
                <b>{alert.title}</b>
                <span>{alert.detail}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

const RANGE_OPTS = [
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "custom", label: "Custom" },
] as const;

type RangeId = (typeof RANGE_OPTS)[number]["id"];

const RANGE_LABEL: Record<string, string> = {
  "5m": "Last 5 min",
  "15m": "Last 15 min",
  "1h": "Last 1 hour",
  "6h": "Last 6 hours",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
};

const TELEM_RANGES = [
  { id: "1d", label: "1D", seconds: 86400 },
  { id: "3d", label: "3D", seconds: 3 * 86400 },
  { id: "1w", label: "1W", seconds: 7 * 86400 },
] as const;

type TelemRange = (typeof TELEM_RANGES)[number]["id"];

const TELEM_LABEL: Record<TelemRange, string> = {
  "1d": "Last 1 day",
  "3d": "Last 3 days",
  "1w": "Last 1 week",
};

const MIN_TELEM_SPAN = 15 * 60;

function telemDrawSpan(windowSec: number, times: number[]): number {
  const selected = Math.max(windowSec, 1);
  if (!times.length) return selected;
  const dataSpan = Math.max(...times) - Math.min(...times);
  // A full 1D axis hides a few minutes of samples in the last pixels.
  if (dataSpan >= selected * 0.98) return selected;
  return Math.min(selected, Math.max(dataSpan * 1.15, MIN_TELEM_SPAN));
}

function telemCaption(range: TelemRange, times: number[]): string {
  const selected = TELEM_RANGES.find((opt) => opt.id === range)?.seconds ?? 86400;
  const span = telemDrawSpan(selected, times);
  if (span >= selected * 0.98) return TELEM_LABEL[range];
  if (span < 90 * 60) return `Last ${Math.max(1, Math.round(span / 60))} min`;
  if (span < 36 * 3600) {
    const hours = span / 3600;
    const text = hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : String(Math.round(hours));
    return `Last ${text} h`;
  }
  const days = span / 86400;
  const text = days < 10 ? days.toFixed(1).replace(/\.0$/, "") : String(Math.round(days));
  return `Last ${text} d`;
}

// Wait this long after a response before the next pull. A fast API must not
// repaint the dashboard in a tight loop.
const CARD_POLL_MIN_MS = 2000;
const CHART_POLL_MIN_MS = 4000;

export function OverviewDash() {
  const [data, setData] = useState<ClusterMetrics | null>(null);
  const [health, setHealth] = useState<ClusterHealth | null>(null);
  const [power, setPower] = useState<PowerLimiterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeId>("5m");
  const [telemRange, setTelemRange] = useState<TelemRange>("1d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [picked, setPicked] = useState<PickedNode | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [nodeLive, setNodeLive] = useState<ClusterHealthNode | null>(null);
  const [inv, setInv] = useState<MaxLpsInvRack[]>([]);
  const [telem, setTelem] = useState<TelemKind | null>(null);
  const [nodeHist, setNodeHist] = useState<NodeHist[]>([]);
  const [bellHost, setBellHost] = useState<HTMLElement | null>(null);
  const telemRef = useRef(telem);
  const pickedRef = useRef(picked);
  telemRef.current = telem;
  pickedRef.current = picked;

  useEffect(() => {
    let cancelled = false;
    let cardsBusy = false;
    let chartBusy = false;
    let cardsTimer = 0;
    let chartTimer = 0;
    const detailOpen = () => Boolean(telemRef.current || pickedRef.current);
    const paramsFor = (cards: boolean) => {
      if (range === "custom") {
        const from_ts = fromLocalInput(customFrom);
        const to_ts = fromLocalInput(customTo);
        if (!Number.isFinite(from_ts) || !Number.isFinite(to_ts) || to_ts <= from_ts) return null;
        return { from_ts, to_ts, cards, telem: telemRange };
      }
      return { range, cards, telem: telemRange };
    };
    const loadCards = () => {
      if (cancelled || cardsBusy) return Promise.resolve();
      const params = paramsFor(true);
      if (!params) return Promise.resolve();
      cardsBusy = true;
      const jobs: Promise<unknown>[] = [
        api
          .clusterMetrics(params)
          .then((d) => {
            if (cancelled) return;
            const stamp = cardStamp(d);
            if (stamp === seenCards) return;
            seenCards = stamp;
            setData((prev) => ({
              ...d,
              series: d.series?.length ? d.series : (prev?.series ?? []),
              telemetry: d.telemetry?.length ? d.telemetry : (prev?.telemetry ?? []),
            }));
            if (d.health && !detailOpen()) setHealth(d.health);
          })
          .catch((err) => {
            if (!cancelled) setError(err instanceof Error ? err.message : "Metrics failed");
          }),
        api
          .clusterPower()
          .then((d) => {
            if (cancelled) return;
            const stamp = powerStamp(d);
            if (stamp === seenPower) return;
            seenPower = stamp;
            setPower(d);
          })
          .catch(() => {
            /* limiter is additive; metrics still render */
          }),
      ];
      if (detailOpen()) {
        jobs.push(
          api
            .clusterHealth(false)
            .then((d) => {
              if (!cancelled) setHealth(d);
            })
            .catch(() => {
              /* keep the card snapshot */
            }),
        );
      }
      return Promise.all(jobs).finally(() => {
        cardsBusy = false;
      });
    };
    const cardStamp = (d: ClusterMetrics) => {
      const n = d.now;
      const h = d.health;
      const last = d.series?.[d.series.length - 1];
      return [
        d.series?.length ?? 0,
        last?.t ?? 0,
        Math.round(n.power_kw * 10),
        Math.round(n.gpu_pct),
        Math.round((n.gpu_kw ?? 0) * 10),
        Math.round(n.cpu_pct),
        h?.sampled_at ?? 0,
        h?.leak?.status,
        h?.leak?.counts?.leak ?? "",
        h?.temperature?.status,
        h?.temperature?.celsius ?? "",
        h?.system?.value ?? "",
        h?.power_shelf?.status,
        h?.psu?.value ?? "",
        h?.fans?.value ?? "",
        h?.node_count ?? 0,
      ].join("|");
    };
    const chartStamp = (d: ClusterMetrics) => {
      const last = d.series?.[d.series.length - 1];
      const telem = d.telemetry;
      const tail = telem?.[telem.length - 1];
      return `${d.series?.length ?? 0}:${last?.t ?? 0}:${telem?.length ?? 0}:${tail?.t ?? ""}`;
    };
    const powerStamp = (d: PowerLimiterData) => {
      const racks = (d.racks ?? []).map((rack) => `${rack.id}:${Math.round((rack.consumed_kw ?? 0) * 10)}`).join(",");
      return `${d.mode}:${Math.round(d.budget_kw * 10)}:${d.racks_on ?? ""}:${Math.round((d.envelope_kw ?? 0) * 10)}:${d.threshold_pct ?? d.stay_under_pct ?? ""}:${racks}`;
    };
    let seenCards = "";
    let seenChart = "";
    let seenPower = "";
    const loadChart = () => {
      if (cancelled || chartBusy) return Promise.resolve();
      const params = paramsFor(false);
      if (!params) return Promise.resolve();
      chartBusy = true;
      return api
        .clusterMetrics(params)
        .then((d) => {
          if (cancelled) return;
          const stamp = chartStamp(d);
          if (stamp === seenChart) return;
          seenChart = stamp;
          setData((prev) => ({
            ...d,
            series: d.series?.length ? d.series : (prev?.series ?? []),
            telemetry: d.telemetry ?? [],
          }));
        })
        .catch(() => {
          /* the card poll reports the error */
        })
        .finally(() => {
          chartBusy = false;
        });
    };
    const loadInv = () => {
      api
        .maxlpsInventory()
        .then((d) => {
          if (!cancelled) setInv(d.racks ?? []);
        })
        .catch(() => {
          /* list panel uses health nodes if inventory is empty */
        });
    };
    const arm = (fn: () => Promise<unknown>, minGap: number, slot: "cards" | "chart") => {
      if (cancelled) return;
      const run = typeof document !== "undefined" && document.visibilityState === "hidden" ? Promise.resolve() : fn();
      run.finally(() => {
        if (cancelled) return;
        const id = window.setTimeout(() => arm(fn, minGap, slot), minGap);
        if (slot === "cards") cardsTimer = id;
        else chartTimer = id;
      });
    };
    arm(loadCards, CARD_POLL_MIN_MS, "cards");
    arm(loadChart, CHART_POLL_MIN_MS, "chart");
    loadInv();
    const onRefresh = () => {
      loadCards();
      loadChart();
      loadInv();
    };
    window.addEventListener("l12-refresh", onRefresh);
    return () => {
      cancelled = true;
      window.clearTimeout(cardsTimer);
      window.clearTimeout(chartTimer);
      window.removeEventListener("l12-refresh", onRefresh);
    };
  }, [range, customFrom, customTo, telemRange]);

  useEffect(() => {
    if (telem !== "temperature" && telem !== "psu") return;
    let cancelled = false;
    let busy = false;
    let timer = 0;
    const pull = () => {
      if (cancelled || busy) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        timer = window.setTimeout(pull, 2000);
        return;
      }
      busy = true;
      const t0 = performance.now();
      api
        .clusterHealthHistory(telemRange)
        .then((row) => {
          if (!cancelled) setNodeHist(row.nodes ?? []);
        })
        .catch(() => {
          /* keep the last node history */
        })
        .finally(() => {
          busy = false;
          if (cancelled) return;
          timer = window.setTimeout(pull, Math.max(0, 2000 - (performance.now() - t0)));
        });
    };
    pull();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [telem, telemRange]);

  useEffect(() => {
    setBellHost(document.getElementById("cluster-alert-bell"));
  }, []);

  useEffect(() => {
    if (!picked) {
      setNodeLive(null);
      return;
    }
    const fromSnap = picked.bmcIp
      ? (health?.nodes?.find((n) => n.bmc_ip === picked.bmcIp) ?? null)
      : null;
    if (fromSnap) setNodeLive(fromSnap);
    else if (!picked.bmcIp) setNodeLive(null);
  }, [health, picked]);

  useEffect(() => {
    if (!picked?.bmcIp) return;
    let cancelled = false;
    api
      .clusterHealthNode(picked.bmcIp)
      .then((d) => {
        if (!cancelled) setNodeLive(d);
      })
      .catch(() => {
        /* keep snapshot */
      });
    return () => {
      cancelled = true;
    };
  }, [picked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (consoleOpen) {
        setConsoleOpen(false);
        return;
      }
      if (picked) {
        setConsoleOpen(false);
        setPicked(null);
        return;
      }
      if (telem) setTelem(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked, telem, consoleOpen]);

  const alerts = overviewAlerts(data, health, power);
  const bell =
    bellHost != null
      ? createPortal(<ClusterAlertBell alerts={alerts} onLeak={() => toggleTelem("leak")} />, bellHost)
      : null;

  const toggleTelem = (kind: TelemKind) => {
    setConsoleOpen(false);
    setPicked(null);
    setTelem((cur) => (cur === kind ? null : kind));
  };

  const pickNode = (node: PickedNode) => {
    const rack = inv.find((r) => r.id === node.rackId);
    const slot = rack?.nodes?.find((n) => n.index === node.index);
    setPicked({
      ...node,
      osIp: node.osIp || slot?.os_ip || null,
      hostname: node.hostname || slot?.hostname || node.hostname,
      serial: node.serial || slot?.serial || null,
      bmcIp: node.bmcIp || slot?.bmc_ip || node.bmcIp,
      bmcUser: node.bmcUser || slot?.bmc_user || null,
      bmcPassword: node.bmcPassword || slot?.bmc_password || null,
      osUser: node.osUser || slot?.os_username || null,
      osPassword: node.osPassword || slot?.os_password || null,
    });
  };

  const closeOverlays = () => {
    setTelem(null);
    setConsoleOpen(false);
    setPicked(null);
  };

  const last = data?.series.at(-1);
  const windowLabel = useMemo(() => {
    if (range === "custom" && customFrom && customTo) {
      const a = fromLocalInput(customFrom);
      const b = fromLocalInput(customTo);
      if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
        return `${axisTime(a, b - a)} – ${axisTime(b, b - a)}`;
      }
    }
    return RANGE_LABEL[range] ?? "Last 5 min";
  }, [range, customFrom, customTo]);

  if (error && !data) {
    return (
      <>
        {bell}
        <section className="overview-dash" data-mona="overview">
          <HealthSummary health={health} />
          <p className="cluster-error">{error}</p>
        </section>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {bell}
        <section className="overview-dash" data-mona="overview">
          <HealthSummary health={null} />
          <p className="widget-empty">Loading telemetry…</p>
        </section>
      </>
    );
  }

  const registered = data.source === "inventory";
  const sensors = data.sensors ?? {};
  const racks = data.size.racks;
  const racksOn = data.size.racks_on ?? 0;
  const gpusPerNode = data.size.gpus_per_node ?? 4;
  const compute = data.size.compute_nodes ?? 0;
  const computeOn = healthNodesUp(inv, health) ?? data.size.compute_on ?? 0;
  const livePowerKw = registered ? (data.now.power_kw ?? 0) : 0;
  const powerLive = registered && (Boolean(sensors.power) || livePowerKw > 0);
  const gpuLive = registered ? data.gpu_used : 0;
  const gpuKw = registered ? (data.now.gpu_kw ?? 0) : 0;
  const gpuWattsLive = registered && gpuKw > 0;
  const gpuTdpKw = data.now.gpu_tdp_kw ?? 0;
  const gpuPct = registered ? (data.now.gpu_pct ?? 0) : 0;
  const envelopeKw = data.now.envelope_kw ?? 0;
  const availableKw = data.now.available_kw ?? (envelopeKw - livePowerKw);
  const overheadKw = Math.max(0, livePowerKw - gpuKw);
  const nameplateKw = data.size.nameplate_kw;
  const thresholdPct = power?.threshold_pct ?? power?.stay_under_pct ?? 80;
  const dash = "—";
  const showN = (n: number) => (registered ? n.toLocaleString() : dash);
  const showKw = (kw: number, live: boolean) => (live ? formatRackKw(kw) : dash);

  return (
    <>
    {bell}
    <section
      className="overview-dash"
      data-mona="overview"
      onPointerDownCapture={(e) => {
        if (!telem && !picked) return;
        const el = e.target as HTMLElement;
        if (el.closest(".telem-list, .node-telem-panel, .node-console, .gb300-node-hit, .pod-node, .pod-node-pick, .pod-rack, .pod-summary")) return;
        if (el.closest(".summary-strip button, .net-panel[data-detail]")) return;
        closeOverlays();
        e.stopPropagation();
      }}
    >
      <div className="summary-strip">
        <button type="button" data-open={telem === "racks" ? "true" : undefined} aria-pressed={telem === "racks"} aria-label="Racks" onClick={() => toggleTelem("racks")}>
          <span>Racks</span>
          <b>{registered ? `${racksOn.toLocaleString()} / ${racks.toLocaleString()}` : dash}</b>
          <small>{registered ? `${racksOn.toLocaleString()} live of ${racks.toLocaleString()} · ${showKw(livePowerKw, powerLive)} shelf` : "Register a rack"}</small>
        </button>
        <button type="button" data-open={telem === "compute" ? "true" : undefined} aria-pressed={telem === "compute"} aria-label="Compute nodes" onClick={() => toggleTelem("compute")}>
          <span>Compute nodes</span>
          <b>{registered ? `${computeOn.toLocaleString()} / ${compute.toLocaleString()}` : dash}</b>
          <small>
            {registered
              ? `${computeOn.toLocaleString()} alive of ${compute.toLocaleString()} · ${gpusPerNode} GPU / node`
              : "BMC IP on a node slot"}
          </small>
        </button>
        <div>
          <span>GPU draw</span>
          <b>{showKw(gpuKw, gpuWattsLive)}</b>
          <small>
            {registered
              ? `${gpuLive.toLocaleString()} live of ${data.size.gpus.toLocaleString()} · ${gpuTdpKw > 0 ? formatRackKw(gpuTdpKw) : dash} TDP`
              : dash}
          </small>
        </div>
        <div>
          <span>GPUs</span>
          <b>{registered ? `${gpuLive.toLocaleString()} / ${data.size.gpus.toLocaleString()}` : dash}</b>
          <small>{registered ? `${gpuLive.toLocaleString()} live of ${data.size.gpus.toLocaleString()} · ${showKw(gpuKw, gpuWattsLive)}` : dash}</small>
        </div>
        <div>
          <span>Available</span>
          <b>{registered && envelopeKw > 0 ? formatRackKw(availableKw) : dash}</b>
          <small>
            {registered && envelopeKw > 0
              ? `${thresholdPct.toFixed(0)}% envelope ${formatRackKw(envelopeKw)} − rack ${showKw(livePowerKw, powerLive)}`
              : dash}
          </small>
        </div>
        <div>
          <span>Rack power</span>
          <b>{showKw(livePowerKw, powerLive)}</b>
          <small>
            {powerLive
              ? `Overhead ${formatRackKw(overheadKw)} · ${data.now.power_pct.toFixed(0)}% of ${formatKw(nameplateKw)}`
              : registered
                ? "Waiting for BMC"
                : dash}
          </small>
        </div>
      </div>
      <HealthSummary health={registered ? health : null} open={telem} onOpen={toggleTelem} />
      <div className="gauge-row">
        <Gauge
          title="Cluster GPU"
          pct={registered ? gpuPct : 0}
          value={registered ? `${gpuPct.toFixed(1)}%` : dash}
          used={registered ? `${gpuLive.toLocaleString()} / ${data.size.gpus.toLocaleString()}` : dash}
          total={registered ? `${data.size.gpus.toLocaleString()} GPU` : dash}
          detail={registered ? `${gpuWattsLive ? "Redfish PowerWatts" : "No GPU watts"} · ${gpusPerNode} GPU / node` : "Register inventory"}
        />
        <Gauge
          title="GPU draw"
          pct={gpuWattsLive && gpuTdpKw > 0 ? (gpuKw / gpuTdpKw) * 100 : 0}
          value={showKw(gpuKw, gpuWattsLive)}
          used={showKw(gpuKw, gpuWattsLive)}
          total={registered && gpuTdpKw > 0 ? formatRackKw(gpuTdpKw) : dash}
          detail={registered ? `${gpuLive.toLocaleString()} GPU live · ${gpuTdpKw > 0 ? formatRackKw(gpuTdpKw) : dash} TDP` : dash}
        />
        <Gauge
          title="Available power"
          pct={registered && envelopeKw > 0 ? Math.max(0, (availableKw / envelopeKw) * 100) : 0}
          value={registered && envelopeKw > 0 ? formatRackKw(availableKw) : dash}
          used={registered && envelopeKw > 0 ? formatRackKw(Math.max(0, availableKw)) : dash}
          total={registered && envelopeKw > 0 ? formatRackKw(envelopeKw) : dash}
          detail={registered && envelopeKw > 0 ? `${formatRackKw(envelopeKw)} envelope − rack ${showKw(livePowerKw, powerLive)}` : dash}
        />
        <Gauge
          title="Total power"
          pct={powerLive ? data.now.power_pct : 0}
          value={showKw(livePowerKw, powerLive)}
          used={showKw(livePowerKw, powerLive)}
          total={registered && nameplateKw > 0 ? formatKw(nameplateKw) : dash}
          detail={
            powerLive
              ? `Chassis / PowerShelf · ${racks} registered rack${racks === 1 ? "" : "s"}`
              : registered
                ? "No live watt reading"
                : "No registered cluster"
          }
        />
      </div>
      <PodPowerBoard
        power={power}
        health={health}
        selectedKey={picked?.key ?? null}
        onSelectNode={pickNode}
        rackCharts={(rack, history) => {
          const rows = populatedNodes([rack], health);
          const ips = new Set(rows.map((row) => row.bmcIp));
          const mine = history.filter((node) => (node.bmc_ip && ips.has(node.bmc_ip)) || node.rack_id === rack.id);
          const hasHist = mine.some((node) => node.points.some((point) => point.temp_c != null));
          return (
            <>
              <TempAnalytics nodes={rows} health={health} />
              {hasHist ? (
                <NodeHistoryChart kind="temperature" nodes={mine} windowSec={86400} inv={[rack]} />
              ) : (
                <p className="telem-list-empty">Node temperature history is still collecting.</p>
              )}
            </>
          );
        }}
      />
      {telem ? (
        <TelemList
          kind={telem}
          health={registered ? health : null}
          inv={inv}
          power={power}
          history={nodeHist}
          historyWindow={TELEM_RANGES.find((opt) => opt.id === telemRange)?.seconds ?? 86400}
          series={data?.telemetry}
          onClose={() => setTelem(null)}
          onPick={pickNode}
        />
      ) : null}
      {picked && consoleOpen ? (
        <NodeConsole key={picked.key} picked={picked} onClose={() => setConsoleOpen(false)} />
      ) : null}
      {picked ? (
        <NodePanel
          picked={picked}
          live={nodeLive}
          consoleOpen={consoleOpen}
          onConsole={() => setConsoleOpen((open) => !open)}
          onClose={() => {
            setConsoleOpen(false);
            setPicked(null);
          }}
        />
      ) : null}
      <div className="chart-row">
        <div className="chart-controls">
        <div className="range-bar">
          <span>Range</span>
          {RANGE_OPTS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-active={range === opt.id}
              onClick={() => {
                if (opt.id === "custom" && range !== "custom") {
                  const end = Date.now() / 1000;
                  setCustomFrom(toLocalInput(end - 3600));
                  setCustomTo(toLocalInput(end));
                }
                setRange(opt.id);
              }}
            >
              {opt.label}
            </button>
          ))}
          {range === "custom" && (
            <div className="range-custom">
              <input
                type="datetime-local"
                aria-label="From"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
              <span>to</span>
              <input
                type="datetime-local"
                aria-label="To"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </div>
          )}
          <em>{windowLabel}</em>
        </div>
        <div className="range-bar">
          <span>History</span>
          {TELEM_RANGES.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-active={telemRange === opt.id}
              onClick={() => {
                setTelemRange(opt.id);
                setData((prev) => (prev ? { ...prev, telemetry: [] } : prev));
              }}
            >
              {opt.label}
            </button>
          ))}
          <em>{telemCaption(telemRange, (data.telemetry ?? []).map((p) => p.t))}</em>
        </div>
        </div>
        <article className="net-panel">
          <header>
            <h2>Rack power</h2>
            <span className="net-legend-inline">
              <i data-k="tx" /> Shelf {showKw(last?.power_kw ?? livePowerKw, powerLive)}
            </span>
          </header>
          {registered && last ? (
            <TimeChart series={data.series} mode="kw" field="power_kw" label="Rack power" />
          ) : (
            <p className="widget-empty">No registered cluster</p>
          )}
        </article>
        <article className="net-panel">
          <header>
            <h2>GPU draw</h2>
            <span className="net-legend-inline">
              <i data-k="tx" /> {showKw(last?.gpu_kw ?? gpuKw, gpuWattsLive)} Redfish
              <i data-k="rx" /> {registered ? `${gpuLive} GPU live` : dash}
            </span>
          </header>
          {registered && last ? (
            <TimeChart series={data.series} mode="kw" field="gpu_kw" label="GPU draw" />
          ) : (
            <p className="widget-empty">No registered cluster</p>
          )}
        </article>
        <article
          className="net-panel"
          data-detail="temperature"
          data-open={telem === "temperature" ? "true" : undefined}
          onClick={() => toggleTelem("temperature")}
        >
          <header>
            <h2>Temperature</h2>
            <span className="net-legend-inline">
              <i data-k="tx" /> hottest {registered ? fmtC(health?.temperature?.celsius) : dash}
              {registered ? (
                <em className="telem-stamp">{formatSampleTime(health?.temperature?.read_at ?? health?.sampled_at) || ""}</em>
              ) : null}
            </span>
          </header>
          {registered ? (
            <ScalarChart
              points={(data.telemetry ?? []).map((p) => ({ t: p.t, v: p.temp_c }))}
              windowSec={TELEM_RANGES.find((opt) => opt.id === telemRange)?.seconds ?? 86400}
              label="Temperature"
              format={(v) => fmtC(v)}
              empty="Waiting for temperature"
            />
          ) : (
            <p className="widget-empty">No registered cluster</p>
          )}
        </article>
        <article
          className="net-panel"
          data-detail="psu"
          data-open={telem === "psu" ? "true" : undefined}
          onClick={() => toggleTelem("psu")}
        >
          <header>
            <h2>PSU power</h2>
            <span className="net-legend-inline">
              <i data-k="tx" /> {registered ? fmtW(health?.psu?.watts) : dash}
              {registered ? (
                <em className="telem-stamp">{formatSampleTime(health?.psu?.read_at ?? health?.sampled_at) || ""}</em>
              ) : null}
            </span>
          </header>
          {registered ? (
            <ScalarChart
              points={(data.telemetry ?? []).map((p) => ({ t: p.t, v: p.psu_w }))}
              windowSec={TELEM_RANGES.find((opt) => opt.id === telemRange)?.seconds ?? 86400}
              label="PSU power"
              format={(v) => fmtW(v)}
              empty="Waiting for PSU power"
            />
          ) : (
            <p className="widget-empty">No registered cluster</p>
          )}
        </article>
      </div>
    </section>
    </>
  );
}

"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import { formatSampleTime, type ClusterHealthNode, type ClusterRack } from "@/lib/cluster";
import { matchArgusRack, nodesFromComponents, type FloorNode, type FwArgusRack } from "@/lib/firmware";

function parseNode(nodeId: string): { kind: "compute" | "switch"; slot: number } | null {
  const parts = nodeId.split(":");
  const slot = Number(parts.at(-1));
  const kind = parts.at(-2);
  if ((kind !== "compute" && kind !== "switch") || !Number.isInteger(slot) || slot < 0) return null;
  return { kind, slot };
}

function fmtC(value?: number | null) {
  return value == null || !Number.isFinite(value) ? null : `${Math.round(value)}°C`;
}

function fmtW(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(2)} kW` : `${Math.round(value)} W`;
}

export function FloorNodePanel({
  rack,
  nodeId,
  argusRacks,
  onClose,
}: {
  rack: ClusterRack;
  nodeId: string;
  argusRacks: FwArgusRack[];
  onClose: () => void;
}) {
  const parsed = parseNode(nodeId);
  const label = parsed ? `${parsed.kind === "switch" ? "SW" : "N"}${parsed.slot}` : "Tray";
  const [comp, setComp] = useState<FloorNode | null>(null);
  const [live, setLive] = useState<ClusterHealthNode | null>(null);
  const [note, setNote] = useState("Loading this slot…");
  const rackSig = argusRacks.map((row) => `${row.serial_number}:${row.name}`).join("|");

  useEffect(() => {
    let stop = false;
    setComp(null);
    setLive(null);
    setNote("Loading this slot…");
    const slot = parseNode(nodeId);
    if (!slot) {
      setNote("This tray has no slot id.");
      return;
    }
    const argus = matchArgusRack(rack, argusRacks);
    const detailP = argus
      ? api.firmwareRack(argus.serial_number, argus.name).catch(() => null)
      : Promise.resolve(null);
    detailP.then(async (detail) => {
      if (stop || !slot) return;
      const hit =
        nodesFromComponents(detail?.components || []).find((node) => node.kind === slot.kind && node.index === slot.slot) ||
        null;
      setComp(hit);
      const bmc = (hit?.bmcIp || "").trim();
      if (!argus) {
        setNote("This rack is not in the Argus inventory.");
        return;
      }
      if (!hit) {
        setNote("No inventory row for this slot.");
        return;
      }
      if (!bmc) {
        setNote("No BMC address on this slot.");
        return;
      }
      setNote("Reading live health…");
      try {
        const row = await api.clusterHealthNode(bmc);
        if (stop) return;
        setLive(row);
        setNote(row?.error || "");
      } catch (err) {
        if (stop) return;
        setNote(err instanceof Error ? err.message : "No live health for this BMC.");
      }
    });
    return () => {
      stop = true;
    };
  }, [rack.id, rack.name, rack.serial, nodeId, rackSig]);

  const th = live?.thermal;
  const hottest = fmtC(th?.hottest_c);
  const inlet = fmtC(th?.inlet_c);
  const exhaust = fmtC(th?.exhaust_c);
  const watts = fmtW(live?.power?.watts);
  const status = live?.status || "";
  const kindLabel = parsed?.kind === "switch" ? "NVSwitch" : "Compute";

  return (
    <aside className="rack-panel floor-node-panel" aria-label="Node info" onPointerDown={(event) => event.stopPropagation()}>
      <header className="rack-panel-head">
        <nav className="rack-panel-tabs">
          <button type="button" data-active="true">
            Node
          </button>
        </nav>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close node">
          ×
        </button>
      </header>
      <div className="rack-panel-title">
        <strong>{label}</strong>
        <span>
          {kindLabel} · slot {parsed?.slot ?? "—"} · {rack.name}
        </span>
        {status ? (
          <div className="rack-chips">
            <span className="chip" data-tone={status === "ok" ? "on" : status === "critical" ? "off" : "idle"}>
              {status === "ok" ? "OK" : status}
            </span>
            {live?.system?.power_state ? (
              <span className="chip" data-tone={String(live.system.power_state).toLowerCase() === "on" ? "on" : "off"}>
                {live.system.power_state}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <dl className="node-telem-dl">
        <div>
          <dt>BMC</dt>
          <dd>{comp?.bmcIp || "—"}</dd>
          {comp?.bmcMac ? <small>{comp.bmcMac}</small> : null}
        </div>
        <div>
          <dt>OS</dt>
          <dd>{comp?.osIp || "—"}</dd>
        </div>
        {live?.serial || live?.product || live?.system?.model ? (
          <div>
            <dt>System</dt>
            <dd>{live.system?.model || live.product || live.serial}</dd>
            {formatSampleTime(live.system?.read_at) ? <small className="telem-stamp">{formatSampleTime(live.system?.read_at)}</small> : null}
            {live.serial ? <small>{live.serial}</small> : null}
            {live.vendor ? <small>{live.vendor}</small> : null}
          </div>
        ) : null}
        {live?.leak?.status ? (
          <div>
            <dt>Leak</dt>
            <dd data-status={live.leak.status}>
              {live.leak.status === "ok" ? "Dry" : live.leak.status}
              {live.leak.total ? ` · ${live.leak.ok ?? 0}/${live.leak.total}` : ""}
            </dd>
            {formatSampleTime(live.leak.read_at) ? <small className="telem-stamp">{formatSampleTime(live.leak.read_at)}</small> : null}
          </div>
        ) : null}
        {hottest || inlet || exhaust ? (
          <div>
            <dt>Temperature</dt>
            <dd data-status={th?.status}>
              {hottest ? `${hottest}${th?.hottest ? ` · ${th.hottest}` : ""}` : "—"}
            </dd>
            {formatSampleTime(th?.read_at) ? <small className="telem-stamp">{formatSampleTime(th?.read_at)}</small> : null}
            {inlet || exhaust ? (
              <small>
                {inlet ? `Inlet ${inlet}` : ""}
                {inlet && exhaust ? " · " : ""}
                {exhaust ? `Exhaust ${exhaust}` : ""}
              </small>
            ) : null}
          </div>
        ) : null}
        {watts || live?.power?.status ? (
          <div>
            <dt>Power</dt>
            <dd data-status={live?.power?.status}>{watts || live?.power?.status}</dd>
            {formatSampleTime(live?.power?.read_at) ? <small className="telem-stamp">{formatSampleTime(live?.power?.read_at)}</small> : null}
            {live?.power?.psu_count ? <small>{live.power.psu_count} PSU</small> : null}
          </div>
        ) : null}
        {live?.fans?.status || live?.fans?.running != null ? (
          <div>
            <dt>Fans</dt>
            <dd data-status={live.fans?.status}>
              {live.fans?.running != null && live.fans?.count
                ? `${live.fans.running}/${live.fans.count} running`
                : live.fans?.status || "—"}
            </dd>
            {formatSampleTime(live.fans?.read_at) ? <small className="telem-stamp">{formatSampleTime(live.fans.read_at)}</small> : null}
          </div>
        ) : null}
      </dl>
      {note ? <p className="widget-empty">{note}</p> : null}
    </aside>
  );
}

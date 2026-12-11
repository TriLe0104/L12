"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { formatSimDraw, simFrame, type SimFault, type SimFrame, type SimJob, type SimPower } from "@/lib/hallSim";
import type { CatalogItem, Hall, PlacedRack, PxeServer } from "@/lib/planner";

type Spec = {
  halls: Hall[];
  racks: PlacedRack[];
  pxes: PxeServer[];
  items: CatalogItem[];
  power: SimPower;
  job: SimJob;
  fault: SimFault;
  coolingMet: boolean;
};

type Props = Spec & {
  bootGen: number;
  rate: 1 | 2 | 4;
  rateRef: RefObject<1 | 2 | 4>;
  simLive: RefObject<SimFrame | null>;
  onPower: (power: SimPower) => void;
  onBoot: () => void;
  onRate: (rate: 1 | 2 | 4) => void;
  onJob: (job: SimJob) => void;
  onFault: (fault: SimFault) => void;
};

function sameHud(prev: SimFrame, next: SimFrame) {
  return prev.mark === next.mark && prev.line === next.line;
}

export function PlannerSimHud({
  halls,
  racks,
  pxes,
  items,
  power,
  job,
  fault,
  coolingMet,
  bootGen,
  rate,
  rateRef,
  simLive,
  onPower,
  onBoot,
  onRate,
  onJob,
  onFault,
}: Props) {
  const specRef = useRef<Spec>({ halls, racks, pxes, items, power, job, fault, coolingMet });
  specRef.current = { halls, racks, pxes, items, power, job, fault, coolingMet };
  const elapsedRef = useRef(power === "run" ? 1_000_000 : 0);
  const [frame, setFrame] = useState<SimFrame>(() => {
    const first = simFrame({ halls, racks, pxes, items, power, job, fault, coolingMet, elapsedMs: elapsedRef.current });
    simLive.current = first;
    return first;
  });

  function publish(elapsedMs: number) {
    const spec = specRef.current;
    const next = simFrame({ ...spec, elapsedMs });
    simLive.current = next;
    setFrame((prev) => (sameHud(prev, next) ? prev : next));
  }

  useEffect(() => {
    if (power === "up") {
      publish(elapsedRef.current);
      return;
    }
    const elapsed = power === "run" ? 1_000_000 : 0;
    elapsedRef.current = elapsed;
    publish(elapsed);
    // publish reads the latest spec from the ref written during this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [power, job, fault, coolingMet, halls, racks, pxes, items]);

  useEffect(() => {
    if (power !== "up") return;
    elapsedRef.current = 0;
    let last = performance.now();
    publish(0);
    const id = window.setInterval(() => {
      const now = performance.now();
      elapsedRef.current += (now - last) * (rateRef.current || 1);
      last = now;
      publish(elapsedRef.current);
    }, 160);
    return () => window.clearInterval(id);
    // The clock restarts only when Boot is pressed again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [power, bootGen]);

  const live = frame;
  return (
    <div
      className="planner-sim"
      data-online={live.online}
      data-boot={live.booting}
      data-hot={live.hot}
      data-wait={live.waiting}
      data-down={live.down}
      data-power={live.power}
      data-mood={
        live.power === "off"
          ? "off"
          : live.down > 0
            ? "down"
            : live.hot > 0
              ? "hot"
              : live.booting > 0 || live.waiting > 0
                ? "boot"
                : "run"
      }
      data-load={Math.round(live.util * 100)}
      data-bootpct={Math.round(live.progress * 100)}
      data-jobs={live.throughput}
    >
      <div className="planner-sim-read">
        <span>Cluster</span>
        <b>{formatSimDraw(live.drawKw)}</b>
      </div>
      <div className="planner-sim-meter" aria-hidden="true">
        <i style={{ width: `${Math.round(live.util * 100)}%` }} />
      </div>
      <div className="planner-sim-stats">
        <span>Boot {Math.round(live.progress * 100)}%</span>
        <span>Load {Math.round(live.util * 100)}%</span>
        <span>{live.throughput} jobs</span>
      </div>
      <p>{live.line}</p>
      <p className="planner-sim-counts">
        {live.online} up · {live.booting} boot · {live.hot} hot
        {live.waiting > 0 ? ` · ${live.waiting} wait` : ""}
        {live.down > 0 ? ` · ${live.down} down` : ""}
      </p>
      <div className="planner-sim-groups">
        <div role="group" aria-label="Cluster power">
          <button type="button" aria-pressed={power === "off"} title="Cut hall power" onClick={() => onPower("off")}>
            Dark
          </button>
          <button type="button" aria-pressed={power === "up"} title="Walk the PXE chain from the start" onClick={onBoot}>
            Boot
          </button>
          <button type="button" aria-pressed={power === "run"} title="Skip ahead to a steady hall" onClick={() => onPower("run")}>
            Run
          </button>
        </div>
        <div role="group" aria-label="Clock">
          {(
            [
              [1, "1x"],
              [2, "2x"],
              [4, "4x"],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={rate === value} title="Boot clock" onClick={() => onRate(value)}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Workload">
          {(
            [
              ["idle", "Idle"],
              ["train", "Train"],
              ["infer", "Infer"],
              ["burn", "Burn"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={job === id} onClick={() => onJob(id)}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Incident">
          {(
            [
              ["none", "Clear"],
              ["hot", "Heat"],
              ["drop", "Drop"],
              ["dark", "No PXE"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={fault === id} onClick={() => onFault(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

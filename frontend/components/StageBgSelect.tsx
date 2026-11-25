"use client";

import { useEffect, useState } from "react";

import { STAGE_BGS, ensureStageBg, readStageBg, writeStageBg, type StageBg } from "@/lib/stageBg";

export function StageBgSelect() {
  const [bg, setBg] = useState<StageBg>("dusk");

  useEffect(() => {
    ensureStageBg();
    setBg(readStageBg());
    const onBg = () => setBg(readStageBg());
    window.addEventListener("l12-stage-bg", onBg);
    return () => window.removeEventListener("l12-stage-bg", onBg);
  }, []);

  return (
    <label className="stage-bg">
      <span>Scene</span>
      <select
        aria-label="Scene background"
        value={bg}
        onChange={(event) => {
          const next = event.target.value;
          if (next !== "dusk" && next !== "void" && next !== "datacenter") return;
          writeStageBg(next);
          setBg(next);
        }}
      >
        {STAGE_BGS.map((row) => (
          <option key={row.id} value={row.id}>
            {row.label}
          </option>
        ))}
      </select>
    </label>
  );
}

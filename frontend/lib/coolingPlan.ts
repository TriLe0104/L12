import { RACK_KW } from "@/lib/planner";

/**
 * Lenovo's published GB300 NVL72 facility-water table.
 * Flow and pressure drop are per rack, at the facility supply temperature.
 * About 90% of the rack heat leaves in the liquid loop and 10% in air.
 * An in-rack CDU is rated around 250 kW, so one covers two 135 kW racks.
 */
export const GB300_LIQUID_SHARE = 0.9;
export const GB300_SUPPLY_C = 35;
export const GB300_LITERS_PER_MIN = 89;
export const GB300_PRESSURE_PSI = 4.9;
export const IN_RACK_CDU_KW = 250;

export const GB300_FLOW_TABLE = [
  { supplyC: 25, lpm: 59, psi: 2.3 },
  { supplyC: 30, lpm: 71, psi: 3.2 },
  { supplyC: 35, lpm: 89, psi: 4.9 },
  { supplyC: 40, lpm: 119, psi: 8.5 },
  { supplyC: 45, lpm: 177, psi: 18.4 },
] as const;

export type CoolingNeed = {
  compute: number;
  cdus: number;
  liquidKw: number;
  airKw: number;
  lpm: number;
  cduNeed: number;
  met: boolean;
  perRackLpm: number;
  psi: number;
  supplyC: number;
  cduKw: number;
};

export function coolingNeed(
  racks: { itemId: string }[],
  items: { id: string; kind: string }[],
): CoolingNeed {
  const byId = new Map(items.map((item) => [item.id, item]));
  let compute = 0;
  let cdus = 0;
  for (const rack of racks) {
    const item = byId.get(rack.itemId);
    if (!item) continue;
    if (item.kind === "compute") compute += 1;
    if (item.id === "cdu") cdus += 1;
  }
  const liquidKw = compute * RACK_KW * GB300_LIQUID_SHARE;
  const airKw = compute * RACK_KW * (1 - GB300_LIQUID_SHARE);
  const cduNeed = liquidKw <= 0 ? 0 : Math.ceil(liquidKw / IN_RACK_CDU_KW);
  return {
    compute,
    cdus,
    liquidKw,
    airKw,
    lpm: compute * GB300_LITERS_PER_MIN,
    cduNeed,
    met: cdus >= cduNeed,
    perRackLpm: GB300_LITERS_PER_MIN,
    psi: GB300_PRESSURE_PSI,
    supplyC: GB300_SUPPLY_C,
    cduKw: IN_RACK_CDU_KW,
  };
}

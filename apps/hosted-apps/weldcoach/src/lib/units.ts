/** Display units, kept in the app's key-value storage (`settings.units`). */
export type Units = "metric" | "us";

const LB_PER_KG = 2.204_622_62;
const CM_PER_IN = 2.54;

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** A stored weight (kg) in the display unit. */
export function weightOut(kg: number, units: Units): number {
  return units === "us" ? round(kg * LB_PER_KG, 1) : round(kg, 1);
}

/** A typed weight in the display unit, stored as kg. */
export function weightIn(value: number, units: Units): number {
  return units === "us" ? round(value / LB_PER_KG, 2) : round(value, 2);
}

/** A stored height (cm) in the display unit (inches for US). */
export function heightOut(cm: number, units: Units): number {
  return units === "us" ? round(cm / CM_PER_IN, 1) : round(cm, 0);
}

export function heightIn(value: number, units: Units): number {
  return units === "us" ? round(value * CM_PER_IN, 1) : round(value, 1);
}

export function weightUnit(units: Units): string {
  return units === "us" ? "lb" : "kg";
}

export function heightUnit(units: Units): string {
  return units === "us" ? "in" : "cm";
}

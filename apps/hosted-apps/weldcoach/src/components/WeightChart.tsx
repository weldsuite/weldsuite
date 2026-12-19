import { useMemo } from "react";
import type { AppRecord } from "@weldsuite/app-sdk";
import type { Measurement } from "../lib/data";
import { day } from "../lib/format";
import { weightOut, weightUnit, type Units } from "../lib/units";

const WIDTH = 640;
const HEIGHT = 200;
const PAD = { top: 16, right: 16, bottom: 28, left: 44 };

/** A weight line over the check-ins, oldest on the left. */
export function WeightChart({
  measurements,
  units,
  locale,
  title,
}: Readonly<{
  measurements: readonly AppRecord<Measurement>[];
  units: Units;
  locale: string;
  title: string;
}>) {
  const points = useMemo(
    () =>
      measurements
        .filter((m) => typeof m.data.weightKg === "number")
        .map((m) => ({
          on: m.data.recordedOn,
          value: weightOut(m.data.weightKg as number, units),
        }))
        .sort((a, b) => a.on.localeCompare(b.on)),
    [measurements, units],
  );
  if (points.length === 0) return null;

  const values = points.map((p) => p.value);
  const min = Math.floor(Math.min(...values) - 1);
  const max = Math.ceil(Math.max(...values) + 1);
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) =>
    PAD.left +
    (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) =>
    PAD.top + innerH - ((v - min) / (max - min || 1)) * innerH;
  const line = points
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`,
    )
    .join(" ");
  const unit = weightUnit(units);
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <figure className="coach-chart">
      <figcaption className="coach-chart__title">
        {title} ({unit})
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${title}: ${first.value} → ${last.value} ${unit}`}
      >
        {[min, (min + max) / 2, max].map((tick) => (
          <g key={tick}>
            <line
              className="coach-chart__grid"
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text
              className="coach-chart__axis"
              x={PAD.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
            >
              {Math.round(tick * 10) / 10}
            </text>
          </g>
        ))}
        <path className="coach-chart__line" d={line} />
        {points.map((p, i) => (
          <circle
            key={`${p.on}-${i}`}
            className="coach-chart__dot"
            cx={x(i)}
            cy={y(p.value)}
            r={3.5}
          >
            <title>
              {day(p.on, locale)}: {p.value} {unit}
            </title>
          </circle>
        ))}
        <text className="coach-chart__axis" x={PAD.left} y={HEIGHT - 8}>
          {day(first.on, locale)}
        </text>
        {points.length > 1 ? (
          <text
            className="coach-chart__axis"
            x={WIDTH - PAD.right}
            y={HEIGHT - 8}
            textAnchor="end"
          >
            {day(last.on, locale)}
          </text>
        ) : null}
      </svg>
    </figure>
  );
}

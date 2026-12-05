/**
 * A poll's results as bars, columns, a pie or a donut. Colours default to a
 * fixed palette; labels (the response count, the average) come by props, as
 * library components hold no translations.
 */

import type { CSSProperties } from 'react';

export type PollChartKind = 'bar' | 'column' | 'pie' | 'donut';

export interface PollResultsData {
  question?: string;
  kind?: 'single' | 'multiple' | 'rating' | 'ranking';
  options: { id: string; label: string }[];
  /** Per option id, per score (rating) or Borda points (ranking). */
  counts: Record<string, number>;
  responses: number;
  average?: number;
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
}

export interface PollResultsLabels {
  responses?: (count: number) => string;
  average?: (value: number) => string;
  /** Shown while nobody has answered. */
  empty?: string;
}

export interface PollResultsProps {
  data: PollResultsData;
  chart?: PollChartKind;
  labels?: PollResultsLabels;
  colors?: readonly string[];
  /** Text colour; default inherits. */
  color?: string;
  className?: string;
  style?: CSSProperties;
  /** Hide the question (when the slide already shows it). */
  hideQuestion?: boolean;
}

export const POLL_COLORS = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'] as const;

/** The rows of a poll's chart: options in order, or the scores of a rating. */
export function pollRows(data: PollResultsData): { id: string; label: string; value: number }[] {
  let options = data.options;
  if (data.kind === 'rating' && data.scale) {
    const { min, max } = data.scale;
    options = [];
    for (let s = min; s <= max && options.length < 101; s++) options.push({ id: String(s), label: String(s) });
  }
  return options.map((o) => ({ id: o.id, label: o.label, value: data.counts[o.id] ?? 0 }));
}

function arc(cx: number, cy: number, r: number, from: number, to: number, inner: number): string {
  const p = (a: number, rad: number): string => `${(cx + Math.sin(a) * rad).toFixed(3)} ${(cy - Math.cos(a) * rad).toFixed(3)}`;
  const large = to - from > Math.PI ? 1 : 0;
  if (inner <= 0) return `M ${cx} ${cy} L ${p(from, r)} A ${r} ${r} 0 ${large} 1 ${p(to, r)} Z`;
  return `M ${p(from, r)} A ${r} ${r} 0 ${large} 1 ${p(to, r)} L ${p(to, inner)} A ${inner} ${inner} 0 ${large} 0 ${p(from, inner)} Z`;
}

export function PollResults({ data, chart = 'bar', labels, colors = POLL_COLORS, color, className, style, hideQuestion }: PollResultsProps) {
  const rows = pollRows(data);
  const total = rows.reduce((a, r) => a + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const share = (v: number): number => (total ? v / total : 0);
  const colorOf = (i: number): string => colors[i % colors.length] ?? POLL_COLORS[0];
  const footer = [labels?.responses?.(data.responses), data.average !== undefined ? labels?.average?.(data.average) : undefined].filter(Boolean).join(' · ');
  const full = (s: { start: number; end: number }): boolean => s.end - s.start >= Math.PI * 2 - 1e-6;

  let body;
  if (chart === 'pie' || chart === 'donut') {
    let angle = 0;
    const slices = rows.map((r, i) => {
      const start = angle;
      angle += share(r.value) * Math.PI * 2;
      return { ...r, i, start, end: angle };
    });
    body = (
      <div style={{ display: 'flex', alignItems: 'center', gap: '1.5em', flexWrap: 'wrap' }}>
        <svg viewBox="0 0 100 100" width="12em" height="12em" aria-hidden="true">
          {total === 0 ? <circle cx="50" cy="50" r="48" fill="currentColor" opacity="0.1" /> : null}
          {slices.map((s) =>
            s.value === 0 ? null : full(s) ? <circle key={s.id} cx="50" cy="50" r="48" fill={colorOf(s.i)} /> : <path key={s.id} d={arc(50, 50, 48, s.start, s.end, chart === 'donut' ? 28 : 0)} fill={colorOf(s.i)} />,
          )}
          {chart === 'donut' && slices.some((s) => s.value > 0 && full(s)) ? <circle cx="50" cy="50" r="28" fill="var(--poll-hole, #fff)" /> : null}
        </svg>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.4em' }}>
          {rows.map((r, i) => (
            <li key={r.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5em' }}>
              <span aria-hidden="true" style={{ width: '0.8em', height: '0.8em', borderRadius: 2, background: colorOf(i), flex: 'none' }} />
              <span>{r.label}</span>
              <strong style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>{Math.round(share(r.value) * 100)}%</strong>
            </li>
          ))}
        </ul>
      </div>
    );
  } else if (chart === 'column') {
    body = (
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.75em', height: '14em' }}>
        {rows.map((r, i) => (
          <div key={r.id} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: '0.3em' }}>
            <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{r.value}</strong>
            <div role="presentation" data-bar style={{ width: '100%', height: `${(r.value / max) * 80}%`, minHeight: r.value ? 2 : 0, background: colorOf(i), borderRadius: '4px 4px 0 0', transition: 'height 300ms ease-out' }} />
            <span style={{ textAlign: 'center', fontSize: '0.85em', overflowWrap: 'anywhere' }}>{r.label}</span>
          </div>
        ))}
      </div>
    );
  } else {
    body = (
      <div style={{ display: 'grid', gap: '0.6em' }}>
        {rows.map((r, i) => (
          <div key={r.id} style={{ display: 'grid', gap: '0.2em' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1em' }}>
              <span>{r.label}</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                {r.value} <span style={{ opacity: 0.6, fontWeight: 400 }}>({Math.round(share(r.value) * 100)}%)</span>
              </strong>
            </div>
            <div role="presentation" style={{ height: '0.9em', borderRadius: 999, background: 'var(--poll-track, #e5e7eb)', position: 'relative', overflow: 'hidden' }}>
              <div data-bar style={{ position: 'absolute', inset: '0 auto 0 0', width: `${(r.value / max) * 100}%`, background: colorOf(i), borderRadius: 999, transition: 'width 300ms ease-out' }} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className={className} style={{ color, display: 'grid', gap: '0.9em', ...style }} aria-label={data.question}>
      {data.question && !hideQuestion ? <h3 style={{ margin: 0, fontSize: '1.3em', fontWeight: 700 }}>{data.question}</h3> : null}
      {total === 0 && labels?.empty ? <p style={{ margin: 0, opacity: 0.7 }}>{labels.empty}</p> : null}
      {body}
      {footer ? <p style={{ margin: 0, opacity: 0.7, fontSize: '0.85em' }}>{footer}</p> : null}
    </section>
  );
}

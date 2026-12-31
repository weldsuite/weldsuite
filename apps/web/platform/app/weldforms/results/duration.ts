/** `84000` becomes `1m 24s`; null stays null. */
export function formatDuration(
  ms: number | null,
  labels: { seconds: string; minutes: string; hours: string },
  fill: (text: string, values: Record<string, string | number>) => string,
): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return fill(labels.hours, { h, m });
  if (m > 0) return fill(labels.minutes, { m, s });
  return fill(labels.seconds, { s });
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const;

/** A size in the reader's language and units: `1.2 GB`. Decimal units, like the ZIP's own tools show. */
export function formatBytes(bytes: number, locale: string): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: BYTE_UNITS[unit],
    unitDisplay: 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

/** Where the browser goes to download: the API origin plus the server-relative path. */
export function exportDownloadUrl(path: string, origin: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  return `${origin}${path}`;
}

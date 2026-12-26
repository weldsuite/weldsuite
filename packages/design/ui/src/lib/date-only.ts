const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A picked day (`2026-12-20`, what a date input gives) as text in `locale`.
 * `new Date('2026-12-20')` is midnight UTC, which is still the 19th west of it,
 * so a date without a time is read as midnight here. Text that is no date
 * comes back as it is.
 */
export function formatDateOnly(value: string, locale?: string): string {
  const date = new Date(DATE_ONLY.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale);
}

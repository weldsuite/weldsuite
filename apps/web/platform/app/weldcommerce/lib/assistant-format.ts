/** How the assistant's screens write money, dates and times. */
import { formatPanelMoney } from '@/components/objects/_shared/simple-object-panel';
import { getLocale } from '@/lib/i18n';

export function amount(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined) return '—';
  return formatPanelMoney(value, currency) ?? String(value);
}

/** "14 February". A plain date is read as that day wherever the reader is. */
export function dayMonth(date: string): string {
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(date);
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', ...(plain ? { timeZone: 'UTC' } : {}) }).format(new Date(date));
}

export function clock(iso: string): string {
  return new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function number(value: number): string {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(value);
}

import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

const NO_VALUE = '—';

/** The ad platform's numbers arrive as text ("1234.5"). */
type Metric = string | number | null | undefined;

function format(value: Metric, options: Intl.NumberFormatOptions, scale = 1): string {
  if (value == null || value === '') return NO_VALUE;
  const amount = Number(value) * scale;
  if (!Number.isFinite(amount)) return String(value);
  return new Intl.NumberFormat(getWorkspaceFormat().moneyLocale ?? getIntlLocale(getLocale()), options).format(amount);
}

/** Impressions or clicks. */
export function formatAdCount(value: Metric): string {
  return format(value, { maximumFractionDigits: 0 });
}

/** An amount in whole units of the ad account's currency. */
export function formatAdSpend(value: Metric, currency: string | null | undefined): string {
  return format(value, currency ? { style: 'currency', currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** The click rate, which the ad platform gives in percent already ("1.918"). */
export function formatAdRate(value: Metric): string {
  return format(value, { style: 'percent', maximumFractionDigits: 2 }, 0.01);
}

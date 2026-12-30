/** An answer about the stock as sentences and columns in the person's language. Every number is the server's. */
import type { StashAnalysis, StashAnswer } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import type { TranslationsType } from '@/lib/i18n/types';
import type { StashFormat } from '../assistant/format';

type Copy = TranslationsType['weldstashAssistant']['analytics'];
type Kind = 'number' | 'money' | 'date';
type Column = keyof Copy['cols'];

/** The table's columns, in the order of a row's `values` (`rust/modules/stash/src/assistant/ask.rs`). */
export const COLUMNS: Record<StashAnalysis, ReadonlyArray<[Column, Kind]>> = {
  ran_out: [['times', 'number'], ['lastOut', 'date']],
  late_suppliers: [['deliveries', 'number'], ['late', 'number'], ['promised', 'number'], ['actual', 'number']],
  standing_still: [['units', 'number'], ['value', 'money'], ['lastPicked', 'date']],
  stock_value: [['units', 'number'], ['unitCost', 'money'], ['value', 'money']],
  count_differences: [['times', 'number'], ['net', 'number'], ['worth', 'money']],
  picking_speed: [['lists', 'number'], ['units', 'number'], ['perHour', 'number']],
};

export function cell(value: number | string | null, kind: Kind, currency: string, format: StashFormat): string {
  if (value === null || value === undefined) return '—';
  if (kind === 'date') return format.day(String(value));
  if (typeof value !== 'number') return value;
  return kind === 'money' ? format.money(value, currency) : format.number(value);
}

export function headline(answer: StashAnswer, currency: string, copy: Copy, format: StashFormat): { title: string; sub: string | null } {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(answer.params)) {
    if (value === null) continue;
    params[key] = typeof value !== 'number' ? value : key === 'value' ? format.money(value, currency) : format.number(value);
  }
  const count = Number(answer.params.count ?? 0);
  const has = (...keys: string[]) => keys.every((key) => key in params);
  const findings = copy.findings;
  switch (answer.finding) {
    case 'stands':
    case 'differences':
      return { title: fill(format.plural(count, findings[answer.finding]), params), sub: null };
    case 'late':
      return { title: fill(findings.late, params), sub: has('promised', 'actual') ? fill(findings.late_sub, params) : null };
    case 'late_supplier':
      return { title: fill(findings.late_supplier, params), sub: has('promised', 'actual') ? fill(findings.late_supplier_sub, params) : null };
    case 'speed':
      return { title: fill(findings.speed, params), sub: has('change') ? fill(findings.speed_sub, params) : null };
    case 'value':
      return { title: fill(findings.value, params), sub: has('change') ? fill(findings.value_sub, params) : null };
    default:
      return { title: fill(findings[answer.finding] ?? findings.none, params), sub: null };
  }
}

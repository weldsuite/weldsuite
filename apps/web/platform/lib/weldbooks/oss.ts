/** The One-Stop Shop (OSS) on the client: rate ids, the threshold with an invoice added, quarters, and the return as text. */

import type { OssRateOption, OssReturn, OssStatus } from '@/lib/api/domains/weldbooks-sales';

/** Whether a line's `taxRateId` is a rate of another EU country (`oss:DE:standard:goods`), not one of the entity's own. */
export function isOssRateId(id: string | null | undefined): id is string {
  return Boolean(id?.startsWith('oss:'));
}

/** What a rate id names: `oss:DE:standard:goods`. */
export function parseOssRateId(id: string): Pick<OssRateOption, 'country' | 'category' | 'supply'> | null {
  const [scheme, country, category, supply] = id.split(':');
  if (scheme !== 'oss' || !country || !category || !supply) return null;
  return { country, category: category as OssRateOption['category'], supply: supply as OssRateOption['supply'] };
}

/** The rate of `rates` for the same kind of sale as `id` (another customer's country), else the country's usual rate. */
export function matchingOssRate(id: string, rates: readonly OssRateOption[]): string | null {
  const wanted = parseOssRateId(id);
  const same = rates.find((rate) => rate.category === wanted?.category && rate.supply === wanted.supply);
  return (same ?? rates.find((rate) => rate.supply === wanted?.supply) ?? rates[0])?.id ?? null;
}

/** The threshold's level once `added` is sold too. */
export function ossLevelWith(oss: Pick<OssStatus, 'turnover' | 'previousTurnover' | 'limit'>, added: number): OssStatus['level'] {
  if (oss.limit === null) return 'ok';
  const turnover = oss.turnover + added;
  if (turnover > oss.limit || oss.previousTurnover > oss.limit) return 'over';
  return turnover >= oss.limit * 0.8 ? 'near' : 'ok';
}

export interface Quarter {
  year: number;
  quarter: number;
}

/** The quarter `day` (`YYYY-MM-DD`) is in, `back` quarters earlier. */
export function quarterOf(day: string, back = 0): Quarter {
  const index = Number(day.slice(0, 4)) * 4 + Math.floor((Number(day.slice(5, 7)) - 1) / 3) - back;
  return { year: Math.floor(index / 4), quarter: (index % 4) + 1 };
}

/** The lines of a return as tab-separated text: they paste into a spreadsheet as cells. Codes and plain numbers, no names. */
export function ossReturnText(
  data: OssReturn,
  texts: { columns: string[]; supply: Record<OssRateOption['supply'], string>; corrections: string; correctionColumns: string[] },
): string {
  const amount = (value: number) => value.toFixed(2);
  const rows = [
    texts.columns,
    ...data.lines.map((line) => [line.country, texts.supply[line.supply], String(line.rate), amount(line.taxable), amount(line.tax)]),
  ];
  if (data.corrections.length > 0) {
    rows.push([], [texts.corrections], texts.correctionColumns);
    for (const row of data.corrections) rows.push([`${row.year}-Q${row.quarter}`, row.country, amount(row.taxable), amount(row.tax)]);
  }
  return rows.map((row) => row.join('\t')).join('\n');
}

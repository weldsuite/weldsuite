/** The small-business scheme in other EU countries (EU-KOR) on the client. */

import type { EuKorStatement } from '@/lib/api/domains/weldbooks-sales';

interface EuKorEntity {
  jurisdictionCode?: string | null;
  jurisdictionSettings?: Record<string, unknown> | null;
}

/** `entities.jurisdiction_settings.euKor`. */
interface EuKorSettings {
  startDate?: string | null;
  endDate?: string | null;
  countries?: { country: string }[];
}

/** Whether the company is or was in the scheme. */
export function usesEuKor(entity: EuKorEntity | null | undefined): boolean {
  const scheme = entity?.jurisdictionSettings?.euKor as EuKorSettings | undefined;
  return Boolean(scheme?.startDate);
}

/** Whether the company charges no VAT to a consumer in `country` on `day` (`YYYY-MM-DD`). */
export function euKorExempt(entity: EuKorEntity | null | undefined, country: string | undefined, day: string): boolean {
  if (!country || entity?.jurisdictionCode !== 'NL') return false;
  const scheme = entity.jurisdictionSettings?.euKor as EuKorSettings | undefined;
  if (!scheme?.startDate || day < scheme.startDate || (scheme.endDate && day >= scheme.endDate)) return false;
  return (scheme.countries ?? []).some((row) => row.country === country);
}

/** The statement as tab-separated text: country codes and plain numbers. */
export function euKorStatementText(data: EuKorStatement, columns: string[]): string {
  return [columns, ...data.lines.map((line) => [line.country, line.turnover.toFixed(2)])].map((row) => row.join('\t')).join('\n');
}

import type { WorkChangeVisual, WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { ChangeOutcome } from './sheet-places';
import { getLocale, getTranslations } from '@/lib/i18n';
import { listText } from '@/lib/i18n/list-text';
import { plural } from '@/lib/i18n/plural';

export function getWorkStrings() {
  return getTranslations('common').ai.work;
}

/** `Renewals`, or what it is when it has no name. */
export function workName(work: Pick<WorkVisual, 'kind' | 'title'>): string {
  return work.title || getWorkStrings().kinds[work.kind];
}

/** `Spreadsheet · 9 rows`. */
export function workSummary(work: WorkVisual): string {
  const t = getWorkStrings();
  const parts = [t.kinds[work.kind]];
  if (work.size && work.kind !== 'board') {
    parts.push(plural(work.size, work.kind === 'sheet' ? t.rows : t.slides, getLocale()));
  }
  return parts.join(' · ');
}

/** The cells of changes in a sentence: `E3 and E5:E8`. */
export function changedCells(changes: readonly WorkChangeVisual[]): string {
  return listText([...new Set(changes.map((change) => change.range))]);
}

/** Why the cells of a change stayed as they are. */
export function refusalText(outcome: Exclude<ChangeOutcome, 'done'>): string {
  const t = getWorkStrings();
  return { 'changed-since': t.changedSince, 'read-only': t.readOnly, gone: t.gone }[outcome];
}

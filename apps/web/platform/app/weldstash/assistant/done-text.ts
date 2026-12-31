/** A thing the assistant did, as the sentences of the person's language. */
import type { DoneTableRow } from '@/components/app-assistant/done-table';
import { fill } from '@/components/weldagent/visuals/fill';
import type { StashDone } from '@weldsuite/app-api-client/schemas/stash-assistant';
import type { TranslationsType } from '@/lib/i18n/types';

type Copy = TranslationsType['weldstashAssistant']['done'];

export function doneWhat(item: StashDone, copy: Copy): string {
  const values = Object.fromEntries(Object.entries(item.params).map(([key, value]) => [key, value ?? '—']));
  return fill(copy.what[item.what] ?? item.what, values);
}

export function doneWhy(item: StashDone, copy: Copy): string {
  return copy.why[item.why] ?? item.why;
}

export function doneRow(item: StashDone, copy: Copy): DoneTableRow {
  return { id: item.id, what: doneWhat(item, copy), why: doneWhy(item, copy), at: item.at, canUndo: item.canUndo, undone: item.undone };
}

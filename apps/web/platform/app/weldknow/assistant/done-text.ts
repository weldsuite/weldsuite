/** A thing the assistant did, as the sentences of the person's language. */
import type { KnowDone } from '@weldsuite/app-api-client/schemas/know-assistant';
import type { DoneTableRow } from '@/components/app-assistant/done-table';
import { fill } from '@/components/weldagent/visuals/fill';
import type { TranslationsType } from '@/lib/i18n/types';

type Copy = TranslationsType['weldknowAssistant']['done'];

/** A line of a page in the middle of a sentence. */
const LINE_LENGTH = 120;

function values(item: KnowDone): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(item.params).map(([key, value]) => {
      const text = value ?? '—';
      return [key, typeof text === 'string' && text.length > LINE_LENGTH ? `${text.slice(0, LINE_LENGTH).trimEnd()}…` : text];
    }),
  );
}

export function doneWhat(item: KnowDone, copy: Copy): string {
  return fill(copy.what[item.what] ?? item.what, values(item));
}

export function doneWhy(item: KnowDone, copy: Copy): string {
  return fill(copy.why[item.why] ?? item.why, values(item));
}

export function doneRow(item: KnowDone, copy: Copy): DoneTableRow {
  return { id: item.id, what: doneWhat(item, copy), why: doneWhy(item, copy), at: item.at, canUndo: item.canUndo, undone: item.undone };
}

import type { ChipObject } from '@weldsuite/docs-engine';
import type { RecordView, RecordViewKind, RecordViewRef } from '@weldsuite/app-api-client/schemas/record-views';
import { isRecordKind, recordKey, recordUrl } from '@/components/record-views/records';
import type { RecordViews } from '@/components/record-views/use-record-views';

/** A name longer than this is cut: a chip stands in a line of text and never breaks. */
const MAX_NAME = 60;

export interface ChipStrings {
  kinds: Record<RecordViewKind, string>;
  /** On a chip whose record this person may not see, or that is gone. */
  unavailable: string;
}

export function recordRef(chip: Pick<ChipObject, 'type' | 'ref'>): RecordViewRef | null {
  return isRecordKind(chip.type) && chip.ref ? { kind: chip.type, id: chip.ref } : null;
}

/** Where a chip's record opens; null for a chip that is no record. */
export function recordPath(chip: Pick<ChipObject, 'type' | 'ref'>): string | null {
  const ref = recordRef(chip);
  return ref && recordUrl(ref);
}

/** A stored status as people read it: `in_progress` is "in progress". */
export function statusText(status: string): string {
  return status.replaceAll(/[_-]+/g, ' ').trim();
}

/** What a chip says of a record: its name and, where it has one, its status. */
export function chipLabel(view: RecordView): string {
  const name = view.title.length > MAX_NAME ? `${view.title.slice(0, MAX_NAME - 1).trimEnd()}…` : view.title;
  return view.status ? `${name} · ${statusText(view.status)}` : name;
}

/**
 * A chip's text: the record as this person sees it, the kind of record while
 * it loads, or that it is not available to them. Null for a chip that is no
 * record, which shows its stored text.
 */
export function chipTextOf(chip: ChipObject, views: RecordViews | undefined, t: ChipStrings): string | null {
  const ref = recordRef(chip);
  if (!ref) return null;
  const view = views?.[recordKey(ref)];
  if (view) return chipLabel(view);
  return view === null ? `${t.kinds[ref.kind]}: ${t.unavailable}` : `${t.kinds[ref.kind]} …`;
}

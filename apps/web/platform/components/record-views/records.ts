/**
 * The WeldSuite records a board or document can hold by reference: where each
 * opens, how global search names it, and the events that change it.
 */

import { RECORD_VIEW_KINDS, type RecordViewKind, type RecordViewRef } from '@weldsuite/app-api-client/schemas/record-views';
import type { SearchEntityType } from '@weldsuite/app-api-client/schemas/search';
import type { SheetDataObjectKey } from '@weldsuite/app-api-client/schemas/sheet-data';
import { recordTopics } from '@/components/live-blocks/sources';

export const recordKey = (ref: RecordViewRef): string => `${ref.kind}:${ref.id}`;

export function isRecordKind(kind: string): kind is RecordViewKind {
  return (RECORD_VIEW_KINDS as readonly string[]).includes(kind);
}

/** Where a record opens in the platform (the same addresses as global search). */
export function recordUrl(ref: RecordViewRef): string {
  const id = encodeURIComponent(ref.id);
  switch (ref.kind) {
    case 'task':
      return `/weldflow/task/${id}`;
    case 'project':
      return `/weldflow/project/${id}`;
    case 'company':
      return `/weldcrm/companies?stack=company:${id}`;
    case 'person':
      return `/weldcrm/people?stack=person:${id}`;
    case 'opportunity':
      return `/weldcrm?entity=opportunity:${id}`;
    case 'ticket':
      return `/welddesk/inbox?entity=ticket:${id}`;
  }
}

/** Global search's type for each record kind. */
export const SEARCH_TYPE: Record<RecordViewKind, SearchEntityType> = {
  task: 'task',
  project: 'project',
  company: 'customer',
  person: 'contact',
  opportunity: 'opportunity',
  ticket: 'ticket',
};

const KIND_OF = new Map<string, RecordViewKind>(RECORD_VIEW_KINDS.map((kind) => [SEARCH_TYPE[kind], kind]));

/** The record kind of a global search type; undefined for what a document cannot hold. */
export function kindOfSearchType(type: string): RecordViewKind | undefined {
  return KIND_OF.get(type);
}

/** The kind of record as the live blocks know it, for the events that change one. */
const DATA_TYPE: Record<RecordViewKind, SheetDataObjectKey> = {
  task: 'tasks',
  project: 'projects',
  company: 'companies',
  person: 'people',
  opportunity: 'opportunities',
  ticket: 'tickets',
};

/** The entity events that can change what these records show. */
export function topicsOf(refs: readonly RecordViewRef[]): string[] {
  return [...new Set(refs.map((ref) => ref.kind))].flatMap((kind) => recordTopics(DATA_TYPE[kind]));
}

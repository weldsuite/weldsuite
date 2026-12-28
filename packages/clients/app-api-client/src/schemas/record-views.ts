/**
 * What a record shows where a document only names it: a card on a board, a
 * chip in a document. The reader asks for the records it holds and gets each
 * one's title and status as far as they may see that record.
 */

import { z } from 'zod';

/** Records a board or document can hold. Stored there: never rename one. */
export const RECORD_VIEW_KINDS = ['task', 'project', 'company', 'person', 'opportunity', 'ticket'] as const;
export type RecordViewKind = (typeof RECORD_VIEW_KINDS)[number];

export interface RecordViewRef {
  kind: RecordViewKind;
  id: string;
}

/** Most records one request asks for. */
export const RECORD_VIEWS_MAX = 500;

export const resolveRecordViewsSchema = z.object({
  refs: z.array(z.object({ kind: z.enum(RECORD_VIEW_KINDS), id: z.string().min(1).max(255) })).min(1).max(RECORD_VIEWS_MAX),
});
export type ResolveRecordViewsInput = z.infer<typeof resolveRecordViewsSchema>;

export interface RecordView {
  title: string;
  subtitle: string | null;
  status: string | null;
}

export interface ResolveRecordViewsResult {
  /** By `kind:id`; null for a record the caller may not see, or that is gone. */
  views: Record<string, RecordView | null>;
}

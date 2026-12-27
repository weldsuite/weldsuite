/**
 * Live blocks: WeldSuite data shown inside a document (a WeldKnow page; made
 * to be shared by the WeldDocs and WeldBoard editors).
 *
 * A document stores only a REFERENCE to where the data lives, never the data
 * or its name: whoever opens the document loads the source themselves, from
 * the module that owns it and with their own permissions. A reader without
 * access gets that module's 403 or 404, so nothing leaks through the page.
 *
 * References are stored in documents: never rename a kind or a key, and read
 * them with `parseLiveBlockRef`, which answers `null` for one it doesn't know.
 */

import { z } from 'zod';
import type { SheetDataFieldType } from './sheet-data';

const id = z.string().min(1).max(255);

export const liveBlockRefSchema = z.discriminatedUnion('kind', [
  /** A WeldCRM list (static or smart) of companies or people: `GET /api/lists/:id/records`. */
  z.object({ kind: z.literal('crm_list'), listId: id }),
  /** A saved WeldPanel report, run when it is shown. */
  z.object({ kind: z.literal('panel_chart'), reportId: id }),
  /** A connected table of a WeldSheets spreadsheet: `GET /api/sheets/:id/data-sources/:sourceId/records`. */
  z.object({ kind: z.literal('sheet_table'), sheetId: id, sourceId: id }),
  /** The records of a custom object: `GET /api/objects/:slug/records`. */
  z.object({ kind: z.literal('object_list'), slug: id }),
]);
export type LiveBlockRef = z.infer<typeof liveBlockRefSchema>;
export type LiveBlockKind = LiveBlockRef['kind'];

/** What a person inserts: one command and one picker each. A live table is a sheet's or an object's. */
export const LIVE_BLOCK_TYPES = ['crmList', 'panelChart', 'liveTable'] as const;
export type LiveBlockType = (typeof LIVE_BLOCK_TYPES)[number];

export function isLiveBlockType(value: string): value is LiveBlockType {
  return (LIVE_BLOCK_TYPES as readonly string[]).includes(value);
}

/** Most rows a live block shows; the rest is behind its "open" link. */
export const LIVE_BLOCK_ROWS = 50;

/** The reference as the text a document stores. */
export function serializeLiveBlockRef(ref: LiveBlockRef): string {
  return JSON.stringify(ref);
}

/** The stored reference, or `null` when it is missing, damaged or from a newer version. */
export function parseLiveBlockRef(stored: string): LiveBlockRef | null {
  if (!stored) return null;
  try {
    const parsed = liveBlockRefSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// What a source answers
// ---------------------------------------------------------------------------

export type LiveCell = string | number | boolean | null;

export interface LiveTableColumn {
  key: string;
  /** The column's own name, or `null` for a catalog field (named by the `sheetData` strings). */
  label: string | null;
  type: SheetDataFieldType;
}

export interface LiveTableRow {
  /** The record's id, when the row can be opened. */
  id: string | null;
  /** One per column. Dates are ISO text. */
  cells: LiveCell[];
}

/** The rows a table source holds for the person asking. */
export interface LiveTable {
  title: string;
  /** What the rows are: a `SheetDataObjectKey`, or a custom object's `co_<slug>`. */
  objectType: string;
  columns: LiveTableColumn[];
  rows: LiveTableRow[];
  /** How many there are in all, when the source counts them. */
  totalCount: number | null;
  hasMore: boolean;
}

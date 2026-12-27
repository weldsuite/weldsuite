/**
 * What a connected table lists for the person looking at it, as a table to
 * draw outside the sheet: the live table block in WeldKnow pages.
 *
 * Unlike a refresh (refresh.ts), which lists with the access of the person who
 * connected the table (ADR SHEETS-007), this lists with the VIEWER's own: the
 * object's read permission and the records the object's module would show them.
 * Nothing is stored; every call reads the records as they are now.
 */

import type { TenantDb as Database } from '@weldsuite/db/lib/any-db';
import {
  SHEET_DATA_OBJECTS,
  checkSheetDataDefinition,
  type SheetDataDefinition,
  type SheetDataFieldType,
  type SheetDataObjectKey,
} from '@weldsuite/app-api-client/schemas/sheet-data';
import type { LiveTableColumn, LiveTableRow } from '@weldsuite/app-api-client/schemas/live-blocks';
import { SheetDataPermissionError } from './errors';
import { formColumnTypes } from './form-responses';
import { fromSerial, listRecords, type DataCell } from './query';
import { permissionsOf } from './refresh';

export type LiveRecordsResult =
  | { ok: true; columns: LiveTableColumn[]; rows: LiveTableRow[]; hasMore: boolean }
  | { ok: false; error: 'invalid' | 'no_permission' };

/** The first `limit` records of a connected table's definition that `viewerId` may see now. */
export async function listForViewer(
  db: Database,
  source: { objectType: string; definition: SheetDataDefinition },
  viewerId: string,
  limit: number,
): Promise<LiveRecordsResult> {
  const objectType = source.objectType as SheetDataObjectKey;
  const { definition } = source;
  if (!SHEET_DATA_OBJECTS[objectType] || checkSheetDataDefinition(objectType, definition) !== null) return { ok: false, error: 'invalid' };
  const viewer = { userId: viewerId, hasPermission: await permissionsOf(db, viewerId) };
  try {
    // One more than asked, to know whether there are more.
    const listed = await listRecords(db, objectType, { ...definition, limit: Math.min(definition.limit, limit + 1) }, viewer);
    const formTypes = objectType === 'form_responses' ? await formColumnTypes(db, definition.formId!, viewer) : null;
    const fieldTypes = new Map<string, string>(SHEET_DATA_OBJECTS[objectType].fields.map((field) => [field.key, field.type]));
    const columns = definition.columns.map((key, i) => ({
      key,
      label: definition.headers[i] ?? key,
      type: (formTypes?.get(key) ?? fieldTypes.get(key) ?? 'text') as SheetDataFieldType,
    }));
    const rows = listed.slice(0, limit).map((cells) => ({ id: null, cells: cells.map((cell, i) => liveCell(cell, columns[i]!.type)) }));
    return { ok: true, columns, rows, hasMore: listed.length > limit };
  } catch (err) {
    if (err instanceof SheetDataPermissionError) return { ok: false, error: 'no_permission' };
    throw err;
  }
}

/** A sheet cell as a plain value: dates leave as ISO text instead of a spreadsheet serial. */
function liveCell(cell: DataCell, type: SheetDataFieldType): DataCell {
  if (typeof cell !== 'number' || (type !== 'date' && type !== 'datetime')) return cell;
  const iso = new Date(fromSerial(cell)).toISOString();
  return type === 'date' ? iso.slice(0, 10) : iso;
}

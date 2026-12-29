/**
 * Loads what a live block refers to. Every source is read from the module
 * that owns it, as the person looking at the document: the module's own
 * permissions decide what comes back, and its 403 or 404 is what the block
 * shows. Used by the block on screen and by the snapshot in an export.
 */

import { isApiError } from '@weldsuite/api-client';
import type { ClientApi } from '@weldsuite/app-api-client/types';
import {
  LIVE_BLOCK_ROWS,
  type LiveBlockRef,
  type LiveCell,
  type LiveTable,
} from '@weldsuite/app-api-client/schemas/live-blocks';
import type { SheetDataFieldType, SheetDataObjectKey } from '@weldsuite/app-api-client/schemas/sheet-data';
import type { PanelReportDto } from '@weldsuite/app-api-client/schemas/weldpanel-objects';
import type { CustomObject, CustomObjectRecord } from '@/hooks/queries/use-custom-objects-queries';
import type { CustomFieldDefinition } from '@/lib/api/domains/settings';
import type { useAppApi } from '@/lib/api/use-app-api';
import { reportBuilderHref } from '@/app/weldpanel/lib/links';

export interface LiveSourceApi extends Pick<ReturnType<typeof useAppApi>, 'liveBlocks' | 'weldpanel'> {
  /** For custom objects, which have no typed domain. */
  getClient: () => Promise<ClientApi>;
}

export type LiveSource = { kind: 'table'; table: LiveTable } | { kind: 'chart'; report: PanelReportDto };

export async function loadLiveSource(api: LiveSourceApi, ref: LiveBlockRef): Promise<LiveSource> {
  switch (ref.kind) {
    case 'crm_list':
      return { kind: 'table', table: (await api.liveBlocks.crmList(ref.listId)).data };
    case 'sheet_table':
      return { kind: 'table', table: (await api.liveBlocks.sheetTable(ref.sheetId, ref.sourceId)).data };
    case 'object_list':
      return { kind: 'table', table: await loadObject(await api.getClient(), ref.slug) };
    case 'panel_chart':
      return { kind: 'chart', report: (await api.weldpanel.reports.get(ref.reportId)).data };
  }
}

/** How a source failed to load, as the block says it. */
export type LiveFailure = 'noAccess' | 'unavailable' | 'error';

export function liveFailureOf(error: unknown): LiveFailure {
  if (isApiError(error)) {
    if (error.status === 403) return 'noAccess';
    if (error.status === 404) return 'unavailable';
  }
  return 'error';
}

// ---------------------------------------------------------------------------
// Custom objects
// ---------------------------------------------------------------------------

/** Field types that hold a file or another record's id, which mean nothing as text. */
const HIDDEN_FIELD_TYPES = new Set(['file', 'user_ref', 'entity_ref']);

const FIELD_TYPES: Record<string, SheetDataFieldType> = {
  number: 'number',
  rating: 'number',
  currency: 'currency',
  date: 'date',
  boolean: 'boolean',
};

function objectCell(field: CustomFieldDefinition, value: unknown): LiveCell {
  if (value === null || value === undefined || value === '') return null;
  const label = (option: unknown) => field.options?.find((o) => o.value === option)?.label ?? String(option);
  if (Array.isArray(value)) return value.map(label).join(', ') || null;
  if (typeof value === 'object') return null;
  if (field.options?.length) return label(value);
  const type = FIELD_TYPES[field.fieldType];
  if (type === 'number' || type === 'currency') {
    const number = Number(value);
    return Number.isFinite(number) ? number : String(value);
  }
  if (type === 'boolean') return value === true || value === 'true';
  return String(value);
}

async function loadObject(client: ClientApi, slug: string): Promise<LiveTable> {
  // The records first: their 403 or 404 is the answer when there is one.
  const records = await client.get<{ data: CustomObjectRecord[]; pagination: { totalCount: number; hasMore: boolean } }>(
    `/objects/${encodeURIComponent(slug)}/records?limit=${LIVE_BLOCK_ROWS}`,
  );
  const entityType = `co_${slug}`;
  const [objects, definitions] = await Promise.all([
    client.get<{ data: CustomObject[] }>('/custom-objects'),
    client.get<{ data: CustomFieldDefinition[] }>(`/custom-fields?entityType=${encodeURIComponent(entityType)}`),
  ]);
  const object = objects.data.find((candidate) => candidate.slug === slug);
  const fields = definitions.data.filter(
    (field) => field.id !== object?.titleFieldId && !HIDDEN_FIELD_TYPES.has(field.fieldType),
  );
  return {
    title: object?.labelPlural ?? slug,
    objectType: entityType,
    columns: [
      { key: 'title', label: object?.labelSingular ?? slug, type: 'text' },
      ...fields.map((field) => ({
        key: `field:${field.slug}`,
        label: field.name,
        type: FIELD_TYPES[field.fieldType] ?? ('text' as const),
      })),
    ],
    rows: records.data.map((record) => ({
      id: record.id,
      cells: [record.title, ...fields.map((field) => objectCell(field, record.fields[field.slug]))],
    })),
    totalCount: records.pagination.totalCount,
    hasMore: records.pagination.hasMore,
  };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** The in-app page of a source. A chart's builder depends on the kind of report, once that is known. */
export function liveSourcePath(ref: LiveBlockRef, source?: LiveSource): string {
  switch (ref.kind) {
    case 'crm_list':
      return `/weldcrm/lists/${encodeURIComponent(ref.listId)}`;
    case 'sheet_table':
      return `/weldsheets/${encodeURIComponent(ref.sheetId)}`;
    case 'object_list':
      return `/objects/${encodeURIComponent(ref.slug)}`;
    case 'panel_chart':
      return reportBuilderHref(source?.kind === 'chart' ? source.report.kind : 'trends', ref.reportId);
  }
}

/** The in-app page of one row's record, where it has one. */
export function liveRecordPath(objectType: string, recordId: string): string | null {
  const id = encodeURIComponent(recordId);
  if (objectType === 'companies') return `/weldcrm/companies?stack=company:${id}:panel`;
  if (objectType === 'people') return `/weldcrm/people?stack=person:${id}:panel`;
  if (objectType.startsWith('co_')) return `/objects/${encodeURIComponent(objectType.slice(3))}/${id}`;
  return null;
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

/** The entity events that can change a table of these records (`rust/catalogs/entity-events.json`). */
const RECORD_TOPICS: Record<SheetDataObjectKey, readonly string[]> = {
  companies: ['company', 'customer'],
  people: ['person', 'contact'],
  leads: ['lead'],
  opportunities: ['opportunity'],
  quotes: ['quote'],
  tickets: ['ticket'],
  projects: ['project'],
  tasks: ['task', 'project_task', 'personal_task'],
  products: ['product'],
  orders: ['order'],
  invoices: ['invoice'],
  form_responses: ['form_response'],
};

/** The topics of one kind of record, for whatever shows such records by itself (a card on a whiteboard). */
export function recordTopics(objectType: SheetDataObjectKey): readonly string[] {
  return RECORD_TOPICS[objectType];
}

/**
 * The topics whose events mean the block may show old data. A chart's numbers
 * come from collected analytics, which publish no entity events: only a
 * change to the saved report itself is heard.
 */
export function liveTopicsOf(ref: LiveBlockRef, source: LiveSource | undefined): readonly string[] {
  const objectType = source?.kind === 'table' ? source.table.objectType : null;
  const records = objectType ? (RECORD_TOPICS[objectType as SheetDataObjectKey] ?? []) : [];
  switch (ref.kind) {
    case 'crm_list':
      return ['customer_list', ...records];
    case 'sheet_table':
      return ['sheet_data_source', 'sheet', ...records];
    case 'object_list':
      return [`co_${ref.slug}`];
    case 'panel_chart':
      return ['panel_report'];
  }
}

/**
 * Translated labels for the CRM grids' built-in columns and built-in customer
 * statuses. The column and status definitions are static data (and statuses
 * also come from the API with English names), so the labels are looked up here
 * at render time, by column id / status slug.
 */

import type { GridColumnDef } from '@/components/entity-grid';

type Translate = (path: string, params?: Record<string, unknown>) => string;

/** The `crm.*` group holding a grid's built-in column names. */
export type ColumnLabelGroup = 'companyColumns' | 'personColumns';

/** The locale key of a column's name: dots in the id (`team.email`) become underscores. */
export function columnLabelKey(group: ColumnLabelGroup, columnId: string): string {
  return `crm.${group}.${columnId.replace(/\./g, '_')}`;
}

/** `columns` with their names translated. Custom attributes keep the name the user gave them. */
export function translateColumnNames<TEntity>(
  columns: readonly GridColumnDef<TEntity>[],
  group: ColumnLabelGroup,
  t: Translate,
): GridColumnDef<TEntity>[] {
  return columns.map((column) => (column.isCustom ? column : { ...column, name: t(columnLabelKey(group, column.id)) }));
}

/** Slugs of the statuses every workspace has: their names are translated, a custom status keeps its own. */
const BUILT_IN_STATUS_SLUGS: ReadonlySet<string> = new Set([
  'prospect',
  'active',
  'inactive',
  'churned',
  'blacklisted',
  'suspended',
  'left_company',
]);

export function isBuiltInStatusSlug(slug: string): boolean {
  return BUILT_IN_STATUS_SLUGS.has(slug);
}

/** The label of a status: translated for a built-in slug, `fallback` (its own name) for a custom one. */
export function customerStatusLabel(slug: string, fallback: string, t: Translate): string {
  return isBuiltInStatusSlug(slug) ? t(`crm.customerStatus.${slug}`) : fallback;
}

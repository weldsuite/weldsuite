/**
 * Translated labels for the CRM grids' built-in columns and built-in customer
 * statuses. The column and status definitions are static data (and statuses
 * also come from the API with English names), so the labels are looked up here
 * at render time, by column id / status slug.
 */

import type { GridColumnDef, StatusStyle } from '@/components/entity-grid';

type Translate = (path: string, params?: Record<string, unknown>) => string;

/** The `crm.*` group holding a grid's built-in column names. */
export type ColumnLabelGroup = 'companyColumns' | 'personColumns';

/** The locale key of a column's name: dots in the id (`team.email`) become underscores. */
export function columnLabelKey(group: ColumnLabelGroup, columnId: string): string {
  return `crm.${group}.${columnId.replace(/\./g, '_')}`;
}

/** The locale group holding the option labels of a column's built-in `selectConfig`, if it has one. */
function selectLabelsKey(columnId: string): string | null {
  if (columnId === 'status') return 'crm.customerStatus';
  if (columnId === 'connectionStrength') return 'crm.connectionStrength';
  if (columnId === 'lifecycleStage') return 'crm.customers.customerSections.lifecycleStages';
  if (columnId.endsWith('.type')) return 'crm.interactionTypes';
  return null;
}

/** `config` with each option's label read from `<keyPrefix>.<option value>`; an option without a label keeps its own. */
function translateSelectConfig(config: Record<string, StatusStyle>, keyPrefix: string, t: Translate): Record<string, StatusStyle> {
  return Object.fromEntries(
    Object.entries(config).map(([value, style]) => {
      const label = t(`${keyPrefix}.${value}`);
      return [value, label && label !== `${keyPrefix}.${value}` ? { ...style, label } : style];
    }),
  );
}

/** `columns` with their names translated. Custom attributes keep the name the user gave them. */
export function translateColumnNames<TEntity>(
  columns: readonly GridColumnDef<TEntity>[],
  group: ColumnLabelGroup,
  t: Translate,
): GridColumnDef<TEntity>[] {
  return columns.map((column) => {
    if (column.isCustom) return column;
    const localized = { ...column, name: t(columnLabelKey(group, column.id)) };
    const optionsKey = selectLabelsKey(column.id);
    if (optionsKey && column.selectConfig) localized.selectConfig = translateSelectConfig(column.selectConfig, optionsKey, t);
    return localized;
  });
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

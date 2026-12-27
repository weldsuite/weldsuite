/** Custom fields of employees: their values as text, for lists, read-only rows and the export. */

import type { HrCustomField, HrCustomFieldFile } from '@weldsuite/app-api-client/domains/weldhr';
import { getLocale } from '@weldsuite/i18n';
import { asText } from '@weldsuite/text';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { CsvValue } from '@/lib/csv';
import { formatDate, formatMoney } from '../shared';

/** What formatting a value needs of its field, in the settings and in My HR alike. */
export type HrFieldDefinition = Pick<
  HrCustomField,
  'id' | 'name' | 'slug' | 'description' | 'fieldType' | 'options' | 'config' | 'required' | 'group' | 'sortOrder'
>;

export interface HrFieldLabels {
  yes: string;
  no: string;
  /** For a person who is no longer in the workspace. */
  unknownPerson: string;
}

export function hrFieldFile(value: unknown): HrCustomFieldFile | null {
  if (typeof value !== 'object' || value === null || !('name' in value)) return null;
  return value as HrCustomFieldFile;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

function optionLabel(field: HrFieldDefinition, value: string): string {
  return field.options?.find((option) => option.value === value)?.label ?? value;
}

/** The value as people read it; null when there is none. */
export function formatHrFieldValue(
  field: HrFieldDefinition,
  value: unknown,
  people: Record<string, string> | undefined,
  labels: HrFieldLabels,
): string | null {
  if (field.fieldType === 'boolean') return value === true ? labels.yes : labels.no;
  if (isEmpty(value)) return null;
  switch (field.fieldType) {
    case 'date':
      // Stored as a moment; only its day counts.
      return formatDate(asText(value).slice(0, 10));
    case 'number':
      return Number(value).toLocaleString(getIntlLocale(getLocale()));
    case 'currency':
      return formatMoney(Number(value), field.config.currency || 'EUR');
    case 'rating':
      return `${asText(value)}/${field.config.maxRating ?? 5}`;
    case 'single_select':
      return optionLabel(field, asText(value));
    case 'multi_select':
      return (Array.isArray(value) ? value : [value]).map((item) => optionLabel(field, asText(item))).join(', ');
    case 'file':
      return hrFieldFile(value)?.name ?? null;
    case 'user_ref':
      return people?.[asText(value)] ?? labels.unknownPerson;
    default:
      return asText(value);
  }
}

/** The value for a spreadsheet: numbers and dates it can calculate with, the rest as people read it. */
export function csvHrFieldValue(
  field: HrFieldDefinition,
  value: unknown,
  people: Record<string, string> | undefined,
  labels: HrFieldLabels,
): CsvValue {
  if (isEmpty(value)) return null;
  switch (field.fieldType) {
    case 'number':
    case 'currency':
    case 'rating':
      return Number(value);
    case 'date':
      return asText(value).slice(0, 10);
    default:
      return formatHrFieldValue(field, value, people, labels);
  }
}

/** Fields by section: the ones without first, then each section where its first field stands. */
export function hrFieldSections<T extends HrFieldDefinition>(fields: readonly T[]): { name: string | null; fields: T[] }[] {
  const sections = new Map<string | null, T[]>([[null, []]]);
  for (const field of fields) {
    const name = field.group?.trim() || null;
    const section = sections.get(name);
    if (section) section.push(field);
    else sections.set(name, [field]);
  }
  return [...sections].filter(([, list]) => list.length > 0).map(([name, list]) => ({ name, fields: list }));
}

import type { CustomFieldDefinition } from '@/lib/api/domains/settings';
import type { CustomObject } from '@/hooks/queries/use-custom-objects-queries';

/** The kinds of field a record can take its name from. */
const TITLE_TYPES = new Set(['text', 'email', 'url', 'phone', 'textarea']);

/** The field that names an object's records: the chosen one, else the first with text in it. */
export function titleFieldOf(
  object: Pick<CustomObject, 'titleFieldId'> | undefined,
  fields: CustomFieldDefinition[] | undefined,
): CustomFieldDefinition | undefined {
  const chosen = fields?.find((field) => field.id === object?.titleFieldId);
  if (chosen) return chosen;
  return [...(fields ?? [])]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .find((field) => TITLE_TYPES.has(field.fieldType));
}

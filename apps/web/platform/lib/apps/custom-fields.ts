import { userAppCustomFieldSchema, type UserAppCustomField } from '@weldsuite/app-api-client/schemas/user-apps';

export {
  userAppCustomFieldKey as customFieldKey,
  type UserAppCustomField,
} from '@weldsuite/app-api-client/schemas/user-apps';

/**
 * The custom fields an app's live manifest declares (`customFields`). The
 * server validated the manifest when it was deployed; an entry that doesn't
 * read as a field is left out rather than shown half-filled.
 */
export function declaredCustomFields(
  manifest: Record<string, unknown> | null | undefined,
): UserAppCustomField[] {
  const entries = manifest?.customFields;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const parsed = userAppCustomFieldSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

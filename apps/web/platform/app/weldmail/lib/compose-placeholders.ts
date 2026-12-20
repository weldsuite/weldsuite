// `{{token}}`, the form the compose "Insert variable" button writes.
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

/**
 * The `{{placeholder}}`s left in a mail about to be sent, each once, in the
 * order they appear. A send to one recipient fills the known ones in from the
 * CRM; see [placeholderWarning] for what is left.
 */
export function unfilledPlaceholders(...parts: ReadonlyArray<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const part of parts) {
    for (const match of (part ?? '').matchAll(PLACEHOLDER)) found.add(`{{${match[1]}}}`);
  }
  return [...found];
}

/** The variables the server fills on a send to one recipient (the "Insert variable" button's). */
const SEND_VARIABLES: ReadonlySet<string> = new Set(['first_name', 'last_name', 'full_name', 'email', 'company']);

/** The variables of `placeholders` that the send looks up in the CRM (`{{email}}` always comes from the address). */
export function placeholdersNeedingLookup(placeholders: readonly string[]): boolean {
  return placeholders.some((p) => {
    const key = p.slice(2, -2);
    return SEND_VARIABLES.has(key) && key !== 'email';
  });
}

export interface PlaceholderWarning {
  /** Go out exactly as written: with several recipients, or not a variable the send knows. */
  asWritten: string[];
  /** Are filled in, but the recipient has no value: go out blank. */
  blank: string[];
}

/**
 * What a send would do wrong with `placeholders`. The server fills the
 * variables only when To has one address; `filled` says which of them the
 * recipient has a value for (`null` when that could not be looked up: then
 * they may be blank).
 */
export function placeholderWarning(
  placeholders: readonly string[],
  recipientCount: number,
  filled: Readonly<Record<string, boolean>> | null,
): PlaceholderWarning {
  const warning: PlaceholderWarning = { asWritten: [], blank: [] };
  for (const placeholder of placeholders) {
    const key = placeholder.slice(2, -2);
    if (recipientCount !== 1 || !SEND_VARIABLES.has(key)) warning.asWritten.push(placeholder);
    else if (key !== 'email' && !filled?.[key]) warning.blank.push(placeholder);
  }
  return warning;
}

// `{{token}}`, the form the compose "Insert variable" button and email templates write.
const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/g;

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
export const SEND_VARIABLES: ReadonlySet<string> = new Set(['first_name', 'last_name', 'full_name', 'email', 'company']);

/** The variables of `placeholders` that the send looks up in the CRM (`{{email}}` always comes from the address). */
export function placeholdersNeedingLookup(placeholders: readonly string[]): boolean {
  return placeholders.some((p) => {
    const key = p.slice(2, -2);
    return SEND_VARIABLES.has(key) && key !== 'email';
  });
}

/** The server's answer for one recipient (`POST /mail-accounts/send-variables`). */
export interface SendVariablesAnswer {
  /** False when the sender may not read WeldCRM people: the CRM variables then go out as written. */
  crmAccess: boolean;
  /** Per variable, whether the recipient has a value for it (never the value). */
  filled: Readonly<Record<string, boolean>>;
}

export interface PlaceholderWarning {
  /** Go out exactly as written: with several recipients, or not a variable the send knows. */
  asWritten: string[];
  /** Go out as written because the sender may not read WeldCRM contacts. */
  noAccess: string[];
  /** Are filled in, but the recipient has no value: go out blank. */
  blank: string[];
}

/**
 * What a send would do wrong with `placeholders`. The server fills the
 * variables only when To has one address, and the CRM ones only for a sender
 * who may read WeldCRM contacts; `answer` is what it said for that recipient
 * (`null` when it could not be asked: then they may be blank).
 */
export function placeholderWarning(
  placeholders: readonly string[],
  recipientCount: number,
  answer: SendVariablesAnswer | null,
): PlaceholderWarning {
  const warning: PlaceholderWarning = { asWritten: [], noAccess: [], blank: [] };
  for (const placeholder of placeholders) {
    const key = placeholder.slice(2, -2);
    if (recipientCount !== 1 || !SEND_VARIABLES.has(key)) {
      warning.asWritten.push(placeholder);
    } else if (key !== 'email') {
      // `{{email}}` always comes from the address.
      if (answer && !answer.crmAccess) warning.noAccess.push(placeholder);
      else if (!answer?.filled[key]) warning.blank.push(placeholder);
    }
  }
  return warning;
}

/** The addresses a send goes to: the committed recipients plus a typed, not yet committed one. */
export function recipientsForSend(committed: readonly string[], typed: string): string[] {
  const pending = typed.trim();
  return pending ? [...committed, pending] : [...committed];
}

/**
 * The warning a send of `placeholders` to `to` needs, or `null` when it can
 * go. For one recipient it asks the server (`lookup`) which variables it can
 * fill; a failed lookup counts them as possibly blank.
 */
export async function checkPlaceholders(
  placeholders: readonly string[],
  to: readonly string[],
  lookup: (to: string[]) => Promise<SendVariablesAnswer>,
): Promise<PlaceholderWarning | null> {
  let answer: SendVariablesAnswer | null = null;
  if (to.length === 1 && placeholdersNeedingLookup(placeholders)) {
    answer = await lookup([...to]).catch(() => null);
  }
  const warning = placeholderWarning(placeholders, to.length, answer);
  const count = warning.asWritten.length + warning.noAccess.length + warning.blank.length;
  return count > 0 ? warning : null;
}

/** One sentence per kind of warning, each with `{placeholders}`. */
export interface PlaceholderWarningStrings {
  asWritten: string;
  noAccess: string;
  blank: string;
}

/** The confirm dialog's text for `warning`. */
export function placeholderWarningText(warning: PlaceholderWarning, strings: PlaceholderWarningStrings): string {
  return (['asWritten', 'noAccess', 'blank'] as const)
    .filter((kind) => warning[kind].length > 0)
    .map((kind) => strings[kind].replace('{placeholders}', warning[kind].join(', ')))
    .join(' ');
}

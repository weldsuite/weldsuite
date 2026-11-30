/**
 * What a journal entry says about where it came from (`journal_entries.source_type`).
 *
 * The raw value is a code (`invoice`, `bank_reconciliation`, `payment_fx_adjustment`...), so screens
 * show its translated name from `t.accounting.statusLabels.journalEntrySource`; a code the
 * dictionary does not know yet is shown as plain words (underscores replaced), never as the code.
 */

/** The translated names, as `t.accounting.statusLabels.journalEntrySource`. */
export type JournalSourceLabels = Record<string, string>;

export function journalSourceLabel(
  sourceType: string | null | undefined,
  labels: JournalSourceLabels,
): string {
  const code = sourceType?.trim() || 'manual';
  return labels[code] ?? code.replaceAll('_', ' ');
}

/** An internal record id (`tr_yKZT2k6zZd6TPh4CybuZJ`): a type prefix and a random body. */
const INTERNAL_ID = /^[a-z]{2,6}_[A-Za-z0-9]{10,}$/;

/**
 * What a journal row calls an entry: its number (JE-0002), or a free-text reference a person
 * typed when there is no number. The reference of generated entries is the internal transaction
 * id, which is never shown.
 */
export function journalEntryTitle(entry: {
  entryNumber?: string | null;
  reference?: string | null;
}): string | null {
  const number = entry.entryNumber?.trim();
  if (number) return number;
  const reference = entry.reference?.trim();
  return reference && !INTERNAL_ID.test(reference) ? reference : null;
}

/** The accessible name of a journal row: the number and the description, never the id. */
export function journalEntryLabel(entry: {
  entryNumber?: string | null;
  reference?: string | null;
  description?: string | null;
}): string {
  const title = journalEntryTitle(entry);
  const description = entry.description?.trim();
  return [title, description].filter(Boolean).join(' - ') || '—';
}

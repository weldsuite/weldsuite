import { getLocale } from '@weldsuite/i18n';

type Translate = (path: string, params?: Record<string, string | number>) => string;

/** Languages that write nouns with a capital anywhere in a sentence, so a label keeps its own. */
const CAPITAL_NOUNS = new Set<string>(['de', 'lb']);

/** A first word with only its first letter a capital: "Job", but not "VAT", "LinkedIn" or "T-shirt". */
const PLAIN_FIRST_WORD = /^\p{Lu}\p{Ll}+(?=$|[\s.])/u;

/**
 * The placeholder of an empty field with one of the app's own labels: "Set job
 * title…" for "Job title", and one ellipsis after an abbreviation ("Emp. no.").
 * A label at the start of the sentence keeps its capital ("Functietitel
 * instellen…"). A field that users name themselves is shown as they wrote it:
 * use `sweep.entities.setFieldPlaceholder` for those.
 */
export function setFieldPlaceholder(t: Translate, label: string): string {
  const name = label.endsWith('.') ? label.slice(0, -1) : label;
  const lower = CAPITAL_NOUNS.has(getLocale())
    ? name
    : name.replace(PLAIN_FIRST_WORD, (word) => word.toLocaleLowerCase());
  const text = t('sweep.entities.setFieldPlaceholder', { label: lower });
  return text.startsWith(lower) ? name + text.slice(lower.length) : text;
}

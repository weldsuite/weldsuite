/**
 * Small text helpers for the labels components read from `UiLabelsProvider`.
 * The library has no i18n runtime of its own: these fill `{name}`
 * placeholders and pick a CLDR plural form for the locale the app passes in
 * (`UiLabels.locale`).
 */

/** Text with a singular and a plural form, both with a `{count}` placeholder. */
export interface PluralText {
  one: string
  other: string
}

/** Replaces every `{name}` in `template` with `values.name`; unknown names stay as they are. */
export function fillTemplate(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  )
}

const pluralRulesCache = new Map<string, Intl.PluralRules>()

function pluralRules(locale: string): Intl.PluralRules {
  let rules = pluralRulesCache.get(locale)
  if (!rules) {
    try {
      rules = new Intl.PluralRules(locale)
    } catch {
      rules = new Intl.PluralRules("en-US")
    }
    pluralRulesCache.set(locale, rules)
  }
  return rules
}

/**
 * The form of `text` for `count` in `locale`, with `{count}` (formatted for the
 * locale) and any other `values` filled in.
 */
export function pluralText(
  locale: string,
  count: number,
  text: PluralText,
  values: Readonly<Record<string, string | number>> = {},
): string {
  const form = pluralRules(locale).select(count) === "one" ? text.one : text.other
  return fillTemplate(form, { ...values, count: formatNumber(locale, count) })
}

/** `items` as a list in `locale` ("a, b, and c" / "a, b en c"). */
export function formatList(locale: string, items: readonly string[]): string {
  try {
    return new Intl.ListFormat(locale).format(items)
  } catch {
    return new Intl.ListFormat("en-US").format(items)
  }
}

/** `value` formatted for `locale` (falls back to US English for an unknown tag). */
export function formatNumber(locale: string, value: number, options?: Intl.NumberFormatOptions): string {
  try {
    return new Intl.NumberFormat(locale, options).format(value)
  } catch {
    return new Intl.NumberFormat("en-US", options).format(value)
  }
}

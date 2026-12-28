/** Dates as people read and type them in a language, for `DateInput`. Dates are "YYYY-MM-DD" text. */

type DatePart = "day" | "month" | "year"

export interface DateStyle {
  /** BCP 47 tag whose order and words a date follows. */
  locale: string
  /** The user's own format, like "DD/MM/YYYY". It goes before the locale's. */
  pattern?: string
}

const PATTERN_PARTS: Record<string, DatePart> = { DD: "day", MM: "month", YYYY: "year" }

const pad = (value: number, length: number) => String(value).padStart(length, "0")

/** "YYYY-MM-DD" at local midnight, or undefined when it is not a day (30 February). Anything after the day is ignored. */
export function isoToDate(iso: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return undefined
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(2000, 0, 1)
  date.setFullYear(year, month - 1, day)
  return date.getMonth() === month - 1 && date.getDate() === day ? date : undefined
}

/** The local calendar day of a date as "YYYY-MM-DD". */
export function dateToIso(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`
}

/** A date as lists show it: "Dec 27, 2026", "27 dec 2026", or in the user's own format. */
export function dateToRead(iso: string, style: DateStyle): string {
  if (style.pattern) return dateInFigures(iso, style)
  const date = isoToDate(iso)
  return date ? date.toLocaleDateString(style.locale, { day: "numeric", month: "short", year: "numeric" }) : ""
}

/** The order of day, month and year, and what is written between them. */
function numericParts({ locale, pattern }: DateStyle): { order: DatePart[]; separator: string } {
  const match = pattern && /^(DD|MM|YYYY)(\D)(DD|MM|YYYY)\2(DD|MM|YYYY)$/.exec(pattern)
  if (match) {
    const [, first = "", separator = "-", second = "", third = ""] = match
    return { order: [first, second, third].map((part) => PATTERN_PARTS[part] ?? "day"), separator }
  }
  const parts = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(
    new Date(2000, 11, 31),
  )
  const order = parts.map((part) => part.type).filter((type): type is DatePart => type === "day" || type === "month" || type === "year")
  const firstField = parts.findIndex((part) => part.type === order[0])
  const separator = parts[firstField + 1]?.value.trim() || "-"
  return { order, separator }
}

/** A date in figures, to edit: "12/27/2026", "27-12-2026". */
export function dateInFigures(iso: string, style: DateStyle): string {
  const date = isoToDate(iso)
  if (!date) return ""
  const { order, separator } = numericParts(style)
  const text = { day: pad(date.getDate(), 2), month: pad(date.getMonth() + 1, 2), year: pad(date.getFullYear(), 4) }
  return order.map((part) => text[part]).join(separator)
}

/** How to type a date, in the language's own letters: "mm/dd/yyyy", "dd-mm-jjjj". */
export function dateTypingHint(style: DateStyle): string {
  const { order, separator } = numericParts(style)
  const { locale } = style
  const names = new Intl.DisplayNames(locale, { type: "dateTimeField" })
  const hint = (part: DatePart) => (names.of(part) ?? part).charAt(0).toLocaleLowerCase(locale).repeat(part === "year" ? 4 : 2)
  return order.map(hint).join(separator)
}

/** "26" is 2026 and "85" is 1985: up to twenty years ahead, else the past. */
function fullYear(text: string): number {
  const year = Number(text)
  if (text.length !== 2) return year
  const now = new Date().getFullYear()
  const inThisCentury = now - (now % 100) + year
  return inThisCentury > now + 20 ? inThisCentury - 100 : inThisCentury
}

/**
 * The date someone typed, as "YYYY-MM-DD", or null when it isn't one (yet).
 * Reads the style's order with any separator, and "YYYY-MM-DD" in
 * every language.
 */
export function parseDateText(text: string, style: DateStyle): string | null {
  const fields = text.split(/\D+/).filter(Boolean)
  if (fields.length !== 3) return null
  const order: DatePart[] = fields[0]?.length === 4 ? ["year", "month", "day"] : numericParts(style).order
  const typed = { day: "", month: "", year: "" }
  order.forEach((part, index) => {
    typed[part] = fields[index] ?? ""
  })
  if ((typed.year.length !== 2 && typed.year.length !== 4) || typed.month.length > 2 || typed.day.length > 2) return null
  const iso = `${pad(fullYear(typed.year), 4)}-${pad(Number(typed.month), 2)}-${pad(Number(typed.day), 2)}`
  return isoToDate(iso) ? iso : null
}

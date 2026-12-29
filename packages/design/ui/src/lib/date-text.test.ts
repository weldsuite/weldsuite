import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { dateInFigures, dateToRead, dateTypingHint, dateToIso, isoToDate, parseDateText } from "./date-text"

describe("date text", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 28) })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ["en-US", "Dec 27, 2026", "12/27/2026", "mm/dd/yyyy"],
    ["nl-NL", "27 dec 2026", "27-12-2026", "dd-mm-jjjj"],
    ["de-DE", "27. Dez. 2026", "27.12.2026", "tt.mm.jjjj"],
    ["fr-FR", "27 déc. 2026", "27/12/2026", "jj/mm/aaaa"],
  ])("writes a date the way %s does", (locale, words, figures, hint) => {
    expect(dateToRead("2026-12-27", { locale })).toBe(words)
    expect(dateInFigures("2026-12-27", { locale })).toBe(figures)
    expect(dateTypingHint({ locale })).toBe(hint)
  })

  it("reads what it writes, in every language of the app's kind of formats", () => {
    for (const locale of ["en-US", "nl-NL", "es-ES", "fr-FR", "de-DE", "bg-BG", "hu-HU", "sv-SE", "lt-LT", "hr-HR", "lv-LV"]) {
      expect(parseDateText(dateInFigures("2026-12-07", { locale }), { locale })).toBe("2026-12-07")
    }
  })

  it("goes by the user's own format first", () => {
    const style = { locale: "en-US", pattern: "DD/MM/YYYY" }
    expect(dateToRead("2027-01-26", style)).toBe("26/01/2027")
    expect(dateTypingHint(style)).toBe("dd/mm/yyyy")
    expect(parseDateText("3/4/2026", style)).toBe("2026-04-03")
    expect(dateInFigures("2027-01-26", { locale: "nl-NL", pattern: "YYYY-MM-DD" })).toBe("2027-01-26")
  })

  it("follows the language's order, with any separator and without zeros", () => {
    expect(parseDateText("3/4/2026", { locale: "en-US" })).toBe("2026-03-04")
    expect(parseDateText("3 4 2026", { locale: "nl-NL" })).toBe("2026-04-03")
    expect(parseDateText("2026-04-03", { locale: "en-US" })).toBe("2026-04-03")
  })

  it("takes a year of two figures as the nearest one", () => {
    expect(parseDateText("1-2-27", { locale: "nl-NL" })).toBe("2027-02-01")
    expect(parseDateText("1-2-85", { locale: "nl-NL" })).toBe("1985-02-01")
  })

  it.each(["", "27", "27-12", "27-12-2", "27-12-202", "30-2-2026", "31-31-2026", "tomorrow"])("does not take %j for a date", (text) => {
    expect(parseDateText(text, { locale: "nl-NL" })).toBeNull()
  })

  it("keeps the calendar day in every time zone", () => {
    expect(dateToIso(isoToDate("2026-03-29")!)).toBe("2026-03-29")
    expect(dateToIso(isoToDate("2026-03-29T23:30:00.000Z")!)).toBe("2026-03-29")
  })
})

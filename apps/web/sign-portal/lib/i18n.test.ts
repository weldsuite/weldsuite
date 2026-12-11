import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { handKeptLanguages, pickerLanguages } from '@weldsuite/i18n/locales/config'
import { signPortal as nl } from '@weldsuite/i18n/locales/nl/sign-portal'
import {
  english,
  fill,
  intlLocale,
  isLocale,
  languageName,
  loadDictionary,
  loadedDictionary,
  LOCALES,
  localeFromAcceptLanguage,
  localeOrDefault,
  plural,
  type Dictionary,
  type Locale,
  type PluralForms,
} from './i18n'

const localesDir = join(__dirname, 'locales')

/** A generated file as it is on disk. */
function generatedFile(locale: Locale): Dictionary {
  return JSON.parse(readFileSync(join(localesDir, `${locale}.json`), 'utf8')) as Dictionary
}

describe('portal languages', () => {
  it('are all the languages WeldSuite speaks, in the order of the language switch', () => {
    expect(LOCALES).toEqual(pickerLanguages)
    expect(LOCALES).toHaveLength(40)
    expect(LOCALES[0]).toBe('en')
    expect(isLocale('de')).toBe(true)
    expect(isLocale('cnr')).toBe(true)
    expect(isLocale('xx')).toBe(false)
    expect(isLocale('toString')).toBe(false)
  })

  it('has a generated file for every language that is not hand-kept, and no other', () => {
    const files = readdirSync(localesDir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length))
    const expected = LOCALES.filter((locale) => !handKeptLanguages.includes(locale))
    expect(files.sort()).toEqual([...expected].sort())
  })

  it('takes the first Accept-Language the portal speaks, else English', () => {
    expect(localeFromAcceptLanguage('nl-NL,nl;q=0.9,en;q=0.8')).toBe('nl')
    expect(localeFromAcceptLanguage('de-DE, nl;q=0.8')).toBe('de')
    expect(localeFromAcceptLanguage('pl-PL,pl;q=0.9')).toBe('pl')
    expect(localeFromAcceptLanguage('ja-JP, fr;q=0.5')).toBe('fr')
    expect(localeFromAcceptLanguage('ja-JP')).toBe('en')
    expect(localeFromAcceptLanguage(null)).toBe('en')
  })

  it('reads Norwegian Bokmål and Nynorsk as Norwegian', () => {
    expect(localeFromAcceptLanguage('nb-NO,nb;q=0.9,en;q=0.5')).toBe('no')
    expect(localeOrDefault('nb-NO')).toBe('no')
    expect(localeOrDefault('nn')).toBe('no')
  })

  it("uses the recipient's language when the portal speaks it, else English", () => {
    expect(localeOrDefault('nl')).toBe('nl')
    expect(localeOrDefault('nl-BE')).toBe('nl')
    expect(localeOrDefault('de')).toBe('de')
    expect(localeOrDefault('ja')).toBe('en')
    expect(localeOrDefault(null)).toBe('en')
  })

  it('names each language in its own words', () => {
    expect(languageName('en')).toBe('English')
    expect(languageName('de')).toBe('Deutsch')
    for (const locale of LOCALES) expect(languageName(locale)).toMatch(/\S/)
  })

  it('formats dates per language, English as before', () => {
    expect(intlLocale('en')).toBe('en-GB')
    expect(intlLocale('nl')).toBe('nl-NL')
    expect(intlLocale('no')).toBe('nb-NO')
    const march = new Date(2026, 2, 5)
    expect(new Intl.DateTimeFormat(intlLocale('de'), { month: 'long' }).format(march)).toBe('März')
    expect(new Intl.DateTimeFormat(intlLocale('en'), { day: 'numeric', month: 'numeric' }).format(march)).toBe('05/03')
  })
})

describe('loading a language', () => {
  it('gives a German signer the German file', async () => {
    const locale = localeFromAcceptLanguage('de-DE,de;q=0.9')
    const t = await loadDictionary(locale)
    expect(t).toEqual(generatedFile('de'))
    expect(t).not.toEqual(english)
  })

  it('gives a Polish recipient the Polish file', async () => {
    const t = await loadDictionary(localeOrDefault('pl'))
    expect(t).toEqual(generatedFile('pl'))
    expect(t).not.toEqual(english)
  })

  it('gives a Dutch signer the hand-kept Dutch text', async () => {
    expect(await loadDictionary('nl')).toBe(nl)
  })

  it('loads a language once, and has it at hand afterwards', async () => {
    const first = await loadDictionary('sv')
    expect(loadedDictionary('sv')).toBe(first)
    expect(await loadDictionary('sv')).toBe(first)
    expect(loadedDictionary('en')).toBe(english)
  })
})

describe('fill', () => {
  it('puts each value in its place', () => {
    expect(fill(english.consent.intro, { sender: 'Ann', title: 'Lease' })).toBe('Ann asked you to review and sign "Lease".')
    expect(fill(english.sign.page, { page: 2, total: 5 })).toBe('Page 2 of 5')
  })

  it('leaves a name without a value, and never reads a value as a template', () => {
    expect(fill('Hi {name}', {})).toBe('Hi {name}')
    expect(fill('{a} and {b}', { a: '{b}', b: '$& x' })).toBe('{b} and $& x')
  })
})

describe('plural', () => {
  it('picks the English form', () => {
    expect(plural(english.sign.fieldsLeft, 1, 'en')).toBe('1 required field left')
    expect(plural(english.sign.fieldsLeft, 3, 'en')).toBe('3 required fields left')
  })

  it('picks few and many in Polish', () => {
    const forms: PluralForms = { one: '{count} pole', few: '{count} pola', many: '{count} pól', other: '{count} pola' }
    expect(plural(forms, 1, 'pl')).toBe('1 pole')
    expect(plural(forms, 3, 'pl')).toBe('3 pola')
    expect(plural(forms, 5, 'pl')).toBe('5 pól')
    expect(plural(forms, 22, 'pl')).toBe('22 pola')
  })

  it('picks few in Czech', () => {
    const forms: PluralForms = { one: 'zbývá {count} pole', few: 'zbývají {count} pole', other: 'zbývá {count} polí' }
    expect(plural(forms, 1, 'cs')).toBe('zbývá 1 pole')
    expect(plural(forms, 4, 'cs')).toBe('zbývají 4 pole')
    expect(plural(forms, 7, 'cs')).toBe('zbývá 7 polí')
  })

  it('falls back to other when the language needs a form the group lacks', () => {
    expect(plural(english.sign.fieldsLeft, 5, 'pl')).toBe('5 required fields left')
  })
})

const PLURAL_KEYS = new Set(['zero', 'one', 'two', 'few', 'many', 'other'])

function isPluralGroup(value: unknown): value is PluralForms {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'other' in value && Object.keys(value).every((key) => PLURAL_KEYS.has(key))
}

/** Every text of a dictionary by path; a plural group is one entry per form (`path#one`, `path#few`, ...). Fails on anything but text. */
function texts(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (isPluralGroup(value)) return Object.entries(value).map(([form, text]) => [`${path}#${form}`, text as string])
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => texts(inner, path ? `${path}.${key}` : key))
  }
  throw new Error(`${path} is not text: ${typeof value}`)
}

/** The same paths, with a plural group as one path. */
function shape(value: unknown, path = ''): string[] {
  if (typeof value === 'string' || isPluralGroup(value)) return [path]
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => shape(inner, path ? `${path}.${key}` : key))
  throw new Error(`${path} is not text: ${typeof value}`)
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('every language', () => {
  const all = () => Promise.all(LOCALES.map(async (locale) => [locale, await loadDictionary(locale)] as const))
  const englishTexts = new Map(texts(english))

  it('is plain text in the shape English has', async () => {
    for (const [locale, t] of await all()) expect(shape(t), locale).toEqual(shape(english))
  })

  it('keeps the values English fills in', async () => {
    for (const [locale, t] of await all()) {
      for (const [path, text] of texts(t)) {
        const group = path.split('#')[0]
        const source = englishTexts.get(path) ?? englishTexts.get(`${group}#other`) ?? ''
        expect(placeholders(text), `${locale} ${path}`).toEqual(placeholders(source))
      }
    }
  })

  it('has {count} in every plural form, and only the forms its language uses', async () => {
    for (const [locale, t] of await all()) {
      const used = new Set(new Intl.PluralRules(intlLocale(locale)).resolvedOptions().pluralCategories)
      for (const [path, text] of texts(t).filter(([key]) => key.includes('#'))) {
        expect(text, `${locale} ${path}`).toContain('{count}')
        expect(used.has(path.split('#')[1] as Intl.LDMLPluralRule), `${locale} ${path}`).toBe(true)
      }
    }
  })
})

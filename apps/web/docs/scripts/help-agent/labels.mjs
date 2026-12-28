// Renamed labels, found without AI: a string whose key stayed and whose value
// changed (packages/core/i18n/src/locales), and the guides in that language
// that still show the old one.

/** @typedef {{ lang: string, key: string, from: string, to: string, file: string }} Rename */

const LOCALE_FILE = /^packages\/core\/i18n\/src\/locales\/(en|nl)\/([\w-]+)\.ts$/

const KEY = /^(?:(['"])([^'"]+)\1|([\w$]+)): */
const VALUE = /^(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"),?$/

/** A `key: 'value'` line of a locale file. @param {string} line */
export function localeEntry(line) {
  const text = line.trim()
  const key = KEY.exec(text)
  const value = key && VALUE.exec(text.slice(key[0].length))
  if (!value) return null
  return { key: key[2] ?? key[3] ?? '', value: (value[1] ?? value[2] ?? '').replaceAll(/\\(.)/g, '$1') }
}

/** Values that read as a label on screen: short, and no sentence or placeholder. @param {string} value */
export function isLabel(value) {
  return value.length >= 3 && value.length <= 60 && !/[{}\n]/.test(value) && !/[.!?:]$/.test(value) && /\p{L}/u.test(value)
}

/**
 * The runs of changed lines in a diff: what each removed and what it added.
 * @param {string} text
 */
function changedRuns(text) {
  /** @type {{ removed: string[], added: string[] }[]} */
  const runs = []
  let previous = ' '
  for (const line of text.split('\n')) {
    const sign = line[0] ?? ' '
    const startsRun = sign === '-' ? previous !== '-' : sign === '+' && previous !== '-' && previous !== '+'
    if (startsRun) runs.push({ removed: [], added: [] })
    if (sign === '-') runs.at(-1)?.removed.push(line.slice(1))
    if (sign === '+') runs.at(-1)?.added.push(line.slice(1))
    previous = sign
  }
  return runs
}

/** Entries that kept their key and got another value. @param {{ removed: string[], added: string[] }} run */
function changedEntries({ removed, added }) {
  const old = removed.flatMap((line) => localeEntry(line) ?? [])
  return added.flatMap((line) => {
    const entry = localeEntry(line)
    const index = old.findIndex(({ key }) => key === entry?.key)
    if (!entry || index < 0) return []
    const [before] = old.splice(index, 1)
    return before && before.value !== entry.value ? [{ key: entry.key, from: before.value, to: entry.value }] : []
  })
}

/**
 * Labels renamed in the English and Dutch text. Within a run of changed
 * lines, a removed and an added line with the same key are one rename.
 * @param {import('./diff.mjs').DiffFile[]} files
 * @returns {Rename[]}
 */
export function renamesOf(files) {
  return files.flatMap((file) => {
    const lang = LOCALE_FILE.exec(file.path)?.[1]
    if (!lang) return []
    return changedRuns(file.text)
      .flatMap(changedEntries)
      .filter(({ from, to }) => isLabel(from) && isLabel(to))
      .map((change) => ({ lang, ...change, file: file.path }))
  })
}

/** The help sections of an app's files: `weldcrm`, `settings`. Null when it can be any. @param {string} path */
export function sectionOf(path) {
  const locale = LOCALE_FILE.exec(path)?.[2]
  if (locale) {
    const app = /^weld[a-z]+/.exec(locale)?.[0]
    if (app) return app
    return LOCALE_SECTIONS[locale.split('-')[0] ?? ''] ?? null
  }
  return /^apps\/web\/platform\/app\/(weld[a-z]+|settings)\//.exec(path)?.[1] ?? null
}

/** Locale files whose name isn't their app's. @type {Record<string, string>} */
const LOCALE_SECTIONS = {
  crm: 'weldcrm',
  desk: 'welddesk',
  helpdesk: 'welddesk',
  flow: 'weldflow',
  projects: 'weldflow',
  task: 'weldflow',
  mail: 'weldmail',
  host: 'weldhost',
  reach: 'weldreach',
  social: 'weldsocial',
  settings: 'settings',
}

/**
 * Guides that show a renamed label the way guides write one, in bold. Only
 * where the label can't mean something else: the old text is gone from its
 * locale file, and the guide is in that file's part of the help center.
 *
 * @param {Rename[]} renames
 * @param {import('./guides.mjs').Guide[]} guides
 * @param {(file: string) => string} localeSource the locale file after the change
 */
export function renameEdits(renames, guides, localeSource) {
  /** @type {{ file: string, from: string, to: string }[]} */
  const edits = []
  const seen = new Set()
  for (const { lang, from, to, file } of renames) {
    const section = sectionOf(file)
    if (!section || seen.has(`${lang}\n${section}\n${from}`)) continue
    // Two new names for one old one: which is meant takes a reader.
    if (new Set(renames.filter((r) => r.from === from && r.file === file).map((r) => r.to)).size > 1) continue
    const stillThere = localeSource(file)
      .split('\n')
      .some((line) => localeEntry(line)?.value === from)
    if (stillThere) continue
    seen.add(`${lang}\n${section}\n${from}`)
    for (const guide of guides) {
      if (guide.lang === lang && guide.section === section && guide.source.includes(`**${from}**`)) {
        edits.push({ file: guide.file, from, to })
      }
    }
  }
  return { edits }
}

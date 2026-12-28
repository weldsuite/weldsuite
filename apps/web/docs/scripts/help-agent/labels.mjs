// Renamed labels, found without AI: a string whose key stayed and whose value
// changed (packages/core/i18n/src/locales), and the guides in that language
// that still show the old one.

/** @typedef {{ lang: string, key: string, from: string, to: string, file: string }} Rename */

const LOCALE_FILE = /^packages\/core\/i18n\/src\/locales\/(en|nl)\/([\w-]+)\.ts$/

const ENTRY = /^\s*(?:'([^']+)'|"([^"]+)"|([\w$]+))\s*:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"),?\s*$/

/** A `key: 'value'` line of a locale file. @param {string} line */
export function localeEntry(line) {
  const match = ENTRY.exec(line)
  if (!match) return null
  const value = match[4] ?? match[5] ?? ''
  return { key: match[1] ?? match[2] ?? match[3] ?? '', value: value.replaceAll(/\\(.)/g, '$1') }
}

/** Values that read as a label on screen: short, and no sentence or placeholder. @param {string} value */
export function isLabel(value) {
  return value.length >= 3 && value.length <= 60 && !/[{}\n]/.test(value) && !/[.!?:]$/.test(value) && /\p{L}/u.test(value)
}

/**
 * Labels renamed in the English and Dutch text. Within a run of changed lines, a
 * removed and an added line with the same key are one rename.
 * @param {import('./diff.mjs').DiffFile[]} files
 * @returns {Rename[]}
 */
export function renamesOf(files) {
  /** @type {Rename[]} */
  const renames = []
  for (const file of files) {
    const lang = LOCALE_FILE.exec(file.path)?.[1]
    if (!lang) continue
    /** @type {{ key: string, value: string }[]} */
    let removed = []
    let adding = false
    for (const line of file.text.split('\n')) {
      const entry = localeEntry(line.slice(1))
      if (line.startsWith('-')) {
        if (adding) removed = []
        adding = false
        if (entry) removed.push(entry)
      } else if (line.startsWith('+')) {
        adding = true
        const index = entry ? removed.findIndex((old) => old.key === entry.key) : -1
        const old = removed[index]
        if (!entry || !old) continue
        removed.splice(index, 1)
        if (old.value !== entry.value && isLabel(old.value) && isLabel(entry.value)) {
          renames.push({ lang, key: entry.key, from: old.value, to: entry.value, file: file.path })
        }
      } else {
        removed = []
        adding = false
      }
    }
  }
  return renames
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

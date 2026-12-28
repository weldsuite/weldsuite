// What a draft wants to change, as data: text to replace in a guide, or a
// page to add. A draft waits until its pull request is merged, so it is
// applied to the help center as it is then, and checked again.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { LANGUAGES, NAVIGATION, withNavigationLink } from './guides.mjs'

/**
 * @typedef {{ type: 'replace', file: string, find: string, replace: string, all?: boolean }} Replace
 * @typedef {{ type: 'create', file: string, url: string, title: string, source: string }} Create
 * @typedef {Replace | Create} Operation
 */

/** Only guides: never a path a model made up. @param {string} file */
function isGuideFile(file) {
  return LANGUAGES.some(({ dir }) => file.startsWith(`${dir}/`)) && file.endsWith('.md') && path.posix.normalize(file) === file
}

/** @param {string} text @param {RegExp} pattern */
const captures = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1] ?? '')

const TAGS = new Set(['callout', 'figure', 'video', 'quick-links', 'quick-link', 'screenshot', '.lead'])

/**
 * Why this text can't go into a guide, or null. The help site's own tests
 * check the pages again before anything is published.
 * @param {string} text what the draft adds
 * @param {{ repo: string, urls: Set<string> }} site
 */
export function problemWith(text, { repo, urls }) {
  if (/\bweldsuite\.org\b/.test(text)) return 'names weldsuite.org'
  if (/<\/?(?:script|iframe|img|a|style)\b/i.test(text)) return 'contains HTML'
  const tag = captures(text, /\{%[\s/]*([\w.-]+)/g).find((name) => !TAGS.has(name))
  if (tag) return `uses the unknown tag "${tag}"`
  const open = captures(text, /\{%\s*(callout|quick-links)\b/g).length
  const closed = captures(text, /\{%\s*\/\s*(callout|quick-links)\b/g).length
  if (open !== closed) return 'leaves a tag open'
  const asset = captures(text, /\b(?:src|poster)="([^"]*)"/g).find(
    (src) => !/^\/(?:images|videos)\/help\/[\w.-]+$/.test(src) || !existsSync(path.join(repo, 'apps/web/docs/public', src)),
  )
  if (asset !== undefined) return `shows "${asset}", which does not exist`
  const links = [...captures(text, /\]\(([^)\s]*)/g), ...captures(text, /\bhref="([^"]*)"/g)]
  const dead = links.find((href) => !href.startsWith('#') && !urls.has(href.split('#')[0] ?? ''))
  return dead === undefined ? null : `links to "${dead}", which is not a help page`
}

/**
 * @typedef {{ repo: string, urls: Set<string>, read: (file: string) => string | null }} Site
 * @typedef {{ problem: string } | { files: [string, string][] }} Outcome
 */

/** @param {Create} op @param {Site} site @returns {Outcome} */
function createPage(op, site) {
  if (site.read(op.file) !== null) return { problem: 'exists already' }
  const problem = problemWith(op.source, site)
  if (problem) return { problem }
  // The navigation lists the English pages.
  if (!op.file.startsWith(`${LANGUAGES[0]?.dir}/`)) return { files: [[op.file, op.source]] }
  const navigation = withNavigationLink(site.read(NAVIGATION) ?? '', op.url, op.title)
  if (navigation === null) return { problem: 'has no place in the navigation' }
  return { files: [[op.file, op.source], [NAVIGATION, navigation]] }
}

/** @param {Replace} op @param {Site} site @returns {Outcome} */
function replaceText(op, site) {
  const parts = op.find === '' ? [] : (site.read(op.file) ?? '').split(op.find)
  if (parts.length < 2) return { problem: 'no longer has the text to replace' }
  if (parts.length > 2 && !op.all) return { problem: 'has the text to replace more than once' }
  const problem = problemWith(op.replace, site)
  return problem ? { problem } : { files: [[op.file, parts.join(op.replace)]] }
}

/**
 * Applies a draft to the guides in memory.
 * @param {Operation[]} operations
 * @param {Site} site
 */
export function applyOperations(operations, { repo, urls, read }) {
  /** @type {Map<string, string>} */
  const files = new Map()
  /** @type {Operation[]} */
  const applied = []
  /** @type {{ file: string, reason: string }[]} */
  const skipped = []
  // Each change sees the ones before it, and may link to the draft's new pages.
  const created = operations.flatMap((op) => (op.type === 'create' ? [op.url] : []))
  const site = { repo, urls: new Set([...urls, ...created]), read: (/** @type {string} */ file) => files.get(file) ?? read(file) }

  for (const op of operations) {
    /** @type {Outcome} */
    let outcome = { problem: 'is not a guide' }
    if (isGuideFile(op.file)) outcome = op.type === 'create' ? createPage(op, site) : replaceText(op, site)
    if ('problem' in outcome) {
      skipped.push({ file: op.file, reason: outcome.problem })
      continue
    }
    for (const [file, source] of outcome.files) files.set(file, source)
    applied.push(op)
  }
  return { files, applied, skipped }
}

/** @param {string} repo */
export const readerOf = (repo) => (/** @type {string} */ file) => {
  const full = path.join(repo, file)
  return existsSync(full) ? readFileSync(full, 'utf8').replaceAll('\r\n', '\n') : null
}

/** @param {string} repo @param {Map<string, string>} files */
export function writeFiles(repo, files) {
  for (const [file, source] of files) {
    const full = path.join(repo, file)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, source)
  }
}

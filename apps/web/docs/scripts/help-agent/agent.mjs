#!/usr/bin/env node
/**
 * Keeps the help center in step with pull requests (.github/workflows/help-center.yml).
 *
 *   node agent.mjs draft [--ai]
 *   node agent.mjs hash
 *   node agent.mjs apply
 *   node agent.mjs body  < commit messages, separated by NUL
 *
 * It works in `.help-center/` at the repository's root. It reads `pull.json`
 * ({ number, title, body, from, to }, the last two the commits the change is
 * between) and writes `draft.json`, `comment.md` (empty when there is nothing
 * to say) and `message.txt`, the commit message of an applied draft.
 *
 * `draft` reads a pull request and says what it means for the guides. It
 * always finds renamed labels, which costs nothing. With --ai it also asks a
 * model (model.mjs), which needs MISTRAL_API_KEY. `apply` writes a draft into
 * this checkout's guides. Plain Node, no install; nothing of the pull request
 * runs.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { diffForPrompt, parseDiff, visibleFiles } from './diff.mjs'
import { loadGuides } from './guides.mjs'
import { localeEntry, renameEdits, renamesOf } from './labels.mjs'
import { draftWithModel } from './model.mjs'
import { applyOperations, readerOf, writeFiles } from './operations.mjs'
import { commentFor, commitMessageFor, updatesBody } from './report.mjs'

/**
 * @typedef {{ number: number, title: string, body: string }} Pull
 * @typedef {{
 *   pull: Pull, operations: import('./operations.mjs').Operation[], skipped: { file: string, reason: string }[],
 *   doubtful: { file: string, from: string, to: string }[],
 *   changelog: { en: string, nl: string } | null, reason: string, cost: number,
 * }} Draft
 */

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')

/** @param {string} repo @param {string[]} args */
const git = (repo, args) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 1024 ** 3, stdio: ['ignore', 'pipe', 'pipe'] })

/** @param {string} repo @param {string} commit @param {string} file */
function fileAt(repo, commit, file) {
  try {
    return git(repo, ['show', `${commit}:${file}`]).replaceAll('\r\n', '\n')
  } catch {
    return null
  }
}

/** @param {string} repo @param {{ from: string, to: string }} change */
function changedFiles(repo, { from, to }) {
  if (![from, to].every((commit) => /^[0-9a-f]{40}$/.test(commit))) throw new Error('from and to must be full commit ids')
  return parseDiff(git(repo, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=1', from, to, '--']))
}

/** The locale files that have a label at a commit. @param {string} repo @param {string} commit */
const labelFinder = (repo, commit) => (/** @type {string} */ lang, /** @type {string} */ label) => {
  const dir = `packages/core/i18n/src/locales/${lang}/`
  try {
    // Quotes in a locale file are escaped: look for the longest part without one.
    const part = label.split(/['"\\]/).sort((a, b) => b.length - a.length)[0] ?? label
    const found = git(repo, ['grep', '-F', '--no-color', '-z', '-e', part, commit, '--', dir])
    return found.split('\n').flatMap((line) => {
      const [name = '', text = ''] = line.split('\0')
      return localeEntry(text)?.value === label ? [name.slice(commit.length + 1)] : []
    })
  } catch {
    // git grep ends with 1 when nothing matches.
    return []
  }
}

/** The same change has the same hash, wherever its lines moved to. @param {import('./diff.mjs').DiffFile[]} files */
export function hashOf(files) {
  const hash = createHash('sha256')
  for (const file of visibleFiles(files)) hash.update(JSON.stringify([file.path, file.added, file.removed]))
  return hash.digest('hex').slice(0, 16)
}

/**
 * @param {{ repo: string, change: { from: string, to: string }, pull: Pull, apiKey?: string, model?: typeof draftWithModel, warn?: (text: string) => void }} input
 * @returns {Promise<Draft>}
 */
export async function draft({ repo, change, pull, apiKey, model = draftWithModel, warn = console.warn }) {
  const { to } = change
  const files = changedFiles(repo, change)
  // The guides as they will be with the pull request in: many bring their own update.
  const own = new Map(files.filter((file) => file.path.endsWith('.md')).map((file) => [file.path, fileAt(repo, to, file.path)]))
  const guides = loadGuides(repo, own)
  const site = {
    repo,
    urls: new Set(guides.map((guide) => guide.path)),
    read: (/** @type {string} */ file) => (own.has(file) ? (own.get(file) ?? null) : readerOf(repo)(file)),
  }

  const renames = renamesOf(files)
  const { edits, doubtful } = renameEdits(renames, guides, labelFinder(repo, to))
  /** @type {import('./operations.mjs').Operation[]} */
  const labels = edits.map(({ file, from, to: label }) => ({
    type: 'replace',
    file,
    find: `**${from}**`,
    replace: `**${label}**`,
    all: true,
  }))

  const visible = visibleFiles(files)
  let ai = { operations: /** @type {typeof labels} */ ([]), changelog: null, reason: '', cost: 0 }
  if (apiKey && visible.length > 0) {
    try {
      // The model reads the guides with the labels already renamed.
      const renamed = applyOperations(labels, site).files
      const current = guides.map((guide) => ({ ...guide, source: renamed.get(guide.file) ?? guide.source }))
      ai = await model({ repo, apiKey, pull, diff: diffForPrompt(visible), renames, guides: current })
    } catch (error) {
      warn(`The AI draft failed, only renamed labels are updated: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const { applied, skipped } = applyOperations([...labels, ...ai.operations], site)
  return { pull, operations: applied, skipped, doubtful, changelog: ai.changelog, reason: ai.reason, cost: ai.cost }
}

/** Writes a draft into the guides of `repo`. @param {string} repo @param {Draft} saved */
export function apply(repo, saved) {
  const urls = new Set(loadGuides(repo).map((guide) => guide.path))
  const result = applyOperations(saved.operations, { repo, urls, read: readerOf(repo) })
  writeFiles(repo, result.files)
  return result
}

const WORK = path.join(REPO, '.help-center')
const FILES = {
  pull: path.join(WORK, 'pull.json'),
  draft: path.join(WORK, 'draft.json'),
  comment: path.join(WORK, 'comment.md'),
  message: path.join(WORK, 'message.txt'),
}

/** @param {string} file */
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

async function draftCommand() {
  const { number, title, body, from, to } = readJson(FILES.pull)
  const ai = process.argv.includes('--ai')
  const apiKey = ai ? process.env.MISTRAL_API_KEY : undefined
  if (ai && !apiKey) console.warn('MISTRAL_API_KEY is not set: only renamed labels are updated.')
  const result = await draft({ repo: REPO, change: { from, to }, pull: { number, title, body: body ?? '' }, apiKey })
  writeFileSync(FILES.draft, JSON.stringify(result, null, 2))
  writeFileSync(FILES.comment, commentFor(result) ?? '')
  console.log(`${result.operations.length} changes, ${result.skipped.length} left out, $${result.cost.toFixed(4)}. ${result.reason}`)
}

function applyCommand() {
  /** @type {Draft} */
  const saved = readJson(FILES.draft)
  const { applied, skipped } = apply(REPO, saved)
  writeFileSync(FILES.message, commitMessageFor(saved))
  console.log(`${applied.length} changes applied.`)
  for (const { file, reason } of skipped) console.log(`Left out: ${file} ${reason}`)
}

/** @type {Record<string, () => void | Promise<void>>} */
const COMMANDS = {
  draft: draftCommand,
  apply: applyCommand,
  hash: () => console.log(hashOf(changedFiles(REPO, readJson(FILES.pull)))),
  body: () => console.log(updatesBody(readFileSync(0, 'utf8').split('\0'))),
}

async function main() {
  const command = COMMANDS[process.argv[2] ?? '']
  if (!command) throw new Error(`Usage: agent.mjs ${Object.keys(COMMANDS).join('|')}`)
  mkdirSync(WORK, { recursive: true })
  await command()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()

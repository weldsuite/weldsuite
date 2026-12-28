#!/usr/bin/env node
/**
 * Keeps the help center in step with pull requests (.github/workflows/help-center.yml).
 *
 *   node agent.mjs draft --range <from>..<to> --pull pull.json --out draft.json [--comment comment.md] [--ai]
 *   node agent.mjs apply --draft draft.json --message message.txt
 *   node agent.mjs hash  --range <from>..<to>
 *   node agent.mjs body  < messages, separated by NUL
 *
 * `draft` reads a pull request and says what it means for the guides. It
 * always finds renamed labels, which costs nothing. With --ai it also asks a
 * model (model.mjs), which needs MISTRAL_API_KEY. `apply` writes a draft into
 * this checkout's guides. Plain Node, no install; nothing of the pull request
 * runs.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { diffForPrompt, parseDiff, visibleFiles } from './diff.mjs'
import { loadGuides } from './guides.mjs'
import { renameEdits, renamesOf } from './labels.mjs'
import { draftWithModel } from './model.mjs'
import { applyOperations, readerOf, writeFiles } from './operations.mjs'
import { commentFor, commitMessageFor, updatesBody } from './report.mjs'

/**
 * @typedef {{ number: number, title: string, body: string }} Pull
 * @typedef {{
 *   pull: Pull, operations: import('./operations.mjs').Operation[], skipped: { file: string, reason: string }[],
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

/** @param {string} repo @param {string} range */
function readRange(repo, range) {
  const [from, to] = range.split('..')
  if (!from || !to || from.startsWith('-') || to.startsWith('-')) throw new Error('--range must be <from>..<to>')
  return { to, files: parseDiff(git(repo, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=1', from, to, '--'])) }
}

/** The same change has the same hash, wherever its lines moved to. @param {import('./diff.mjs').DiffFile[]} files */
export function hashOf(files) {
  const hash = createHash('sha256')
  for (const file of visibleFiles(files)) hash.update(JSON.stringify([file.path, file.added, file.removed]))
  return hash.digest('hex').slice(0, 16)
}

/**
 * @param {{ repo: string, range: string, pull: Pull, apiKey?: string, model?: typeof draftWithModel, warn?: (text: string) => void }} input
 * @returns {Promise<Draft>}
 */
export async function draft({ repo, range, pull, apiKey, model = draftWithModel, warn = console.warn }) {
  const { to, files } = readRange(repo, range)
  // The guides as they will be with the pull request in: many bring their own update.
  const own = new Map(files.filter((file) => file.path.endsWith('.md')).map((file) => [file.path, fileAt(repo, to, file.path)]))
  const guides = loadGuides(repo, own)
  const site = {
    repo,
    urls: new Set(guides.map((guide) => guide.path)),
    read: (/** @type {string} */ file) => (own.has(file) ? (own.get(file) ?? null) : readerOf(repo)(file)),
  }

  const renames = renamesOf(files)
  const { edits } = renameEdits(renames, guides, (file) => fileAt(repo, to, file) ?? '')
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
  return { pull, operations: applied, skipped, changelog: ai.changelog, reason: ai.reason, cost: ai.cost }
}

/** Writes a draft into the guides of `repo`. @param {string} repo @param {Draft} saved */
export function apply(repo, saved) {
  const urls = new Set(loadGuides(repo).map((guide) => guide.path))
  const result = applyOperations(saved.operations, { repo, urls, read: readerOf(repo) })
  writeFiles(repo, result.files)
  return result
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      range: { type: 'string', default: '' },
      pull: { type: 'string', default: '' },
      out: { type: 'string', default: '' },
      comment: { type: 'string' },
      draft: { type: 'string', default: '' },
      message: { type: 'string', default: '' },
      ai: { type: 'boolean', default: false },
    },
  })
  const command = positionals[0]
  if (command === 'hash') {
    console.log(hashOf(readRange(REPO, values.range).files))
  } else if (command === 'draft') {
    const { number, title, body } = JSON.parse(readFileSync(values.pull, 'utf8'))
    const apiKey = values.ai ? process.env.MISTRAL_API_KEY : undefined
    if (values.ai && !apiKey) console.warn('MISTRAL_API_KEY is not set: only renamed labels are updated.')
    const result = await draft({ repo: REPO, range: values.range, pull: { number, title, body: body ?? '' }, apiKey })
    writeFileSync(values.out, JSON.stringify(result, null, 2))
    if (values.comment) writeFileSync(values.comment, commentFor(result) ?? '')
    console.log(`${result.operations.length} changes, ${result.skipped.length} left out, $${result.cost.toFixed(4)}. ${result.reason}`)
  } else if (command === 'apply') {
    /** @type {Draft} */
    const saved = JSON.parse(readFileSync(values.draft, 'utf8'))
    const { applied, skipped } = apply(REPO, saved)
    writeFileSync(values.message, commitMessageFor(saved))
    console.log(`${applied.length} changes applied.`)
    for (const { file, reason } of skipped) console.log(`Left out: ${file} ${reason}`)
  } else if (command === 'body') {
    console.log(updatesBody(readFileSync(0, 'utf8').split('\0')))
  } else {
    throw new Error('Usage: agent.mjs draft|apply|hash|body')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()

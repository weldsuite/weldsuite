// Reads a pull request's unified diff and keeps what a user of WeldSuite can
// notice: screens, their English text, and the server's rules. Text only; the
// agent never runs or imports a file of the pull request.

/** @typedef {{ path: string, status: 'added'|'deleted'|'modified', text: string, added: string[], removed: string[] }} DiffFile */
/** @typedef {'strings'|'screen'|'rule'} Kind */

/**
 * One entry per file of `git diff` output.
 * @param {string} diff
 * @returns {DiffFile[]}
 */
export function parseDiff(diff) {
  return diff
    .split(/^diff --git /m)
    .slice(1)
    .flatMap((part) => {
      const lines = part.split('\n')
      const start = lines.findIndex((line) => line.startsWith('@@'))
      const head = start < 0 ? lines : lines.slice(0, start)
      const to = head.find((line) => line.startsWith('+++ '))?.slice(4).trim()
      const from = head.find((line) => line.startsWith('--- '))?.slice(4).trim()
      const file = to && to !== '/dev/null' ? to : from
      // A binary file or a pure rename has no lines to read.
      if (start < 0 || !file) return []
      const body = lines.slice(start)
      return [
        {
          path: file.replace(/^[ab]\//, ''),
          status: statusOf(from, to),
          text: body.join('\n').trimEnd(),
          added: body.filter((line) => line.startsWith('+')).map((line) => line.slice(1)),
          removed: body.filter((line) => line.startsWith('-')).map((line) => line.slice(1)),
        },
      ]
    })
}

/** @param {string | undefined} from @param {string | undefined} to @returns {DiffFile['status']} */
function statusOf(from, to) {
  if (from === '/dev/null') return 'added'
  return to === '/dev/null' ? 'deleted' : 'modified'
}

const CONTENT = 'apps/web/docs/src/content'
/** Folders and files that hold no screen or rule. */
const IGNORED_FOLDERS = new Set(['test', 'tests', '__tests__', 'e2e', 'fixtures', 'preview', 'scripts', 'stories', 'benches'])
const IGNORED_NAME = /\.(?:test|spec|stories|gen)\.[a-z]+$|(?:^|_)tests?\.rs$/
const CODE = /\.(?:tsx?|jsx?|mjs|rs)$/
const PLATFORM_SCREENS = ['app', 'components', 'src'].map((folder) => `apps/web/platform/${folder}/`)

/** @param {string} path */
function isIgnored(path) {
  const parts = path.split('/')
  const name = parts.pop() ?? ''
  return !CODE.test(name) || IGNORED_NAME.test(name) || parts.some((part) => IGNORED_FOLDERS.has(part))
}

/**
 * What a change to this file can mean for a user; null when they can't see it.
 * @param {string} path
 * @returns {Kind | null}
 */
export function kindOf(path) {
  if (path.startsWith('packages/core/i18n/src/locales/en/')) return 'strings'
  if (isIgnored(path)) return null
  if (PLATFORM_SCREENS.some((folder) => path.startsWith(folder)) || /^apps\/web\/[\w-]+-portal\//.test(path)) return 'screen'
  if (/^rust\/modules\/[^/]+\/src\//.test(path)) return 'rule'
  return null
}

/** @param {DiffFile[]} files */
export function visibleFiles(files) {
  const order = { strings: 0, screen: 1, rule: 2 }
  return files
    .flatMap((file) => {
      const kind = kindOf(file.path)
      return kind ? [{ ...file, kind }] : []
    })
    .sort((a, b) => order[a.kind] - order[b.kind] || a.path.localeCompare(b.path))
}

/** Help pages the pull request already changes itself. @param {DiffFile[]} files */
export function guidesInDiff(files) {
  return files.filter((file) => file.path.startsWith(CONTENT) && file.path.endsWith('.md')).map((file) => file.path)
}

/**
 * The visible part of the diff as prompt text, cut to a budget: the texts
 * first, then the screens, then the server. Says what it left out.
 * @param {ReturnType<typeof visibleFiles>} files
 */
export function diffForPrompt(files, { maxChars = 100_000, maxFileChars = 12_000 } = {}) {
  const parts = []
  const omitted = []
  let left = maxChars
  for (const file of files) {
    const text = file.text.length > maxFileChars ? `${file.text.slice(0, maxFileChars)}\n[cut]` : file.text
    const part = `### ${file.path} (${file.status})\n${text}\n`
    if (part.length > left) {
      omitted.push(file.path)
      continue
    }
    left -= part.length
    parts.push(part)
  }
  if (omitted.length > 0) {
    const names = omitted.slice(0, 50).join('\n')
    parts.push(`### Changed files left out for length (${omitted.length})\n${names}\n`)
  }
  return parts.join('\n')
}

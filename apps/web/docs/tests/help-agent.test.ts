import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { apply, draft, hashOf } from '../scripts/help-agent/agent.mjs'
import { diffForPrompt, kindOf, parseDiff, visibleFiles } from '../scripts/help-agent/diff.mjs'
import { withNavigationLink } from '../scripts/help-agent/guides.mjs'
import { askModel, draftWithModel } from '../scripts/help-agent/model.mjs'
import { applyOperations, problemWith } from '../scripts/help-agent/operations.mjs'
import { commentFor, commitMessageFor, updatesBody } from '../scripts/help-agent/report.mjs'
import { compilePage } from '../src/markdoc/plugin'

const EN = 'apps/web/docs/src/content'
const NL = 'apps/web/docs/src/content-nl'
const NAV = 'apps/web/docs/src/lib/navigation.ts'
const LOCALES = 'packages/core/i18n/src/locales'
const pull = { number: 7, title: 'feat(crm): rename the stage timer', body: 'Renames a setting.' }

let repo: string
const git = (...args: Array<string>) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
const read = (file: string) => readFileSync(join(repo, file), 'utf8')
function write(files: Record<string, string>) {
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), source)
  }
}
function commit(files: Record<string, string>) {
  write(files)
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'change')
  return git('rev-parse', 'HEAD')
}
const locale = (stage: string, other = 'Won') => `export const crm = {\n  stage: {\n    track: '${stage}',\n    won: '${other}',\n  },\n};\n`
const guide = (title: string, text: string) => `---\ntitle: ${title}\ndescription: About ${title}.\n---\n\n${text}\n`

let base: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'help-agent-'))
  git('init', '-q')
  base = commit({
    [`${EN}/weldcrm/settings.md`]: guide('Settings', 'Turn on **Track time** for a stage. Then **Track time** counts.'),
    [`${EN}/weldflow/time.md`]: guide('Time', 'Click **Track time**.'),
    [`${NL}/weldcrm/settings.md`]: guide('Instellingen', 'Zet **Tijd bijhouden** aan.'),
    [NAV]: "  links: [\n    { title: 'WeldCRM settings', href: '/weldcrm/settings' },\n  ],\n",
    [`${LOCALES}/en/weldcrm.ts`]: locale('Track time'),
    [`${LOCALES}/nl/weldcrm.ts`]: locale('Tijd bijhouden'),
    'rust/catalogs/ai.json': JSON.stringify({ prices: { 'mistral/mistral-5-0-flash': { inputPerM: 1, outputPerM: 2 } } }),
  })
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

const rename = () =>
  commit({
    [`${LOCALES}/en/weldcrm.ts`]: locale('Measure time in stage'),
    [`${LOCALES}/nl/weldcrm.ts`]: locale('Meet tijd in fase'),
  })

describe('a renamed setting', () => {
  it('is updated in the right guide, in both languages, without AI', async () => {
    const head = rename()
    const saved = await draft({ repo, change: { from: base, to: head }, pull })
    expect(saved.cost).toBe(0)
    expect(saved.operations).toHaveLength(2)

    apply(repo, saved)
    expect(read(`${EN}/weldcrm/settings.md`)).toContain(
      'Turn on **Measure time in stage** for a stage. Then **Measure time in stage** counts.',
    )
    expect(read(`${NL}/weldcrm/settings.md`)).toContain('Zet **Meet tijd in fase** aan.')
    expect(read(`${EN}/weldflow/time.md`)).toContain('**Track time**')
  })

  it('is left alone while another string still has the old label', async () => {
    const head = commit({ [`${LOCALES}/en/weldcrm.ts`]: locale('Measure time', 'Track time') })
    const saved = await draft({ repo, change: { from: base, to: head }, pull })
    expect(saved.operations).toEqual([])
    expect(commentFor(saved)).toContain('"Track time" is now "Measure time"?')
  })

  it.each(['weldcrm-lists', 'common'])('is only pointed out while %s.ts still has the old label', async (name) => {
    write({ [`${LOCALES}/en/${name}.ts`]: "export const x = {\n  y: 'Track time',\n};\n" })
    const saved = await draft({ repo, change: { from: base, to: rename() }, pull })
    expect(saved.operations.map(({ file }) => file)).toEqual([`${NL}/weldcrm/settings.md`])
    expect(saved.doubtful.map(({ file }) => file)).toEqual([`${EN}/weldcrm/settings.md`])
  })

  it('does not care about the same label in another app', async () => {
    write({ [`${LOCALES}/en/weldflow.ts`]: "export const x = {\n  y: 'Track time',\n};\n" })
    const saved = await draft({ repo, change: { from: base, to: rename() }, pull })
    expect(saved.operations).toHaveLength(2)
  })

  it('needs nothing when the pull request updated the guide itself', async () => {
    write({
      [`${EN}/weldcrm/settings.md`]: guide('Settings', 'Turn on **Measure time in stage**.'),
      [`${NL}/weldcrm/settings.md`]: guide('Instellingen', 'Zet **Meet tijd in fase** aan.'),
    })
    const head = rename()
    git('checkout', '-q', base)
    const saved = await draft({ repo, change: { from: base, to: head }, pull })
    expect(saved.operations).toEqual([])
    expect(commentFor(saved)).toBeNull()
  })
})

describe('reading the diff', () => {
  it('keeps what a user can notice, texts first', () => {
    expect(kindOf('packages/core/i18n/src/locales/en/weldcrm.ts')).toBe('strings')
    expect(kindOf('apps/web/platform/app/weldcrm/page.tsx')).toBe('screen')
    expect(kindOf('apps/web/pay-portal/src/routes/index.tsx')).toBe('screen')
    expect(kindOf('rust/modules/crm/src/deals.rs')).toBe('rule')
    for (const path of [
      'packages/core/i18n/src/locales/fr/weldcrm.ts',
      'apps/web/platform/app/weldcrm/page.test.tsx',
      'apps/web/platform/src/routeTree.gen.ts',
      'apps/web/docs/src/content/weldcrm/index.md',
      'rust/modules/crm/tests/deals.rs',
      '.github/workflows/ci.yml',
    ]) {
      expect(kindOf(path), path).toBeNull()
    }
  })

  it('stays within its budget and says what it left out', () => {
    const file = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+${'b'.repeat(500)}\n`
    const files = visibleFiles(parseDiff(file('rust/modules/crm/src/a.rs') + file('apps/web/platform/app/weldcrm/a.tsx')))
    const text = diffForPrompt(files, { maxChars: 700 })
    expect(text).toContain('### apps/web/platform/app/weldcrm/a.tsx (modified)')
    expect(text).toContain('left out for length (1)\nrust/modules/crm/src/a.rs')
  })

  it('gives a change the same hash after its lines moved', () => {
    const at = (line: number) =>
      parseDiff(`diff --git a/x b/x\n--- a/rust/modules/a/src/x.rs\n+++ b/rust/modules/a/src/x.rs\n@@ -${line} +${line} @@\n-a\n+b\n`)
    expect(hashOf(at(1))).toBe(hashOf(at(90)))
  })
})

describe('the AI draft', () => {
  const triage = { userVisible: true, reason: 'New setting.', guides: ['/weldcrm/settings', '/made/up'], newPage: { path: '/weldcrm/timers', title: "Sam's timers" } }
  const written = {
    edits: [
      { file: `${EN}/weldcrm/settings.md`, find: 'for a stage', replace: 'for each stage' },
      { file: `${EN}/weldflow/time.md`, find: 'Click', replace: 'Press' },
      { file: `${EN}/weldcrm/settings.md`, find: 'not there', replace: 'x' },
    ],
    newPages: [
      { language: 'en', path: '/weldcrm/timers', title: "Sam's timers", description: 'Timers', body: 'Lead. {% .lead %}\n\n{% screenshot shows="The timers" /%}' },
      { language: 'nl', path: '/weldcrm/timers', title: 'Timers', description: 'Timers', body: 'Intro. {% .lead %}' },
      { language: 'en', path: '/../../evil', title: 'x', description: 'x', body: 'x' },
    ],
    changelog: { en: 'Time every stage.', nl: 'Meet elke fase.' },
  }

  it('edits only the guides it was shown, and adds a page with its place in the navigation', async () => {
    const answers = [triage, written]
    const ask = vi.fn(async () => ({ answer: answers.shift(), usage: { input: 1_000, output: 500 } }))
    const head = rename()
    const saved = await draft({ repo, change: { from: base, to: head }, pull, apiKey: 'key', model: (input) => draftWithModel({ ...input, ask }) })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(saved.cost).toBeCloseTo(0.004)
    expect(saved.skipped).toEqual([{ file: `${EN}/weldcrm/settings.md`, reason: 'no longer has the text to replace' }])

    apply(repo, saved)
    expect(read(`${EN}/weldcrm/settings.md`)).toContain('**Measure time in stage** for each stage')
    expect(read(`${EN}/weldflow/time.md`)).toContain('Click')
    expect(read(NAV)).toContain(String.raw`{ title: 'Sam\'s timers', href: '/weldcrm/timers' },`)
    expect(read(`${NL}/weldcrm/timers.md`)).toContain('Intro.')
    const page = compilePage(read(`${EN}/weldcrm/timers.md`), 'timers.md')
    expect(page.title).toBe("Sam's timers")
    expect(JSON.stringify(page.content)).not.toContain('The timers')

    expect(commentFor(saved)).toContain('NL  Meet elke fase.')
    expect(commitMessageFor(saved)).toContain('(#7)\n\nChangelog (en): Time every stage.')
  })

  it('stops after the first question when users notice nothing', async () => {
    const ask = vi.fn(async () => ({ answer: { ...triage, userVisible: false }, usage: { input: 1, output: 1 } }))
    const saved = await draft({ repo, change: { from: base, to: rename() }, pull, apiKey: 'key', model: (input) => draftWithModel({ ...input, ask }) })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(saved.changelog).toBeNull()
  })

  it('leaves the free part standing when the model fails', async () => {
    const warn = vi.fn()
    const model = async () => {
      throw new Error('Mistral answered 402')
    }
    const saved = await draft({ repo, change: { from: base, to: rename() }, pull, apiKey: 'key', model, warn })
    expect(saved.operations).toHaveLength(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('402'))
  })

  it('retries a busy model, but not a reached spending limit', async () => {
    const request = { apiKey: 'k', name: 'n', schema: {}, system: 's', user: 'u', maxTokens: 1, wait: async () => {} }
    const good = { choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }
    const busy = vi.fn().mockResolvedValueOnce(new Response('', { status: 429 })).mockResolvedValueOnce(Response.json(good))
    expect(await askModel({ ...request, fetcher: busy })).toEqual({ answer: { a: 1 }, usage: { input: 3, output: 2 } })
    const limit = vi.fn(async () => new Response('', { status: 402 }))
    await expect(askModel({ ...request, fetcher: limit })).rejects.toThrow('402')
    expect(limit).toHaveBeenCalledTimes(1)
  })
})

describe('checking what a draft adds', () => {
  const site = () => ({ repo, urls: new Set(['/weldcrm/settings']) })

  it.each([
    ['[x](/nowhere)', 'not a help page'],
    ['[x](https://example.com)', 'not a help page'],
    ['{% figure src="/images/help/none.png" /%}', 'does not exist'],
    ['<script>x</script>', 'HTML'],
    ['{% callout title="x" %}', 'leaves a tag open'],
    ['{% danger /%}', 'unknown tag'],
    ['app.weldsuite.org', 'weldsuite.org'],
  ])('refuses %s', (text, reason) => {
    expect(problemWith(text, site())).toContain(reason)
  })

  it('takes a link to a help page', () => {
    expect(problemWith('See [settings](/weldcrm/settings#a). {% .lead %}', site())).toBeNull()
  })

  it('writes nothing outside the guides', () => {
    const operations = [
      { type: 'create' as const, file: `${EN}/../../package.md`, url: '/a/b', title: 'x', source: 'x' },
      { type: 'replace' as const, file: '.github/workflows/ci.yml', find: 'a', replace: 'b' },
    ]
    const { files, skipped } = applyOperations(operations, { ...site(), read: () => 'a' })
    expect(files.size).toBe(0)
    expect(skipped).toHaveLength(2)
  })
})

describe('the navigation and the texts on GitHub', () => {
  it('adds a page last in its section, in the real navigation', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/navigation.ts'), 'utf8')
    const lines = withNavigationLink(source, '/weldhost/new-page', 'New page')?.split('\n') ?? []
    const at = lines.findIndex((line) => line.includes('/weldhost/new-page'))
    expect(lines[at - 1]).toContain("href: '/weldhost")
    expect(lines).toHaveLength(source.split('\n').length + 1)
    expect(withNavigationLink(source, '/nowhere/new-page', 'New page')).toBeNull()
  })

  it('keeps text from a pull request inside code blocks', () => {
    const body = updatesBody(['docs(help): update for ```@someone (#3)\n\nChangelog (en): Hi', 'Merge main'])
    expect(body).toContain('````\n- update for ```@someone (#3)\n  - Changelog (en): Hi\n````')
    expect(body).not.toContain('Merge main')
  })
})

// The help center's pages as the agent reads and writes them.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Where each language's guides are. The site is English today; a language
 * joins the agent's work when its folder exists.
 */
export const LANGUAGES = [
  { lang: 'en', name: 'English', dir: 'apps/web/docs/src/content' },
  { lang: 'nl', name: 'Dutch', dir: 'apps/web/docs/src/content-nl' },
]
export const NAVIGATION = 'apps/web/docs/src/lib/navigation.ts'

/** @typedef {{ lang: string, file: string, path: string, section: string, title: string, description: string, source: string }} Guide */

/** @param {string} source @param {string} name */
function frontmatter(source, name) {
  const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? ''
  const value = new RegExp(String.raw`^${name}:\s*(.*)$`, 'm').exec(block)?.[1] ?? ''
  return value.trim().replaceAll(/^(['"])(.*)\1$/g, '$2')
}

/** @param {string} repo */
export const languagesOf = (repo) => LANGUAGES.filter(({ dir }) => existsSync(path.join(repo, dir)))

/**
 * Every guide of the checkout, with a pull request's own versions in place.
 * @param {string} repo
 * @param {Map<string, string | null>} [own] by file; null where it deletes the guide
 * @returns {Guide[]}
 */
export function loadGuides(repo, own = new Map()) {
  return languagesOf(repo).flatMap(({ lang, dir }) => {
    const files = readdirSync(path.join(repo, dir), { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${dir}/${name.split(path.sep).join('/')}`)
    const all = new Set([...files, ...[...own.keys()].filter((file) => file.startsWith(`${dir}/`))])
    return [...all]
      .sort((a, b) => a.localeCompare(b))
      .flatMap((file) => {
        const source = own.has(file) ? own.get(file) : readFileSync(path.join(repo, file), 'utf8').replaceAll('\r\n', '\n')
        if (source === null || source === undefined) return []
        const url = `/${file.slice(dir.length + 1).replace(/(^|\/)index\.md$/, '').replace(/\.md$/, '')}`
        return [
          {
            lang,
            file,
            path: url,
            section: url.split('/')[1] ?? '',
            title: frontmatter(source, 'title'),
            description: frontmatter(source, 'description'),
            source,
          },
        ]
      })
  })
}

/** The file of a new page. Null for a path that isn't a plain page address. @param {string} url @param {string} dir */
export function newGuideFile(url, dir) {
  return /^\/[a-z0-9-]+\/[a-z0-9-]+$/.test(url) ? `${dir}${url}.md` : null
}

/**
 * The navigation with a link to a new page, last in the section its
 * neighbours are in. Null when no section holds that part of the site.
 * @param {string} source @param {string} url @param {string} title
 */
export function withNavigationLink(source, url, title) {
  const section = url.split('/')[1]
  const lines = source.split('\n')
  const last = lines.findLastIndex((line) => new RegExp(String.raw`href: '/${section}(?:/[^']*)?'`).test(line))
  const line = lines[last]
  if (!line || !/^\s*\{ title: .*\},$/.test(line)) return null
  const indent = /^\s*/.exec(line)?.[0] ?? ''
  const label = title.replaceAll('\\', String.raw`\\`).replaceAll("'", String.raw`\'`).replaceAll('\n', ' ')
  lines.splice(last + 1, 0, `${indent}{ title: '${label}', href: '${url}' },`)
  return lines.join('\n')
}

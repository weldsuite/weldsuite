// What the agent says on GitHub: the comment on a pull request, and the pull
// request that collects those updates until someone approves them by merging it.

export const MARKER = '<!-- help-center-agent -->'
const MAX_COMMENT = 60_000

/** A code block no text inside can close, so drafts stay text. @param {string} text @param {string} language */
function fence(text, language = '') {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length))
  const ticks = '`'.repeat(longest + 1)
  return `${ticks}${language}\n${text}\n${ticks}`
}

/** @param {string} text @param {string} sign */
const signed = (text, sign) => text.split('\n').map((line) => `${sign} ${line}`).join('\n')

/** @param {import('./operations.mjs').Operation} op */
function operationText(op) {
  if (op.type === 'create') return ['**New page** `' + op.file + '`', fence(op.source, 'markdown')].join('\n\n')
  const where = '`' + op.file + '`' + (op.all ? ' (everywhere on the page)' : '')
  const change = [signed(op.find, '-'), signed(op.replace, '+')].join('\n')
  return [where, fence(change, 'diff')].join('\n\n')
}

/**
 * @param {import('./agent.mjs').Draft} draft
 * @returns {string | null} null when there is nothing to say
 */
export function commentFor(draft) {
  if (draft.operations.length === 0 && draft.doubtful.length === 0 && !draft.changelog) return null
  const pages = new Set(draft.operations.map((op) => op.file)).size
  const parts = [MARKER, '### Help center']
  if (pages > 0) {
    parts.push(
      `This change affects ${pages} help ${pages === 1 ? 'page' : 'pages'}. When this pull request is merged, the update below goes into the open "Help center updates" pull request. Merging that one publishes it.`,
      ...draft.operations.map(operationText),
    )
  } else if (draft.doubtful.length === 0) {
    parts.push('No help page needs an update.')
  }
  if (draft.doubtful.length > 0) {
    const lines = draft.doubtful.map(({ file, from, to }) => `${file}: "${from}" is now "${to}"?`)
    parts.push(
      'Please check these pages. They show a label that this change renames in one place, while other buttons keep the old name. They are not updated automatically.',
      fence(lines.join('\n')),
    )
  }
  if (draft.skipped.length > 0) {
    parts.push('Left out:', fence(draft.skipped.map(({ file, reason }) => `${file}: ${reason}`).join('\n')))
  }
  if (draft.changelog) parts.push('**Changelog entry**', fence(`EN  ${draft.changelog.en}\nNL  ${draft.changelog.nl}`))
  if (draft.cost > 0) parts.push(`<sub>AI cost: $${draft.cost.toFixed(4)}</sub>`)
  const text = parts.join('\n\n')
  return text.length <= MAX_COMMENT
    ? text
    : `${MARKER}\n### Help center\n\nThis change affects ${pages} help pages. The update is too long to show here; it is in the "Help center updates" pull request once this one is merged.`
}

/** The commit that carries one pull request's update. @param {import('./agent.mjs').Draft} draft */
export function commitMessageFor(draft) {
  const subject = `docs(help): update for ${draft.pull.title.replaceAll(/\s+/g, ' ').slice(0, 120)} (#${draft.pull.number})`
  const changelog = draft.changelog ? `\n\nChangelog (en): ${oneLine(draft.changelog.en)}\nChangelog (nl): ${oneLine(draft.changelog.nl)}` : ''
  return `${subject}${changelog}\n`
}

/** @param {string} text */
const oneLine = (text) => text.replaceAll(/\s+/g, ' ').trim()

/** The body of the collecting pull request, from its commits. @param {string[]} messages */
export function updatesBody(messages) {
  const entries = messages.flatMap((message) => {
    const [subject = '', ...rest] = message.trim().split('\n')
    if (!subject.startsWith('docs(help): ')) return []
    const notes = rest.filter((line) => line.startsWith('Changelog (')).map((line) => `  - ${line}`)
    return [`- ${subject.slice('docs(help): '.length)}`, ...notes]
  })
  return [
    '## What & why',
    'Help pages brought in line with pull requests that were merged. Each commit is one pull request. Drop a commit to leave its update out; merging publishes the rest.',
    // A code block, so names and links in titles notify nobody.
    fence(entries.join('\n')),
    'A `{% screenshot %}` tag in a page marks where a new screenshot is needed. It shows nothing on the site.',
  ].join('\n\n')
}

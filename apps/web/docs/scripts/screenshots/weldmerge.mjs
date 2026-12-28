// WeldMerge: the pull request list (weldmerge/index.md) and the inbox
// (weldmerge/pull-requests.md), for a workspace that switched GitHub on under
// Settings → Services outside the EU and follows four repositories.
import { daysAgo, fixtures, hoursAgo, list, minutesAgo, moduleShot } from './shot.mjs'

const ME = 'alexmorgan'

const teams = [
  { id: 'mtm_web', key: 'WEB', name: 'Website', description: null, color: '#2563eb', openIssueCount: 14, createdAt: daysAgo(200), updatedAt: daysAgo(3) },
  { id: 'mtm_app', key: 'APP', name: 'Client portal', description: null, color: '#16a34a', openIssueCount: 9, createdAt: daysAgo(200), updatedAt: daysAgo(3) },
  { id: 'mtm_ds', key: 'DS', name: 'Design system', description: null, color: '#9333ea', openIssueCount: 6, createdAt: daysAgo(150), updatedAt: daysAgo(3) },
]

const repo = (id, name, teamId, open) => ({
  id,
  connectionId: 'mcon_github',
  provider: 'github',
  externalId: String(70000 + open),
  fullName: `acme-studio/${name}`,
  defaultBranch: 'main',
  private: true,
  url: null,
  teamId,
  issueSync: 'off',
  prSync: true,
  externalProject: null,
  openPullRequestCount: open,
  lastSyncedAt: minutesAgo(4),
  securityScan: false,
  securityLastScanId: null,
  securityScannedAt: null,
  createdAt: daysAgo(180),
})

const repositories = [
  repo('mrp_website', 'website', 'mtm_web', 4),
  repo('mrp_portal', 'client-portal', 'mtm_app', 3),
  repo('mrp_ds', 'design-system', 'mtm_ds', 2),
  repo('mrp_api', 'booking-api', 'mtm_app', 1),
]
const repoById = Object.fromEntries(repositories.map((r) => [r.id, r]))

const issue = (key, title, status) => ({ id: `mis_${key}`, key, title, status, source: 'auto', closes: true })
const reviewer = (login) => ({ kind: 'user', login, avatarUrl: null, userId: null })

const pr = (n, repoId, number, title, author, opts = {}) => {
  const r = repoById[repoId]
  return {
    id: `mpr_${n}`,
    repositoryId: repoId,
    repositoryFullName: r.fullName,
    provider: 'github',
    number,
    title,
    state: 'open',
    draft: false,
    url: `https://github.com/${r.fullName}/pull/${number}`,
    authorLogin: author,
    authorAvatarUrl: null,
    authorUserId: null,
    headRef: `feature/${number}`,
    baseRef: 'main',
    additions: 120,
    deletions: 30,
    changedFiles: 6,
    checksStatus: 'success',
    reviewDecision: 'review_required',
    requestedReviewers: [],
    labels: [],
    providerCreatedAt: daysAgo(3),
    providerUpdatedAt: hoursAgo(2),
    mergedAt: null,
    closedAt: null,
    teamId: r.teamId,
    issues: [],
    ...opts,
  }
}

export const pullRequests = [
  pr(1, 'mrp_website', 482, 'Add the new pricing page', 'sofia-romano', {
    headRef: 'sofia/pricing-page',
    additions: 638, deletions: 74, changedFiles: 14, checksStatus: 'success',
    requestedReviewers: [reviewer(ME), reviewer('jweber')], providerUpdatedAt: minutesAgo(12),
    issues: [issue('WEB-118', 'Pricing page', 'in_review')],
  }),
  pr(2, 'mrp_portal', 219, 'Invoices tab: download all as ZIP', 'lbernard', {
    additions: 214, deletions: 31, changedFiles: 7, checksStatus: 'pending',
    requestedReviewers: [reviewer(ME)], providerUpdatedAt: minutesAgo(48),
    issues: [issue('APP-64', 'Bulk invoice download', 'in_review')],
  }),
  pr(3, 'mrp_ds', 97, 'Button: add the quiet variant', 'mateo-g', {
    additions: 86, deletions: 12, changedFiles: 4, checksStatus: 'success',
    requestedReviewers: [reviewer(ME), reviewer('sofia-romano')], providerUpdatedAt: hoursAgo(3),
    issues: [issue('DS-31', 'Quiet button variant', 'in_review')],
  }),
  pr(4, 'mrp_website', 479, 'Fix the mobile menu closing on scroll', 'priya-d', {
    additions: 18, deletions: 9, changedFiles: 2, checksStatus: 'success', reviewDecision: 'approved',
    requestedReviewers: [], providerUpdatedAt: hoursAgo(5),
    issues: [issue('WEB-121', 'Mobile menu closes on scroll', 'in_review')],
  }),
  pr(5, 'mrp_api', 156, 'Send booking reminders a day ahead', ME, {
    additions: 342, deletions: 58, changedFiles: 9, checksStatus: 'failure',
    requestedReviewers: [reviewer('lbernard')], providerUpdatedAt: hoursAgo(6),
    issues: [issue('APP-71', 'Booking reminders', 'in_progress')],
  }),
  pr(6, 'mrp_portal', 217, 'Show the project timeline on the dashboard', ME, {
    additions: 497, deletions: 120, changedFiles: 11, checksStatus: 'success', reviewDecision: 'changes_requested',
    requestedReviewers: [reviewer('emma-dv')], providerUpdatedAt: hoursAgo(9),
    issues: [issue('APP-58', 'Project timeline', 'in_review')],
  }),
  pr(7, 'mrp_website', 476, 'Case studies: lazy-load the gallery images', 'emma-dv', {
    additions: 64, deletions: 22, changedFiles: 3, checksStatus: 'success',
    requestedReviewers: [reviewer('priya-d')], providerUpdatedAt: daysAgo(1),
  }),
  pr(8, 'mrp_ds', 95, 'Tokens: darker focus ring for contrast', 'sofia-romano', {
    additions: 27, deletions: 27, changedFiles: 5, checksStatus: 'success', reviewDecision: 'approved',
    providerUpdatedAt: daysAgo(1.4), issues: [issue('DS-29', 'Focus ring contrast', 'in_review')],
  }),
  pr(9, 'mrp_portal', 214, 'Upgrade the date picker', 'jweber', {
    draft: true, additions: 1204, deletions: 893, changedFiles: 23, checksStatus: 'pending',
    providerUpdatedAt: daysAgo(2),
  }),
  pr(10, 'mrp_website', 471, 'Newsletter sign-up: double opt-in message', 'priya-d', {
    additions: 45, deletions: 6, changedFiles: 3, checksStatus: 'success',
    requestedReviewers: [reviewer(ME)], providerUpdatedAt: daysAgo(3),
    issues: [issue('WEB-109', 'Double opt-in copy', 'in_review')],
  }),
]

const merged = [
  pr(21, 'mrp_website', 475, 'Footer: add the KvK and VAT numbers', ME, { state: 'merged', mergedAt: hoursAgo(4), providerUpdatedAt: hoursAgo(4), reviewDecision: 'approved' }),
  pr(22, 'mrp_ds', 94, 'Card: allow a header action', 'mateo-g', { state: 'merged', mergedAt: daysAgo(1), providerUpdatedAt: daysAgo(1), reviewDecision: 'approved' }),
]

const byView = (view) => {
  switch (view) {
    case 'needs_review':
      return pullRequests.filter((p) => p.requestedReviewers.some((r) => r.login === ME))
    case 'mine':
      return pullRequests.filter((p) => p.authorLogin === ME)
    case 'merged':
      return merged
    case 'closed':
      return []
    default:
      return pullRequests
  }
}

const mergeIssue = (key, title, status, teamId) => ({
  id: `mis_${key}`,
  teamId,
  teamKey: key.split('-')[0],
  number: Number(key.split('-')[1]),
  key,
  title,
  description: null,
  status,
  priority: 2,
  assigneeUserId: 'user_alex',
  creatorUserId: 'user_priya',
  cycleId: null,
  parentIssueId: null,
  labelIds: [],
  estimate: null,
  dueDate: null,
  flowProjectId: null,
  agentId: null,
  sortOrder: 0,
  pullRequestCount: 0,
  startedAt: null,
  completedAt: null,
  canceledAt: null,
  createdAt: daysAgo(4),
  updatedAt: hoursAgo(7),
})

const item = (kind, subject, at, read, extra = {}) => ({
  id: `${kind}:${subject.id}`,
  kind,
  at,
  pullRequest: subject.repositoryId ? subject : null,
  issue: subject.repositoryId ? null : subject,
  read,
  snoozedUntil: null,
  ...extra,
})

export const inbox = [
  item('review_requested', pullRequests[0], pullRequests[0].providerUpdatedAt, false),
  item('review_requested', pullRequests[1], pullRequests[1].providerUpdatedAt, false),
  item('review_requested', pullRequests[2], pullRequests[2].providerUpdatedAt, false),
  item('merged', merged[0], merged[0].mergedAt, true),
  item('checks_failed', pullRequests[4], pullRequests[4].providerUpdatedAt, false),
  item('assigned', mergeIssue('WEB-124', 'Cookie banner text in Dutch and French', 'todo', 'mtm_web'), hoursAgo(7), true),
  item('changes_requested', pullRequests[5], pullRequests[5].providerUpdatedAt, true),
  item('assigned', mergeIssue('APP-73', 'Portal sign-in link expires too soon', 'backlog', 'mtm_app'), daysAgo(1.2), true),
  item('review_requested', pullRequests[9], pullRequests[9].providerUpdatedAt, true),
]

const connections = [
  {
    id: 'mcon_github',
    provider: 'github',
    externalAccountId: '58120044',
    accountLogin: 'acme-studio',
    accountType: 'Organization',
    host: null,
    status: 'active',
    credentialsExpireAt: null,
    oauthUserLogin: null,
    repositoryCount: repositories.length,
    createdAt: daysAgo(180),
  },
]

const accounts = {
  github: ME,
  githubSignIn: true,
  accounts: [{ id: 'macc_github', provider: 'github', host: null, login: ME, verified: true, avatarUrl: null, displayName: 'Alex Morgan' }],
}

/** Fresh per page: opening an inbox item marks it read, as the server would. */
export function mockRoutes(page, env) {
  const read = new Set(inbox.filter((i) => i.read).map((i) => i.id))
  return fixtures([
    [/^GET \/api\/merge\/teams$/, () => ({ data: teams })],
    [/^GET \/api\/merge\/repositories$/, () => ({ data: repositories })],
    [/^GET \/api\/merge\/connections$/, () => ({ data: connections })],
    [/^GET \/api\/merge\/accounts\/me$/, () => ({ data: accounts })],
    [/^GET \/api\/merge\/pull-requests$/, ({ url }) => list(byView(url.searchParams.get('view') ?? 'open'))],
    [/^GET \/api\/merge\/inbox$/, () => list(inbox.map((i) => ({ ...i, read: read.has(i.id) })))],
    [
      /^PATCH \/api\/merge\/inbox\/items\/[^/]+$/,
      ({ url, json }) => {
        const itemKey = decodeURIComponent(url.pathname.split('/').pop())
        if (json?.read) read.add(itemKey)
        return { data: { itemKey, read: read.has(itemKey), snoozedUntil: null, archived: false } }
      },
    ],
  ])(page, env)
}

export default [
  moduleShot('weldmerge-pull-requests.png', '/weldmerge/pull-requests', 'text=Add the new pricing page', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('tab', { name: 'Open' }).click()
      await page.getByText('Upgrade the date picker').waitFor()
    },
  }),
  moduleShot('weldmerge-inbox.png', '/weldmerge', 'text=Add the new pricing page', {
    mockRoutes,
    steps: async (page) => {
      await page.getByText('Add the new pricing page').first().click()
      await page.getByRole('heading', { name: 'Add the new pricing page' }).waitFor()
      await page.waitForTimeout(800)
    },
  }),
]

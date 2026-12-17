// WeldMerge's App Store images: Velvoort's pull requests across its four
// repositories (GitHub and GitLab), the inbox with one opened, and the
// engineering issues. Data from `./company.mjs`.
import { TEAM } from './company.mjs'
import { appShot, daysAgo, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

/** The developers' Git logins, by workspace member. */
const LOGIN = {
  usr_lukas: 'lukas-brandt',
  usr_tomasz: 'tnowak',
  usr_ravi: 'ravimenon',
  usr_chloe: 'chloe-dubois',
}
/** The images are taken as Velvoort's lead engineer, who reviews most pull requests. */
const ME = LOGIN.usr_lukas

const teams = [
  { id: 'mtm_web', key: 'WEB', name: 'Webshop', color: '#2563eb', openIssueCount: 17 },
  { id: 'mtm_ride', key: 'RIDE', name: 'Ride app', color: '#7c3aed', openIssueCount: 12 },
  { id: 'mtm_fw', key: 'FW', name: 'Display firmware', color: '#ea580c', openIssueCount: 8 },
  { id: 'mtm_dlr', key: 'DLR', name: 'Dealer portal', color: '#0d9488', openIssueCount: 11 },
].map((t) => ({ ...t, description: null, createdAt: daysAgo(420), updatedAt: daysAgo(2) }))

const connections = [
  {
    id: 'mcon_github',
    provider: 'github',
    externalAccountId: '91840266',
    accountLogin: 'velvoort',
    accountType: 'Organization',
    host: null,
    status: 'active',
    credentialsExpireAt: null,
    oauthUserLogin: null,
    repositoryCount: 3,
    createdAt: daysAgo(400),
  },
  {
    id: 'mcon_gitlab',
    provider: 'gitlab',
    externalAccountId: '7712049',
    accountLogin: 'velvoort',
    accountType: 'Group',
    host: 'gitlab.com',
    status: 'active',
    credentialsExpireAt: null,
    oauthUserLogin: null,
    repositoryCount: 1,
    createdAt: daysAgo(310),
  },
]

const repo = (id, name, provider, teamId, open, externalId) => ({
  id,
  connectionId: provider === 'gitlab' ? 'mcon_gitlab' : 'mcon_github',
  provider,
  externalId,
  fullName: `velvoort/${name}`,
  defaultBranch: 'main',
  private: true,
  url: provider === 'gitlab' ? `https://gitlab.com/velvoort/${name}` : `https://github.com/velvoort/${name}`,
  teamId,
  issueSync: 'off',
  prSync: true,
  externalProject: null,
  openPullRequestCount: open,
  lastSyncedAt: minutesAgo(3),
  securityScan: true,
  securityLastScanId: null,
  securityScannedAt: hoursAgo(9),
  createdAt: daysAgo(400),
})

const repositories = [
  repo('mrp_webshop', 'webshop', 'github', 'mtm_web', 4, '402118733'),
  repo('mrp_ride', 'ride-app', 'github', 'mtm_ride', 3, '402118790'),
  repo('mrp_firmware', 'display-firmware', 'gitlab', 'mtm_fw', 2, '51904417'),
  repo('mrp_dealers', 'dealer-portal', 'github', 'mtm_dlr', 2, '402119052'),
]
const repoById = Object.fromEntries(repositories.map((r) => [r.id, r]))

const linked = (key, title, status) => ({ id: `mis_${key}`, key, title, status, source: 'auto', closes: true })
const reviewer = (login) => ({ kind: 'user', login, avatarUrl: null, userId: Object.keys(LOGIN).find((k) => LOGIN[k] === login) ?? null })

const pr = (n, repoId, number, title, author, opts = {}) => {
  const r = repoById[repoId]
  const gitlab = r.provider === 'gitlab'
  return {
    id: `mpr_${n}`,
    repositoryId: repoId,
    repositoryFullName: r.fullName,
    provider: r.provider,
    number,
    title,
    state: 'open',
    draft: false,
    url: gitlab ? `${r.url}/-/merge_requests/${number}` : `${r.url}/pull/${number}`,
    authorLogin: author,
    authorAvatarUrl: null,
    authorUserId: Object.keys(LOGIN).find((k) => LOGIN[k] === author) ?? null,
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
  pr(1, 'mrp_webshop', 612, 'Add Bancontact to checkout', LOGIN.usr_ravi, {
    headRef: 'ravi/bancontact',
    additions: 486, deletions: 52, changedFiles: 13, checksStatus: 'success',
    requestedReviewers: [reviewer(ME), reviewer(LOGIN.usr_tomasz)], providerCreatedAt: daysAgo(2), providerUpdatedAt: minutesAgo(9),
    labels: [{ name: 'checkout', color: '#1d76db' }, { name: 'payments', color: '#0e8a16' }],
    issues: [linked('WEB-214', 'Bancontact for Belgian customers', 'in_review')],
  }),
  pr(2, 'mrp_firmware', 148, 'Fix the E21 false alarm', LOGIN.usr_ravi, {
    headRef: 'fix/e21-standstill',
    additions: 74, deletions: 19, changedFiles: 4, checksStatus: 'success',
    requestedReviewers: [reviewer(ME)], providerCreatedAt: daysAgo(1), providerUpdatedAt: minutesAgo(34),
    labels: [{ name: 'bug', color: '#d73a4a' }],
    issues: [linked('FW-63', 'E21 shows while the bike stands still', 'in_review')],
  }),
  pr(3, 'mrp_ride', 391, 'Theft alerts for locked bikes', LOGIN.usr_tomasz, {
    headRef: 'tomasz/theft-alert',
    additions: 712, deletions: 88, changedFiles: 17, checksStatus: 'pending',
    requestedReviewers: [reviewer(ME), reviewer(LOGIN.usr_chloe)], providerCreatedAt: daysAgo(3), providerUpdatedAt: hoursAgo(1.5),
    issues: [linked('RIDE-140', 'Theft alerts', 'in_review')],
  }),
  pr(4, 'mrp_webshop', 609, 'Show 14 days of delivery slots', LOGIN.usr_ravi, {
    additions: 138, deletions: 41, changedFiles: 6, checksStatus: 'success', reviewDecision: 'approved',
    providerUpdatedAt: hoursAgo(3),
    issues: [linked('WEB-209', 'Pick a delivery day at checkout', 'in_review')],
  }),
  pr(5, 'mrp_dealers', 77, 'Dealers can book service slots', LOGIN.usr_tomasz, {
    additions: 954, deletions: 120, changedFiles: 22, checksStatus: 'success', reviewDecision: 'changes_requested',
    requestedReviewers: [reviewer(ME)], providerCreatedAt: daysAgo(6), providerUpdatedAt: hoursAgo(5),
    issues: [linked('DLR-31', 'Service slot booking', 'in_progress')],
  }),
  pr(6, 'mrp_firmware', 146, 'OTA update: resume on reconnect', ME, {
    additions: 263, deletions: 37, changedFiles: 8, checksStatus: 'failure',
    requestedReviewers: [reviewer(LOGIN.usr_ravi)], providerCreatedAt: daysAgo(4), providerUpdatedAt: hoursAgo(7),
    issues: [linked('FW-58', 'Over-the-air updates for the display', 'in_progress')],
  }),
  pr(7, 'mrp_ride', 388, 'Ride stats: weekly distance chart', LOGIN.usr_chloe, {
    additions: 309, deletions: 64, changedFiles: 9, checksStatus: 'success',
    requestedReviewers: [reviewer(LOGIN.usr_tomasz)], providerUpdatedAt: hoursAgo(22),
    issues: [linked('RIDE-133', 'Weekly ride stats', 'in_review')],
  }),
  pr(8, 'mrp_dealers', 74, 'Marketing kit: download all as ZIP', LOGIN.usr_tomasz, {
    additions: 96, deletions: 12, changedFiles: 4, checksStatus: 'success', reviewDecision: 'approved',
    providerUpdatedAt: daysAgo(1.2),
    issues: [linked('DLR-27', 'Marketing kit downloads', 'in_review')],
  }),
  pr(9, 'mrp_webshop', 605, 'Cargo C3 pre-order page', LOGIN.usr_chloe, {
    draft: true, additions: 1180, deletions: 204, changedFiles: 26, checksStatus: 'pending',
    providerCreatedAt: daysAgo(5), providerUpdatedAt: daysAgo(1.6),
    issues: [linked('WEB-201', 'Pre-orders for the Cargo C3', 'in_progress')],
  }),
  pr(10, 'mrp_webshop', 601, 'Fix VAT on Service Plus (BE)', LOGIN.usr_ravi, {
    additions: 31, deletions: 9, changedFiles: 3, checksStatus: 'success',
    requestedReviewers: [reviewer(ME)], providerUpdatedAt: daysAgo(2),
    labels: [{ name: 'bug', color: '#d73a4a' }],
    issues: [linked('WEB-197', 'Wrong VAT on Service Plus (BE)', 'in_review')],
  }),
  pr(11, 'mrp_ride', 384, 'Upgrade React Native', LOGIN.usr_tomasz, {
    draft: true, additions: 2140, deletions: 1873, changedFiles: 41, checksStatus: 'pending',
    providerCreatedAt: daysAgo(9), providerUpdatedAt: daysAgo(2.5),
  }),
]

const merged = [
  pr(21, 'mrp_webshop', 607, 'Checkout: remember the delivery address', LOGIN.usr_ravi, { state: 'merged', mergedAt: hoursAgo(4), providerUpdatedAt: hoursAgo(4), reviewDecision: 'approved' }),
  pr(22, 'mrp_ride', 386, 'Show battery health on the bike screen', LOGIN.usr_tomasz, { state: 'merged', mergedAt: daysAgo(1), providerUpdatedAt: daysAgo(1), reviewDecision: 'approved' }),
  pr(23, 'mrp_firmware', 145, 'Speed sensor: debounce the wheel magnet', ME, { state: 'merged', mergedAt: daysAgo(2), providerUpdatedAt: daysAgo(2), reviewDecision: 'approved' }),
]

// ---------------------------------------------------------------------------
// The Bancontact pull request, opened: its description, files and a review thread
// ---------------------------------------------------------------------------

const BANCONTACT = pullRequests[0]

const bancontactBody = `Belgian customers can now pay with Bancontact at checkout, through Mollie.

- Offers Bancontact when the delivery address is in Belgium, next to cards and PayPal
- Shows the QR code on a computer and switches to the banking app on a phone
- Stores the payment method on the order, so WeldBooks books it on the right account

Tested in Mollie's test mode: paid, failed and expired payments, in Dutch and French.`

const bancontactDetail = {
  ...BANCONTACT,
  body: bancontactBody,
  headSha: '4be81c07d2a9f3e615b0c4d7a28e9f1035c6b7d2',
  syncedAt: minutesAgo(2),
}

const patch = (lines) => lines.join('\n')

const bancontactFiles = [
  {
    path: 'src/checkout/payment-methods.ts',
    previousPath: null,
    status: 'modified',
    additions: 24,
    deletions: 6,
    patch: patch([
      "@@ -8,18 +8,36 @@ import type { Country, PaymentMethod } from '../types'",
      ' ',
      ' /** The payment methods offered at checkout, by delivery country. */',
      ' export function paymentMethodsFor(country: Country): PaymentMethod[] {',
      "-  const methods: PaymentMethod[] = ['card', 'paypal']",
      "-  if (country === 'NL') methods.unshift('ideal')",
      '-  return methods',
      "+  const methods: PaymentMethod[] = ['card', 'paypal']",
      '+  switch (country) {',
      "+    case 'NL':",
      "+      return ['ideal', ...methods]",
      "+    case 'BE':",
      '+      // Most Belgian riders pay with Bancontact; show it first.',
      "+      return ['bancontact', ...methods]",
      '+    default:',
      '+      return methods',
      '+  }',
      ' }',
      ' ',
      ' export const METHOD_LABELS: Record<PaymentMethod, string> = {',
      "+  bancontact: 'Bancontact',",
      "   card: 'Credit or debit card',",
      "   ideal: 'iDEAL',",
      "   paypal: 'PayPal',",
      ' }',
      ' ',
      '+/** Bancontact shows a QR code on a computer; on a phone it opens the banking app. */',
      "+export function bancontactFlow(isMobile: boolean): 'qr' | 'app_switch' {",
      "+  return isMobile ? 'app_switch' : 'qr'",
      '+}',
    ]),
  },
  {
    path: 'src/checkout/PaymentStep.tsx',
    previousPath: null,
    status: 'modified',
    additions: 58,
    deletions: 14,
    patch: patch([
      '@@ -41,9 +41,16 @@ export function PaymentStep({ order }: PaymentStepProps) {',
      '   const methods = paymentMethodsFor(order.delivery.country)',
      "-  const [method, setMethod] = useState<PaymentMethod>('card')",
      '+  const [method, setMethod] = useState<PaymentMethod>(methods[0])',
      '+  const isMobile = useIsMobile()',
      ' ',
      '   return (',
      '     <fieldset className="payment-step">',
      "       <legend>{t('checkout.payment.title')}</legend>",
      "+      {method === 'bancontact' && (",
      '+        <BancontactHint flow={bancontactFlow(isMobile)} />',
      '+      )}',
    ]),
  },
  { path: 'src/payments/mollie.ts', previousPath: null, status: 'modified', additions: 37, deletions: 9, patch: patch(['@@ -12,6 +12,7 @@ const MOLLIE_METHODS = {', "   ideal: 'ideal',", "+  bancontact: 'bancontact',", "   paypal: 'paypal',"]) },
  { path: 'src/checkout/BancontactHint.tsx', previousPath: null, status: 'added', additions: 64, deletions: 0, patch: patch(['@@ -0,0 +1,4 @@', "+import { QrCode, Smartphone } from 'lucide-react'", '+', '+/** What happens after "Pay": a QR code to scan, or the banking app. */', "+export function BancontactHint({ flow }: { flow: 'qr' | 'app_switch' }) {"]) },
  { path: 'src/i18n/nl-BE.json', previousPath: null, status: 'modified', additions: 12, deletions: 2, patch: null },
  { path: 'src/i18n/fr-BE.json', previousPath: null, status: 'modified', additions: 12, deletions: 2, patch: null },
  { path: 'src/orders/order-payment.ts', previousPath: null, status: 'modified', additions: 21, deletions: 5, patch: null },
  { path: 'tests/checkout/bancontact.spec.ts', previousPath: null, status: 'added', additions: 118, deletions: 0, patch: null },
  { path: 'tests/checkout/payment-methods.test.ts', previousPath: null, status: 'modified', additions: 41, deletions: 3, patch: null },
  { path: 'src/types.ts', previousPath: null, status: 'modified', additions: 2, deletions: 1, patch: null },
  { path: 'public/payment/bancontact.svg', previousPath: null, status: 'added', additions: 1, deletions: 0, patch: null },
  { path: 'CHANGELOG.md', previousPath: null, status: 'modified', additions: 4, deletions: 0, patch: null },
  { path: 'src/checkout/payment-step.css', previousPath: null, status: 'modified', additions: 102, deletions: 7, patch: null },
]

const bancontactThreads = [
  {
    id: 'mth_1',
    path: 'src/checkout/payment-methods.ts',
    line: 18,
    side: 'RIGHT',
    resolved: false,
    comments: [
      { id: 'mtc_1', body: 'Should Belgian riders still see iDEAL? A few of them bank with Dutch banks.', author: { login: LOGIN.usr_tomasz, avatarUrl: null }, createdAt: hoursAgo(3), url: null },
      { id: 'mtc_2', body: 'Mollie only offers iDEAL for Dutch bank accounts, so it would fail for most of them. Leaving it out for now.', author: { login: LOGIN.usr_ravi, avatarUrl: null }, createdAt: hoursAgo(2.5), url: null },
    ],
  },
  {
    id: 'mth_2',
    path: null,
    line: null,
    side: null,
    resolved: false,
    comments: [{ id: 'mtc_3', body: 'Tested on the staging shop with a Belgian address: QR code on desktop, app switch on iPhone. Works.', author: { login: LOGIN.usr_chloe, avatarUrl: null }, createdAt: hoursAgo(1), url: null }],
  },
]

// ---------------------------------------------------------------------------
// Issues: the engineering board across the four teams
// ---------------------------------------------------------------------------

const labels = [
  ['mlb_bug', 'Bug', '#dc2626'],
  ['mlb_feature', 'Feature', '#2563eb'],
  ['mlb_checkout', 'Checkout', '#0d9488'],
  ['mlb_dealer', 'Dealers', '#ca8a04'],
  ['mlb_c3', 'Cargo C3', '#9333ea'],
  ['mlb_perf', 'Performance', '#ea580c'],
].map(([id, name, color]) => ({ id, teamId: null, name, color }))

const cycles = [
  { id: 'mcy_14', teamId: 'mtm_web', number: 14, name: 'Checkout revamp', startsAt: daysAgo(6).slice(0, 10), endsAt: daysAgo(-8).slice(0, 10), issueCount: 18, completedIssueCount: 7 },
  { id: 'mcy_9', teamId: 'mtm_ride', number: 9, name: 'Ride 3.0, part 2', startsAt: daysAgo(6).slice(0, 10), endsAt: daysAgo(-8).slice(0, 10), issueCount: 14, completedIssueCount: 5 },
]

let issueSeq = 0
const issue = (key, title, status, priority, assignee, labelIds = [], prs = 0) => {
  const [teamKey, number] = key.split('-')
  const team = teams.find((t) => t.key === teamKey)
  issueSeq += 1
  return {
    id: `mis_${key}`,
    teamId: team.id,
    teamKey,
    number: Number(number),
    key,
    title,
    description: null,
    status,
    priority,
    assigneeUserId: assignee,
    creatorUserId: 'usr_lukas',
    cycleId: teamKey === 'WEB' ? 'mcy_14' : teamKey === 'RIDE' ? 'mcy_9' : null,
    parentIssueId: null,
    labelIds,
    estimate: null,
    dueDate: null,
    flowProjectId: null,
    agentId: null,
    sortOrder: issueSeq,
    pullRequestCount: prs,
    startedAt: status === 'in_progress' || status === 'in_review' ? daysAgo(3) : null,
    completedAt: status === 'done' ? daysAgo(1) : null,
    canceledAt: null,
    createdAt: daysAgo(12 + issueSeq),
    updatedAt: hoursAgo(issueSeq * 2),
  }
}

const issues = [
  issue('WEB-221', 'Gift cards at checkout', 'backlog', 3, null, ['mlb_feature', 'mlb_checkout']),
  issue('DLR-35', 'Dealers see their own price list', 'backlog', 3, null, ['mlb_dealer']),
  issue('FW-66', 'Show the range left in km, not %', 'backlog', 4, null, ['mlb_feature']),
  issue('WEB-218', 'Klarna for German orders', 'todo', 2, 'usr_ravi', ['mlb_checkout']),
  issue('RIDE-143', 'Pair a second bike to one account', 'todo', 3, 'usr_tomasz', ['mlb_feature']),
  issue('WEB-201', 'Pre-orders for the Cargo C3', 'in_progress', 1, 'usr_chloe', ['mlb_c3', 'mlb_feature'], 1),
  issue('FW-58', 'Over-the-air updates for the display', 'in_progress', 2, 'usr_lukas', ['mlb_feature'], 1),
  issue('DLR-31', 'Service slot booking', 'in_progress', 2, 'usr_tomasz', ['mlb_dealer'], 1),
  issue('WEB-214', 'Bancontact for Belgian customers', 'in_review', 1, 'usr_ravi', ['mlb_checkout'], 1),
  issue('FW-63', 'E21 shows while the bike stands still', 'in_review', 1, 'usr_ravi', ['mlb_bug'], 1),
  issue('RIDE-140', 'Theft alerts', 'in_review', 2, 'usr_tomasz', ['mlb_feature'], 1),
  issue('WEB-205', 'Remember the delivery address', 'done', 3, 'usr_ravi', ['mlb_checkout'], 1),
  issue('RIDE-136', 'Battery health on the bike screen', 'done', 3, 'usr_tomasz', ['mlb_feature'], 1),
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

const accounts = {
  github: ME,
  githubSignIn: true,
  accounts: [
    { id: 'macc_github', provider: 'github', host: null, login: ME, verified: true, avatarUrl: null, displayName: 'Lukas Brandt' },
    { id: 'macc_gitlab', provider: 'gitlab', host: 'gitlab.com', login: ME, verified: true, avatarUrl: null, displayName: 'Lukas Brandt' },
  ],
}

const handlers = [
  [/^GET \/api\/merge\/teams$/, () => ({ data: teams })],
  [/^GET \/api\/merge\/repositories$/, () => ({ data: repositories })],
  [/^GET \/api\/merge\/connections$/, () => ({ data: connections })],
  [/^GET \/api\/merge\/accounts\/me$/, () => ({ data: accounts })],
  [/^GET \/api\/merge\/pull-requests$/, ({ url }) => list(byView(url.searchParams.get('view') ?? 'open'))],
  [/^GET \/api\/merge\/labels$/, () => list(labels)],
  [/^GET \/api\/merge\/cycles$/, () => list(cycles)],
  [/^GET \/api\/merge\/issues$/, () => list(issues)],
  [`GET /api/merge/pull-requests/${BANCONTACT.id}`, () => ({ data: bancontactDetail })],
  [`GET /api/merge/pull-requests/${BANCONTACT.id}/files`, () => ({ data: bancontactFiles })],
  [`GET /api/merge/pull-requests/${BANCONTACT.id}/threads`, () => ({ data: bancontactThreads })],
]

const restMouse = async (page) => page.mouse.move(page.viewportSize().width - 10, page.viewportSize().height - 10)

export default [
  appShot('weldmerge', 1, "Open pull requests across Velvoort's GitHub and GitLab repositories, with checks, reviews and linked issues", '/weldmerge/pull-requests', 'text=Add Bancontact to checkout', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByRole('tab', { name: 'Open' }).click()
      await page.getByText('Upgrade React Native').waitFor()
      await restMouse(page)
    },
  }),
  appShot('weldmerge', 2, 'The Bancontact pull request opened at its changed files, with a review comment on the diff', '/weldmerge/pull-requests', 'text=Add Bancontact to checkout', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByRole('button', { name: 'Add Bancontact to checkout' }).first().click({ position: { x: 120, y: 12 } })
      await page.getByText('ravi/bancontact').waitFor()
      // Full screen, on the Files changed tab.
      await page.mouse.click(1223, 85)
      await page.waitForTimeout(800)
      await page.getByRole('tab', { name: /Files changed/ }).click()
      await page.getByText('Most Belgian riders pay with Bancontact').first().waitFor()
      await restMouse(page)
    },
  }),
  appShot('weldmerge', 3, 'Engineering issues for the webshop, Ride app, display firmware and dealer portal, grouped by status', '/weldmerge/issues', 'text=Pre-orders for the Cargo C3', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      // The list: the board's five columns don't fit the frame.
      await page.getByRole('radio', { name: 'List' }).click()
      await page.waitForTimeout(800)
      await restMouse(page)
    },
  }),
]

export { TEAM }

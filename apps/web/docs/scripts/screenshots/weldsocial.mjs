// WeldSocial: the dashboard, the accounts and the post composer (social/index.md,
// social/accounts-and-settings.md, social/posts.md).
// WeldSocial plans posts and never publishes them, so nothing here is "published".
// Its pages live under /social, mirrored at /preview/social.
import { daysAgo, daysFromNow, fixtures, hoursAgo, list, moduleShot } from './shot.mjs'

const account = (n, platform, name, username) => ({
  id: `sac_${n}`,
  platform,
  platformAccountId: `acme-${n}`,
  name,
  username,
  profileUrl: 'https://example.com/acme-studio',
  avatarUrl: null,
  status: 'active',
  followerCount: null,
  isDefault: false,
  lastSyncAt: null,
  createdAt: daysAgo(300),
  updatedAt: daysAgo(n),
})

const accounts = [
  account(1, 'instagram', 'Acme Studio', 'acmestudio'),
  account(2, 'linkedin', 'Acme Studio', 'acme-studio'),
  account(3, 'facebook', 'Acme Studio', 'acmestudio'),
]

/** `daysFromNow(d)` at a given hour, so planned times read 09:30 rather than the capture's minute. */
const plannedAt = (d, hour, minute = 0) => {
  const date = new Date(daysFromNow(d))
  date.setHours(hour, minute, 0, 0)
  return date.toISOString()
}

const post = (n, content, status, accountIds, scheduledAt, updated) => ({
  id: `spo_${n}`,
  title: null,
  content,
  postType: 'post',
  status,
  targetAccountIds: accountIds,
  platformContent: null,
  mediaIds: [],
  scheduledAt,
  publishedAt: null,
  timezone: 'Europe/Amsterdam',
  campaignId: null,
  labels: [],
  tags: [],
  createdByUserId: 'usr_alex',
  createdAt: updated,
  updatedAt: updated,
})

const posts = [
  post(1, 'Our spring workshop dates are out: four Saturdays of wheel throwing in the studio, small groups, all materials included.', 'scheduled', ['sac_1', 'sac_3'], plannedAt(2, 9, 30), hoursAgo(1)),
  post(3, 'We are hiring a studio assistant for three days a week. Read the role and apply through the link in our bio.', 'scheduled', ['sac_2'], plannedAt(5, 10), hoursAgo(20)),
  post(4, 'Five ways to care for stoneware so it lasts for years, from the dishwasher question to storing stacked bowls.', 'draft', ['sac_1'], null, daysAgo(1)),
  post(5, 'Our open studio day is coming up: come by between 10:00 and 16:00, see the kilns and try the wheel yourself.', 'scheduled', ['sac_1', 'sac_2', 'sac_3'], plannedAt(8, 9), daysAgo(2)),
  post(6, 'Thank you to everyone who joined the winter market. Here are our favourite moments from the weekend.', 'draft', ['sac_1', 'sac_3'], null, daysAgo(3)),
  // Older than the dashboard's five latest posts.
  post(2, 'Meet the team behind the glaze kitchen. This month: how we test a new colour before it reaches the shelves.', 'pending_approval', ['sac_1', 'sac_2'], plannedAt(4, 12), daysAgo(4)),
]

const stats = {
  totalPosts: 23,
  scheduledPosts: 8,
  publishedThisWeek: 0,
  pendingApproval: 2,
  totalEngagement: 0,
  connectedAccounts: accounts.length,
}

const settings = {
  defaultTimezone: 'Europe/Amsterdam',
  defaultApprovalRequired: false,
  autoScheduleEnabled: false,
  hashtagSuggestions: false,
  linkShortening: false,
}

const mockRoutes = fixtures([
  ['GET /api/social-analytics/stats', () => ({ data: stats })],
  [
    'GET /api/social-posts',
    ({ url }) => {
      const status = url.searchParams.get('status')
      const limit = Number(url.searchParams.get('limit') ?? 50)
      return list((status ? posts.filter((p) => p.status === status) : posts).slice(0, limit))
    },
  ],
  ['GET /api/social-accounts', () => list(accounts)],
  ['GET /api/social-media', () => list([])],
  ['GET /api/social-settings', () => ({ data: settings })],
  ['GET /api/social-settings/timezones', () => ({ data: ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/London'] })],
])

/** `YYYY-MM-DDTHH:mm` for a datetime-local input, `d` days from now at `hour`. */
const localInput = (d, hour) => {
  const date = new Date(daysFromNow(d))
  const pad = (v) => String(v).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour)}:00`
}

export default [
  moduleShot('weldsocial-dashboard.png', '/social', 'text=Recent activity', { mockRoutes }),
  moduleShot('weldsocial-accounts.png', '/social/accounts', 'text=@acme-studio', { mockRoutes }),
  moduleShot('weldsocial-composer.png', '/social/queue', 'text=Our spring workshop dates', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New Post' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('LinkedIn').waitFor()
      await dialog.getByRole('checkbox').nth(0).click()
      await dialog.getByRole('checkbox').nth(1).click()
      await dialog
        .getByRole('textbox')
        .first()
        .fill('New in the shop: the sand stoneware mug, thrown and glazed in our studio. Dishwasher safe, 350 ml.')
      await dialog.getByLabel('Schedule Post').click()
      const when = dialog.locator('input[type="datetime-local"]')
      await when.fill(localInput(6, 10))
      await when.evaluate((input) => input.blur())
      await page.waitForTimeout(400)
    },
  }),
]

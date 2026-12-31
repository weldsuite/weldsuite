/**
 * Support video: "How to schedule a social media post" (WeldSocial).
 * Embedded in src/content/social/posts.md.
 */
import { mockApi } from '../mock-api.mjs'
import { daysAgo, daysFromNow, hoursAgo, list, minutesAgo } from '../screenshots/shot.mjs'

const NEW_POST = 'New in the shop: the sand stoneware mug, thrown and glazed in our studio.'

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
  metadata: null,
  lastSyncAt: null,
  createdAt: daysAgo(300),
  updatedAt: daysAgo(n),
})

const accounts = [
  account(1, 'instagram', 'Acme Studio', 'acmestudio'),
  account(2, 'linkedin', 'Acme Studio', 'acme-studio'),
  account(3, 'facebook', 'Acme Studio', 'acmestudio'),
]

/** A day from now at a given hour, so planned times read 09:30 and not the minute of the recording. */
const at = (days, hour, minute = 0) => {
  const date = new Date(daysFromNow(days))
  date.setHours(hour, minute, 0, 0)
  return date
}

const post = (n, content, targetAccountIds, scheduledAt, created) => ({
  id: `spo_${n}`,
  title: null,
  content,
  postType: 'post',
  status: 'scheduled',
  targetAccountIds,
  platformContent: null,
  mediaIds: [],
  scheduledAt,
  publishedAt: null,
  timezone: 'Europe/Amsterdam',
  campaignId: null,
  labels: [],
  tags: [],
  createdByUserId: 'usr_alex',
  createdAt: created,
  updatedAt: created,
})

const seedPosts = () => [
  post(1, 'Our workshop dates are out: four Saturdays of wheel throwing in the studio, small groups, all materials included.', ['sac_1', 'sac_3'], at(4, 9, 30).toISOString(), hoursAgo(3)),
  post(2, 'We are hiring a studio assistant for three days a week. Read the role on our website and send us your letter.', ['sac_2'], at(6, 10).toISOString(), hoursAgo(20)),
  post(3, 'Our open studio day is coming up: come by between 10:00 and 16:00, see the kilns and try the wheel yourself.', ['sac_1', 'sac_2', 'sac_3'], at(9, 9).toISOString(), daysAgo(2)),
]

const settings = {
  defaultTimezone: 'Europe/Amsterdam',
  defaultApprovalRequired: false,
  autoScheduleEnabled: false,
  hashtagSuggestions: false,
  linkShortening: false,
}

async function mockRoutes(page, env) {
  // Newest first, as the server lists them.
  const posts = seedPosts()

  await mockApi(page, new URL(env.platformBase).origin, [
    [
      'GET /api/social-posts',
      ({ url }) => {
        const status = url.searchParams.get('status')
        return list(status ? posts.filter((p) => p.status === status) : posts)
      },
    ],
    [
      'POST /api/social-posts',
      ({ json }) => {
        const created = post(posts.length + 1, json.content, json.accountIds, json.scheduledAt, minutesAgo(0))
        posts.unshift(created)
        return { data: created }
      },
    ],
    ['GET /api/social-accounts', () => list(accounts)],
    ['GET /api/social-media', () => list([])],
    ['GET /api/social-settings', () => ({ data: settings })],
    ['GET /api/social-settings/timezones', () => ({ data: ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/London'] })],
  ])
}

async function run(d, page) {
  await d.caption('Click **New Post**')
  await d.click(page.getByRole('button', { name: 'New Post' }).first())

  const dialog = page.getByRole('dialog').first()
  await d.caption('Tick the **Social accounts** the post is for')
  await d.click(dialog.getByRole('checkbox').nth(0))
  await d.click(dialog.getByRole('checkbox').nth(1))

  await d.caption('Write the post under **Content**')
  await d.type(dialog.getByPlaceholder(/share/i), NEW_POST)

  await d.caption('Tick **Schedule Post**')
  await d.click(dialog.getByRole('checkbox', { name: 'Schedule Post' }))

  await d.caption('Under **Scheduled for**, enter the date and time')
  const when = at(2, 10)
  const two = (value) => String(value).padStart(2, '0')
  const field = dialog.locator('input[type="datetime-local"]')
  // At the very start of the field: that is where its day is.
  const box = await field.boundingBox()
  await d.glide({ x: box.x + 18, y: box.y + box.height / 2 })
  await page.mouse.click(d.at.x, d.at.y)
  // Day, month, year and time are typed one after the other, as in any date field.
  await d.write(`${two(when.getDate())}${two(when.getMonth() + 1)}${when.getFullYear()}`)
  await page.keyboard.press('ArrowRight')
  await d.write(`${two(when.getHours())}${two(when.getMinutes())}`)

  await d.caption('Click **Schedule**')
  await d.click(dialog.getByRole('button', { name: 'Schedule', exact: true }))

  const planned = page.getByText(NEW_POST).first()
  await dialog.waitFor({ state: 'hidden' })
  // In the app a realtime event refreshes the queue. The preview has no
  // realtime, so the app gets a moment offline: it reloads when back online.
  await page.locator('body').evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await planned.waitFor({ state: 'visible' })
  await d.caption('Your post is now planned and waits in the **Queue**')
  await d.moveTo(planned)
}

export default {
  name: 'weldsocial-posts',
  app: 'social',
  url: (env) => `${env.platformBase}/preview/social/queue`,
  readySelector: 'text=Our workshop dates are out',
  intro: { title: 'How to schedule a social media post', subtitle: 'Write it once and plan it for your accounts' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

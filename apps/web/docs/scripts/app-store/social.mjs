// WeldSocial's App Store images: Velvoort's marketing team planning the run-up
// to the Cargo C3 launch. WeldSocial plans posts and never publishes them, so
// nothing here is "published". Data from `./company.mjs`; the post images are
// flat illustrations drawn here and served from a made-up media host.
import { member } from './company.mjs'
import { appShot, daysAgo, hoursAgo, list, velvoort } from './shot.mjs'

const INES = member('usr_ines')

const account = (n, platform, name, username) => ({
  id: `sac_${n}`,
  platform,
  platformAccountId: `velvoort-${platform}`,
  name,
  username,
  avatarUrl: null,
  status: 'active',
  followerCount: null,
  isDefault: n === 1,
  lastSyncAt: daysAgo(n),
  createdAt: daysAgo(500),
  updatedAt: daysAgo(n),
})

const accounts = [
  account(1, 'instagram', 'Velvoort Cycles', 'velvoortcycles'),
  account(2, 'linkedin', 'Velvoort Cycles', 'velvoort-cycles'),
  account(3, 'facebook', 'Velvoort Cycles', 'velvoortcycles'),
  account(4, 'tiktok', 'Velvoort Cycles', 'velvoort'),
  account(5, 'twitter', 'Velvoort Cycles', 'velvoortcycles'),
]

// ---------------------------------------------------------------------------
// Post images: flat SVG illustrations, answered from MEDIA_HOST.
// ---------------------------------------------------------------------------

const MEDIA_HOST = 'https://media.velvoort.eu'

const bike = ({ x = 0, frame, cargo = false }) => {
  const wheel = (cx) => `<circle cx="${cx}" cy="300" r="62" fill="none" stroke="#111827" stroke-width="12"/><circle cx="${cx}" cy="300" r="8" fill="#111827"/>`
  const rear = 112 + x
  const front = cargo ? 392 + x : 300 + x
  const box = cargo ? `<rect x="${300 + x}" y="196" width="128" height="78" rx="8" fill="${frame}" stroke="#111827" stroke-width="8"/>` : ''
  return `${wheel(rear)}${wheel(front)}${box}
    <polyline points="${rear},300 ${190 + x},300 ${232 + x},196 ${rear},300" fill="none" stroke="${frame}" stroke-width="14" stroke-linejoin="round"/>
    <polyline points="${190 + x},300 ${cargo ? 292 + x : 268 + x},190 ${front},300" fill="none" stroke="${frame}" stroke-width="14" stroke-linejoin="round"/>
    <line x1="${232 + x}" y1="196" x2="${226 + x}" y2="170" stroke="#111827" stroke-width="10"/>
    <rect x="${204 + x}" y="160" width="48" height="12" rx="6" fill="#111827"/>
    <line x1="${cargo ? 292 + x : 268 + x}" y1="190" x2="${cargo ? 284 + x : 262 + x}" y2="150" stroke="#111827" stroke-width="10"/>
    <line x1="${cargo ? 270 + x : 248 + x}" y1="150" x2="${cargo ? 304 + x : 282 + x}" y2="150" stroke="#111827" stroke-width="10" stroke-linecap="round"/>
    <rect x="${176 + x}" y="252" width="30" height="40" rx="6" fill="#111827"/>`
}

const svg = (body, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 520" width="520" height="520"><rect width="520" height="520" fill="${bg}"/>${body}</svg>`

const text = (x, y, size, fill, value, weight = 700) =>
  `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${value}</text>`

const MEDIA_SVG = {
  'c3-teaser.svg': svg(`${text(48, 300, 220, '#f59e0b', 'C3')}${text(54, 372, 34, '#e5e7eb', 'Cargo C3 · March 2027', 500)}`, '#0f172a'),
  'c3-side.svg': svg(`<rect y="362" width="520" height="158" fill="#0f766e"/>${bike({ x: -30, frame: '#f59e0b', cargo: true })}`, '#99f6e4'),
  'roadshow.svg': svg(`${text(44, 150, 64, '#111827', 'Test-ride')}${text(44, 222, 64, '#111827', 'days')}${text(46, 300, 30, '#111827', '8 dealers · 5 countries', 500)}${text(46, 344, 30, '#111827', 'March and April', 500)}<circle cx="430" cy="420" r="56" fill="#111827"/>`, '#fdba74'),
  'dealer.svg': svg(`${text(44, 170, 58, '#ffffff', 'Become a')}${text(44, 240, 58, '#ffffff', 'Velvoort')}${text(44, 310, 58, '#ffffff', 'dealer')}${text(46, 400, 28, '#c7d2fe', 'velvoort.eu/dealers', 500)}`, '#3730a3'),
  'battery.svg': svg(`<rect x="110" y="150" width="270" height="220" rx="28" fill="none" stroke="#14532d" stroke-width="18"/><rect x="380" y="220" width="30" height="80" rx="8" fill="#14532d"/><rect x="138" y="178" width="70" height="164" rx="10" fill="#14532d"/><rect x="222" y="178" width="70" height="164" rx="10" fill="#14532d"/>${text(130, 450, 40, '#14532d', '750 Wh in the C3')}`, '#bbf7d0'),
  'family.svg': svg(`<rect y="362" width="520" height="158" fill="#a16207"/>${bike({ x: -30, frame: '#be185d', cargo: true })}<circle cx="390" cy="170" r="22" fill="#111827"/><circle cx="342" cy="176" r="18" fill="#111827"/>`, '#fde68a'),
}

const media = Object.keys(MEDIA_SVG).map((fileName, i) => ({
  id: `smd_${fileName.replace('.svg', '')}`,
  fileName,
  mediaType: 'image',
  url: `${MEDIA_HOST}/social/${fileName}`,
  thumbnailUrl: `${MEDIA_HOST}/social/${fileName}`,
  status: 'ready',
  altText: null,
  createdAt: daysAgo(10 - i),
  updatedAt: daysAgo(10 - i),
}))

const mediaId = (fileName) => `smd_${fileName.replace('.svg', '')}`

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

/** `day` of next month at `hour`, so the calendar's next page is full whatever day it is captured. */
const nextMonth = (day, hour, minute = 0) => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth() + 1, day, hour, minute).toISOString()
}

const post = (n, content, status, accountIds, scheduledAt, { media: files = [], created = daysAgo(3) } = {}) => ({
  id: `spo_${n}`,
  title: null,
  content,
  postType: 'post',
  status,
  targetAccountIds: accountIds,
  platformContent: null,
  mediaIds: files.map(mediaId),
  scheduledAt,
  publishedAt: null,
  timezone: 'Europe/Amsterdam',
  campaignId: 'scp_c3',
  labels: [],
  tags: [],
  createdByUserId: INES.id,
  createdAt: created,
  updatedAt: created,
})

const ALL = ['sac_1', 'sac_2', 'sac_3']

/** Planned for next month: the calendar page. The text's first words are what a day shows. */
const scheduled = [
  post(1, 'Happy new year from Utrecht! Thank you for riding with us in 2026. This year a new cargo bike joins the family.', 'scheduled', ALL, nextMonth(1, 11)),
  post(2, 'New year, new route? Our riders’ favourite commutes along the canals, with a map for each one.', 'scheduled', ['sac_1', 'sac_3'], nextMonth(4, 12)),
  post(3, 'Winter riding tip 1: lower your tyre pressure a little for more grip on wet cycle paths.', 'scheduled', ['sac_1', 'sac_4'], nextMonth(5, 9, 30)),
  post(4, 'Cargo C3 teaser #1: a longer box. Room for three kids, or a week of groceries. More in March.', 'scheduled', ['sac_1', 'sac_3', 'sac_4'], nextMonth(7, 18)),
  post(5, 'Workshop job opening: we are looking for a service technician in Utrecht. Bikes, batteries and good coffee.', 'scheduled', ['sac_2'], nextMonth(8, 10)),
  post(6, 'Weekend ride report: 60 km along the Vecht on a Trek T10, with one charge left over.', 'scheduled', ['sac_1', 'sac_4'], nextMonth(9, 10)),
  post(7, 'Winter riding tip 2: charge your battery indoors. Cold cells hold less charge on the first kilometres.', 'scheduled', ['sac_1', 'sac_4'], nextMonth(12, 9, 30)),
  post(8, 'Dealer of the month: Fietshuis Amstel in Amsterdam has the whole range in the shop this winter.', 'scheduled', ['sac_1', 'sac_3'], nextMonth(13, 12)),
  post(9, 'Cargo C3 teaser #2: 750 Wh. Twice the range of our first cargo bike, on one battery.', 'scheduled', ['sac_1', 'sac_3', 'sac_4', 'sac_5'], nextMonth(14, 18)),
  post(10, 'Spring roadshow 2027: test rides at eight dealers in five countries. Find a stop near you.', 'scheduled', ALL, nextMonth(15, 10)),
  post(11, 'Winter riding tip 3: lights on, always. All our bikes have them built in and wired to the battery.', 'scheduled', ['sac_1', 'sac_4'], nextMonth(19, 9, 30)),
  post(12, 'Inside the test lab: our engineers ride the C3 frame for 100,000 km on the rig in Utrecht.', 'scheduled', ['sac_1', 'sac_2', 'sac_4'], nextMonth(19, 16)),
  post(13, 'Cargo C3 teaser #3: the box comes off in ten seconds. Bike in the morning, cargo bike after school.', 'scheduled', ['sac_1', 'sac_3', 'sac_4', 'sac_5'], nextMonth(21, 18)),
  post(14, 'Wanted: new dealers in Austria, Italy and Spain for 2027. Read what we offer on velvoort.eu.', 'scheduled', ['sac_2'], nextMonth(22, 9)),
  post(15, 'Customer story: the Kuipers family swapped their second car for a Cargo C2 two years ago.', 'scheduled', ['sac_1', 'sac_3'], nextMonth(23, 11)),
  post(16, 'Winter riding tip 4: clean the chain after salty roads. A rag and a drop of oil is enough.', 'scheduled', ['sac_1', 'sac_4'], nextMonth(26, 9, 30)),
  post(17, 'Bike Expo, stand B14: come and sit in the new Cargo C3 before anyone else. Utrecht, 12 to 14 February.', 'scheduled', ALL, nextMonth(26, 10)),
  post(18, 'Cargo C3 teaser #4: one more month. Sign up for a test ride at your dealer on velvoort.eu.', 'scheduled', ['sac_1', 'sac_3', 'sac_4', 'sac_5'], nextMonth(28, 18)),
  post(19, 'Payday weekend deal: a free frame lock with every city bike ordered from the webshop.', 'scheduled', ['sac_1', 'sac_3'], nextMonth(29, 12)),
]

const drafts = [
  post(21, 'Meet the Cargo C3: a longer box, a 750 Wh battery and a box that comes off in ten seconds. Test rides from March.', 'draft', ['sac_1', 'sac_3', 'sac_4'], null, { media: ['c3-side.svg', 'c3-teaser.svg', 'family.svg'], created: hoursAgo(2) }),
  post(22, 'Three kids, one bike. Families in Utrecht tested the Cargo C3 for a month. Here is what they told us.', 'draft', ['sac_1', 'sac_3'], null, { media: ['family.svg'], created: hoursAgo(20) }),
  post(23, 'Our spring roadshow visits eight dealers in five countries. Book a free test ride and try the whole range.', 'draft', ['sac_1', 'sac_2', 'sac_3'], null, { media: ['roadshow.svg'], created: daysAgo(1) }),
  post(24, 'Why the C3 has a 750 Wh battery: a delivery round in Hamburg, a school run in winter and the numbers behind them.', 'draft', ['sac_2'], null, { media: ['battery.svg'], created: daysAgo(2) }),
  post(25, 'Bike shops in Austria, Italy and Spain: we are looking for new dealers for 2027. Here is what we offer.', 'draft', ['sac_2', 'sac_3'], null, { media: ['dealer.svg'], created: daysAgo(3) }),
  post(26, 'Save the date: the Cargo C3 arrives at our dealers on 1 March. Sign up for a test ride today.', 'draft', ['sac_1', 'sac_4', 'sac_5'], null, { media: ['c3-teaser.svg'], created: daysAgo(4) }),
]

/** Waiting for approval before they go on the calendar. */
const pending = [
  post(31, 'Coming on 1 March: the Velvoort Cargo C3, with a longer box for three kids, a 750 Wh battery and a box that comes off in ten seconds. Book a test ride at your dealer now.', 'pending_approval', ['sac_1', 'sac_3', 'sac_4', 'sac_5'], nextMonth(30, 18), { media: ['c3-side.svg'], created: hoursAgo(5) }),
  post(32, 'We are proud to announce our Cargo C3 launch partners: Rad & Tour in Köln, Cykelværkstedet Nørrebro in Copenhagen and Fietshuis Amstel in Amsterdam.', 'pending_approval', ['sac_2'], nextMonth(30, 10), { media: ['dealer.svg'], created: hoursAgo(26) }),
  post(33, 'Free test ride, free coffee: the Velvoort spring roadshow starts in Utrecht on 1 March. Sign up on velvoort.eu.', 'pending_approval', ['sac_1', 'sac_3'], nextMonth(31, 9), { media: ['roadshow.svg'], created: daysAgo(2) }),
]

const posts = [...scheduled, ...drafts, ...pending]

const approvals = pending.map((p, i) => ({
  id: `sap_${i + 1}`,
  postId: p.id,
  status: 'pending',
  submittedByUserId: INES.id,
  decisionNotes: null,
  submittedAt: p.createdAt,
  createdAt: p.createdAt,
  updatedAt: p.createdAt,
}))

const settings = {
  defaultTimezone: 'Europe/Amsterdam',
  defaultApprovalRequired: true,
  autoScheduleEnabled: false,
  hashtagSuggestions: false,
  linkShortening: false,
}

const handlers = [
  [
    'GET /api/social-posts',
    ({ url }) => {
      const status = url.searchParams.get('status')
      const limit = Number(url.searchParams.get('limit') ?? 100)
      return list((status ? posts.filter((p) => p.status === status) : posts).slice(0, limit))
    },
  ],
  ['GET /api/social-accounts', () => list(accounts)],
  ['GET /api/social-media', () => list(media)],
  ['GET /api/social-approvals', () => list(approvals)],
  ['GET /api/social-settings', () => ({ data: settings })],
  ['GET /api/social-settings/timezones', () => ({ data: ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/Copenhagen', 'Europe/London'] })],
]

/** The fixtures, plus the post images from MEDIA_HOST. */
const mockRoutes = async (page, env) => {
  await velvoort(handlers)(page, env)
  await page.route(`${MEDIA_HOST}/social/*`, (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()
    const body = MEDIA_SVG[file]
    return body ? route.fulfill({ status: 200, contentType: 'image/svg+xml', body }) : route.fulfill({ status: 404, body: '' })
  })
}

const restMouse = async (page) => page.mouse.move(1270, 790)

/** `YYYY-MM-DDTHH:mm` for the datetime-local input: `day` of next month at `hour`. */
const localInput = (day, hour) => {
  const date = new Date(nextMonth(day, hour))
  const pad = (v) => String(v).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour)}:00`
}

export default [
  appShot('social', 1, 'The content calendar for next month, with Cargo C3 teasers and winter riding tips planned', '/social/calendar', 'text=Content Calendar', {
    mockRoutes,
    steps: async (page) => {
      await page.locator('button:has(svg.lucide-chevron-right)').first().click()
      await page.getByText('Cargo C3 teaser #1:').first().waitFor({ state: 'visible' })
      // Open the 19th: its posts are listed under the month.
      await page.getByRole('button', { name: /^19\s*Winter riding tip 3/ }).click()
      await restMouse(page)
    },
  }),
  appShot('social', 2, 'A new post for the Cargo C3 launch in the composer, with its channels, image and planned time', '/social/queue', 'text=Cargo C3 teaser #1:', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New Post' }).last().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('@velvoortcycles').first().waitFor()
      for (const n of [0, 2, 3]) await dialog.getByRole('checkbox').nth(n).click()
      await dialog
        .getByRole('textbox')
        .first()
        .fill('Sneak peek: this is the box of the new Cargo C3. Room for three kids or a week of shopping, and it comes off in ten seconds. Test rides at your dealer from 1 March.')
      await dialog.locator('button:has(img[alt="c3-side.svg"])').click()
      await dialog.getByLabel('Schedule Post').click()
      const when = dialog.locator('input[type="datetime-local"]')
      await when.fill(localInput(20, 18))
      await when.evaluate((input) => input.blur())
      await page.waitForTimeout(400)
      await restMouse(page)
    },
  }),
  appShot('social', 3, 'Drafts for the launch with their images and the channels each is meant for', '/social/drafts', 'text=Meet the Cargo C3', {
    mockRoutes,
    steps: restMouse,
  }),
  appShot('social', 4, 'Launch posts waiting for approval, with review notes and approve or reject buttons', '/social/approvals', 'text=Coming on 1 March: the Velvoort Cargo C3', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('textbox').first().fill('Looks great. Can we add the dealer finder link at the end?')
      await page.getByRole('textbox').first().evaluate((el) => el.blur())
      await restMouse(page)
    },
  }),
]

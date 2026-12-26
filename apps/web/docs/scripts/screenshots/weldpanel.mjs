// WeldPanel: the traffic overview of a project (weldpanel/index.md) and the
// live view (weldpanel/overview-and-live.md), for Acme Studio's website.
import { daysAgo, fixtures, list, minutesAgo, moduleShot } from './shot.mjs'

const PROJECT_ID = 'wpp_website'

const project = {
  id: PROJECT_ID,
  name: 'acmestudio.example',
  kind: 'website',
  status: 'active',
  token: 'wpk_9f2c41d7a8',
  allowedDomains: ['acmestudio.example'],
  settings: {
    autocapture: true,
    maskingLevel: 'balanced',
    consentMode: 'required',
    recordingSampleRate: 0.5,
    excludedUrls: [],
    ipFilters: [],
    botFilter: true,
    aiEnabled: true,
  },
  createdByUserId: 'user_alex',
  createdAt: daysAgo(140),
  updatedAt: daysAgo(12),
}

// ---------------------------------------------------------------------------
// Overview (`POST /api/panel/query`, kind `web`)
// ---------------------------------------------------------------------------

const DAYS = 30
const dayKey = (d) => {
  const date = new Date()
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() - d)
  return date.toISOString().slice(0, 10)
}

/** Visitors `age` days ago: a dip at the weekend and a slow upward trend. */
const visitorsOn = (age) => {
  const date = new Date(`${dayKey(age)}T12:00:00Z`)
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6
  const wobble = [0, 23, -14, 31, -6, 17, -21, 9, 26, -11][age % 10]
  return Math.round((weekend ? 330 * 0.62 : 330) + wobble - age * 1.1)
}

const series = Array.from({ length: DAYS }, (_, k) => {
  const i = DAYS - 1 - k
  const visitors = visitorsOn(i)
  return { bucket: dayKey(i), visitors, pageviews: Math.round(visitors * (2.6 + (i % 4) * 0.12)) }
})
const previousSeries = Array.from({ length: DAYS }, (_, k) => {
  const i = DAYS - 1 - k
  const visitors = visitorsOn(i + DAYS)
  return { bucket: dayKey(i + DAYS), visitors, pageviews: Math.round(visitors * 2.55) }
})

const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0)
const row = (value, visitors, events = Math.round(visitors * 2.4)) => ({ value, visitors, events })

const range = {
  from: `${dayKey(DAYS - 1)}T00:00:00.000Z`,
  to: new Date().toISOString(),
  timezone: 'Europe/Amsterdam',
  clampedToRetention: false,
  previousFrom: `${dayKey(2 * DAYS - 1)}T00:00:00.000Z`,
  previousTo: `${dayKey(DAYS)}T23:59:59.000Z`,
}

const webResult = {
  range,
  interval: 'day',
  totals: {
    visitors: Math.round(sum(series, 'visitors') * 0.71),
    visits: Math.round(sum(series, 'visitors') * 0.93),
    pageviews: sum(series, 'pageviews'),
    bounceRate: 0.384,
    avgVisitDurationSeconds: 154,
  },
  previousTotals: {
    visitors: Math.round(sum(previousSeries, 'visitors') * 0.72),
    visits: Math.round(sum(previousSeries, 'visitors') * 0.94),
    pageviews: sum(previousSeries, 'pageviews'),
    bounceRate: 0.412,
    avgVisitDurationSeconds: 139,
  },
  series,
  previousSeries,
  topPages: [
    row('/', 4820),
    row('/work', 2215),
    row('/pricing', 1874),
    row('/about', 1236),
    row('/blog/designing-for-trust', 1048),
    row('/contact', 912),
    row('/work/harbour-museum', 655),
    row('/blog/colour-systems', 488),
  ],
  entryExitPages: [
    { value: '/', entries: 3910, exits: 1620 },
    { value: '/blog/designing-for-trust', entries: 940, exits: 610 },
    { value: '/pricing', entries: 715, exits: 980 },
    { value: '/work', entries: 602, exits: 455 },
    { value: '/contact', entries: 214, exits: 702 },
    { value: '/about', entries: 188, exits: 341 },
  ],
  channels: [
    row('Organic Search', 3460),
    row('Direct', 2685),
    row('Referral', 1142),
    row('Organic Social', 806),
    row('Email', 512),
    row('Paid Search', 230),
  ],
  sources: [
    row('', 2685),
    row('search.example.com', 1450),
    row('find.example.net', 1012),
    row('social.example.org', 640),
    row('designweekly.example', 598),
    row('agencylist.example.net', 208),
    row('blog.example.org', 186),
  ],
  utmSources: [row('newsletter', 512), row('social', 233), row('partner-site', 97)],
  utmMediums: [row('email', 512), row('social', 233), row('referral', 97)],
  utmCampaigns: [row('december-digest', 341), row('case-study-launch', 204), row('webinar-q4', 88)],
  countries: [
    row('NL', 3920),
    row('BE', 1310),
    row('DE', 1184),
    row('FR', 872),
    row('ES', 418),
    row('IT', 296),
    row('AT', 201),
    row('IE', 164),
  ],
  regions: [row('NL / Noord-Holland', 1630), row('NL / Zuid-Holland', 905), row('BE / Antwerpen', 512), row('DE / Berlin', 470)],
  cities: [row('NL / Amsterdam', 1402), row('NL / Rotterdam', 611), row('BE / Antwerpen', 498), row('DE / Berlin', 470)],
  devices: [row('desktop', 5340), row('mobile', 3010), row('tablet', 485)],
  browsers: [row('Chrome', 4120), row('Safari', 2380), row('Firefox', 1205), row('Edge', 860), row('Samsung Internet', 170)],
  operatingSystems: [row('Windows', 3310), row('macOS', 2045), row('iOS', 1820), row('Android', 1345), row('Linux', 315)],
  screenSizes: [row('laptop', 3150), row('mobile', 3010), row('desktop', 1720), row('tablet', 485), row('wide', 470)],
  hostnames: [row('acmestudio.example', 8835)],
  goals: [],
}

// ---------------------------------------------------------------------------
// Live (`GET /api/panel/live`)
// ---------------------------------------------------------------------------

const livePages = ['/', '/pricing', '/work', '/blog/designing-for-trust', '/contact', '/about', '/work/harbour-museum']
const liveCountries = ['NL', 'NL', 'BE', 'DE', 'NL', 'FR', 'DE', 'ES', 'NL', 'BE', 'IE', 'AT', 'NL', 'IT', 'FR', 'NL', 'DE', 'NL']
const liveDevices = ['desktop', 'mobile', 'desktop', 'desktop', 'mobile', 'tablet']

const sessions = liveCountries.map((country, i) => {
  const lastActive = i < 7 ? (i * 37) % 4 + 0.3 : 5 + ((i * 13) % 24)
  const onSite = lastActive + 2 + ((i * 7) % 11)
  return {
    sessionId: `wps_live_${i}`,
    distinctId: `anon_${(48213 + i * 7919).toString(36)}`,
    path: livePages[(i * 3) % livePages.length],
    title: null,
    country,
    deviceType: liveDevices[i % liveDevices.length],
    ts: minutesAgo(lastActive),
    startedAt: minutesAgo(onSite),
    pageviews: 1 + ((i * 5) % 6),
  }
})

const live = {
  projectId: PROJECT_ID,
  visitors: sessions.filter((s) => Date.now() - Date.parse(s.ts) < 5 * 60_000).length,
  visitors30m: sessions.length,
  perMinute: Array.from({ length: 30 }, (_, i) => 5 + ((i * 7) % 6) + Math.round(i / 5)),
  sessions,
}

const usage = {
  month: new Date().toISOString().slice(0, 7),
  planSlug: 'business',
  events: { used: 184_200, allowance: 1_000_000, blocksCharged: 0, creditsCharged: 0 },
  recordings: { used: 1_260, allowance: 10_000, blocksCharged: 0, creditsCharged: 0 },
  quota: 'ok',
  retention: { eventsMonths: 24, recordingsDays: 90, favoritesMonths: 24 },
  projects: [{ projectId: PROJECT_ID, name: project.name, events: 184_200, recordings: 1_260 }],
}

/** The overview narrowed to one country, as the server answers a country filter. */
function forCountry(code) {
  const share = (webResult.countries.find((c) => c.value === code)?.visitors ?? 0) / webResult.totals.visitors
  const scaleRows = (rows) => rows.map((r) => ({ ...r, visitors: Math.round(r.visitors * share), events: Math.round(r.events * share) }))
  const scaleTotals = (t) => ({ ...t, visitors: Math.round(t.visitors * share), visits: Math.round(t.visits * share), pageviews: Math.round(t.pageviews * share) })
  const scaleSeries = (rows) => rows.map((r, i) => ({ ...r, visitors: Math.round(r.visitors * share * (0.94 + (i % 5) * 0.03)), pageviews: Math.round(r.pageviews * share) }))
  return {
    ...webResult,
    totals: scaleTotals(webResult.totals),
    previousTotals: scaleTotals(webResult.previousTotals),
    series: scaleSeries(webResult.series),
    previousSeries: scaleSeries(webResult.previousSeries),
    topPages: scaleRows(webResult.topPages),
    entryExitPages: webResult.entryExitPages.map((r) => ({ ...r, entries: Math.round(r.entries * share), exits: Math.round(r.exits * share) })),
    channels: scaleRows(webResult.channels),
    sources: scaleRows(webResult.sources),
    utmSources: scaleRows(webResult.utmSources),
    utmMediums: scaleRows(webResult.utmMediums),
    utmCampaigns: scaleRows(webResult.utmCampaigns),
    countries: webResult.countries.filter((c) => c.value === code),
    regions: webResult.regions.filter((r) => r.value.startsWith(`${code} /`)),
    cities: webResult.cities.filter((r) => r.value.startsWith(`${code} /`)),
    devices: scaleRows(webResult.devices),
    browsers: scaleRows(webResult.browsers),
    operatingSystems: scaleRows(webResult.operatingSystems),
    screenSizes: scaleRows(webResult.screenSizes),
    hostnames: scaleRows(webResult.hostnames),
  }
}

const countryFilter = (spec) =>
  (spec?.filters ?? []).find((f) => f.source === 'column' && f.field === 'country' && f.operator === 'eq')?.value

// ---------------------------------------------------------------------------
// Events (`POST /api/panel/query`, kind `events`)
// ---------------------------------------------------------------------------

const event = (i, minutes, name, path, who, extra = {}) => ({
  eventId: `evt_${String(i).padStart(4, '0')}`,
  name,
  ts: new Date(Date.now() - minutes * 60_000 - i * 7_000).toISOString(),
  distinctId: who.id,
  userId: who.anonymous ? null : who.id,
  sessionId: `ses_${who.id}`,
  url: `https://acmestudio.example${path}`,
  path,
  title: null,
  referrer: null,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  region: null,
  city: who.city,
  country: who.country,
  deviceType: 'desktop',
  browser: 'Firefox',
  os: 'macOS',
  detail: null,
  lib: 'web',
  properties: {},
  ...extra,
})
const emma = { id: 'emma@northwind.example', country: 'NL', city: 'Utrecht' }
const lucas = { id: 'lucas@fabrikam.example', country: 'DE', city: 'Berlin' }
const visitor = { id: 'anon-7c41d09e', country: 'FR', city: 'Lyon', anonymous: true }
const eventsResult = {
  range,
  events: [
    event(1, 6, 'Quote requested', '/contact', emma, { properties: { service: 'Brand identity', budget: 7500, newsletter: true, $user_id: emma.id } }),
    event(2, 7, '$autocapture', '/contact', emma, { detail: 'Request a quote' }),
    event(3, 8, '$pageview', '/contact', emma),
    event(4, 11, '$pageview', '/blog/designing-for-trust', visitor),
    event(5, 13, 'Brochure downloaded', '/services', lucas, { properties: { file: 'services-2026.pdf' } }),
    event(6, 14, '$pageview', '/services', lucas),
    event(7, 16, '$autocapture', '/', lucas, { detail: 'Our services' }),
    event(8, 17, '$pageview', '/', lucas),
    event(9, 22, 'Newsletter signup', '/blog', visitor, { properties: { source: 'blog_footer' } }),
    event(10, 24, '$pageview', '/blog', visitor),
    event(11, 31, '$pageview', '/work', emma),
    event(12, 32, '$pageview', '/', emma),
  ],
  hasMore: false,
  nextCursor: null,
}

// ---------------------------------------------------------------------------
// Bots (`POST /api/panel/query`, kind `bots`)
// ---------------------------------------------------------------------------

const botVisit = (i, minutes, reason, botName, entryPath, country, events) => ({
  id: `bot_${i}`,
  sessionId: null,
  visitorId: `bot_${i}`,
  userId: null,
  lasting: false,
  reason,
  botName,
  host: 'acmestudio.example',
  entryPath,
  country,
  deviceType: 'desktop',
  browser: 'Chrome',
  os: 'Linux',
  events,
  pageviews: Math.min(events, 4),
  startedAt: minutesAgo(minutes + 1),
  lastSeenAt: minutesAgo(minutes),
})
const botsResult = {
  range,
  reasons: [
    { reason: 'crawler', visits: 214, events: 655 },
    { reason: 'headless', visits: 31, events: 188 },
    { reason: 'datacenter', visits: 17, events: 29 },
    { reason: 'rate', visits: 2, events: 1540 },
  ],
  visits: [
    botVisit(1, 4, 'crawler', 'Googlebot', '/services', 'US', 3),
    botVisit(2, 12, 'crawler', 'UptimeRobot', '/', 'DE', 1),
    botVisit(3, 19, 'headless', 'HeadlessChrome', '/contact', 'NL', 9),
    botVisit(4, 41, 'crawler', 'bingbot', '/blog/designing-for-trust', 'US', 2),
    botVisit(5, 66, 'datacenter', null, '/work', 'IE', 2),
    botVisit(6, 83, 'crawler', 'GPTBot', '/blog', 'US', 6),
    botVisit(7, 125, 'crawler', 'Googlebot', '/work', 'US', 4),
    botVisit(8, 171, 'rate', null, '/services', 'SG', 770),
    botVisit(9, 204, 'crawler', 'AhrefsBot', '/blog', 'FR', 5),
    botVisit(10, 262, 'crawler', 'UptimeRobot', '/', 'DE', 1),
  ],
  hasMore: false,
  nextCursor: null,
}

/** What `POST /api/panel/query` answers: the events and bots pages and the overview, nothing else. */
function queryAnswer(query) {
  if (query?.kind === 'bots') {
    return { data: { kind: 'bots', result: botsResult, dataAsOf: minutesAgo(3), cached: false } }
  }
  if (query?.kind === 'events') {
    return { data: { kind: 'events', result: eventsResult, dataAsOf: minutesAgo(3), cached: false } }
  }
  if (query?.kind === 'web') {
    const country = countryFilter(query)
    const result = country ? forCountry(country) : webResult
    return { data: { kind: 'web', result, dataAsOf: minutesAgo(3), cached: false } }
  }
  return { status: 404, body: { error: { code: 'not_mocked', message: 'No fixture for this query' } } }
}

const mockRoutes = fixtures([
  [/^GET \/api\/panel\/projects$/, () => list([project])],
  [new RegExp(`^GET /api/panel/projects/${PROJECT_ID}$`), () => ({ data: project })],
  [/^GET \/api\/panel\/usage$/, () => ({ data: usage })],
  [/^GET \/api\/panel\/live$/, () => ({ data: live })],
  [/^GET \/api\/panel\/(annotations|cohorts|lexicon|custom-events|computed-properties|group-types)$/, () => list([])],
  [
    /^POST \/api\/panel\/query$/,
    ({ json }) => queryAnswer(json),
  ],
])

export default [
  moduleShot('weldpanel-overview.png', '/weldpanel', 'text="/blog/designing-for-trust"', { mockRoutes }),
  moduleShot('weldpanel-overview-filters.png', '/weldpanel', 'text="/blog/designing-for-trust"', {
    mockRoutes,
    steps: async (page) => {
      // Click a country in the Countries list: the whole page filters on it.
      await page.getByText('Netherlands', { exact: true }).first().click()
      await page.waitForTimeout(1500)
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0
      })
      await page.waitForTimeout(500)
    },
  }),
  moduleShot('weldpanel-events.png', '/weldpanel/events', 'text="Quote requested"', {
    mockRoutes,
    steps: async (page) => {
      // Open the newest event: its properties and details.
      await page.getByRole('button', { name: 'View', exact: true }).first().click()
      await page.waitForTimeout(1000)
    },
  }),
  moduleShot('weldpanel-bots.png', '/weldpanel/bots', 'text="HeadlessChrome"', { mockRoutes }),
  moduleShot('weldpanel-live.png', '/weldpanel/live', 'text="/blog/designing-for-trust"', { mockRoutes }),
]

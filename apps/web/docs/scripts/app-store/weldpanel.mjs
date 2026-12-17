// WeldPanel's App Store images: traffic to velvoort.eu, who is on it right now,
// the webshop's checkout funnel and the dealer portal's retention. Data from
// `./company.mjs`.
import { COMPANY, TEAM } from './company.mjs'
import { appShot, daysAgo, list, minutesAgo, velvoort } from './shot.mjs'

const SITE = 'wpp_velvoort_site'
const APP = 'wpp_velvoort_dealers'

function panelProject(id, name, kind, domains, age) {
  return {
    id,
    name,
    kind,
    status: 'active',
    token: `wpk_${id.slice(-6)}0000`,
    allowedDomains: domains,
    settings: {
      autocapture: true,
      maskingLevel: 'balanced',
      consentMode: 'required',
      recordingSampleRate: 0.5,
      excludedUrls: [],
      ipFilters: [],
      aiEnabled: true,
    },
    createdByUserId: 'usr_lukas',
    createdAt: daysAgo(age),
    updatedAt: daysAgo(6),
  }
}

const projects = [
  panelProject(SITE, COMPANY.domain, 'website', [COMPANY.domain, `shop.${COMPANY.domain}`], 410),
  panelProject(APP, 'Dealer portal', 'app', [`dealers.${COMPANY.domain}`], 260),
]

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

/**
 * Visitors `age` days ago: busier at the weekend (people shop for bikes on
 * Saturday), a December gift-season climb, and the odd newsletter spike.
 */
const visitorsOn = (age) => {
  const date = new Date(`${dayKey(age)}T12:00:00Z`)
  const day = date.getUTCDay()
  const weekendBoost = day === 6 ? 1.22 : day === 0 ? 1.12 : 1
  const wobble = [0, 41, -28, 63, -12, 35, -47, 18, 52, -22, 9, -36][age % 12]
  const newsletter = age === 9 || age === 23 ? 310 : 0
  return Math.round((1180 - age * 6.5) * weekendBoost + wobble + newsletter)
}

const series = Array.from({ length: DAYS }, (_, k) => {
  const i = DAYS - 1 - k
  const visitors = visitorsOn(i)
  return { bucket: dayKey(i), visitors, pageviews: Math.round(visitors * (3.4 + (i % 5) * 0.11)) }
})
const previousSeries = Array.from({ length: DAYS }, (_, k) => {
  const i = DAYS - 1 - k
  const visitors = Math.round(visitorsOn(i + DAYS) * 0.94)
  return { bucket: dayKey(i + DAYS), visitors, pageviews: Math.round(visitors * 3.3) }
})

const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0)
const row = (value, visitors, events = Math.round(visitors * 2.7)) => ({ value, visitors, events })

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
    visitors: Math.round(sum(series, 'visitors') * 0.74),
    visits: Math.round(sum(series, 'visitors') * 0.96),
    pageviews: sum(series, 'pageviews'),
    bounceRate: 0.312,
    avgVisitDurationSeconds: 208,
  },
  previousTotals: {
    visitors: Math.round(sum(previousSeries, 'visitors') * 0.75),
    visits: Math.round(sum(previousSeries, 'visitors') * 0.97),
    pageviews: sum(previousSeries, 'pageviews'),
    bounceRate: 0.344,
    avgVisitDurationSeconds: 186,
  },
  series,
  previousSeries,
  topPages: [
    row('/', 9840),
    row('/cargo-c2', 6120),
    row('/stad-s8', 4385),
    row('/test-ride', 3610),
    row('/dealers', 2974),
    row('/trek-t10', 2402),
    row('/speed-s45', 1736),
    row('/blog/winter-battery-care', 1418),
    row('/fold-f1', 1205),
    row('/service-plus', 864),
  ],
  entryExitPages: [
    { value: '/', entries: 7920, exits: 3015 },
    { value: '/cargo-c2', entries: 3480, exits: 1610 },
    { value: '/blog/winter-battery-care', entries: 1290, exits: 905 },
    { value: '/stad-s8', entries: 1105, exits: 1244 },
    { value: '/test-ride', entries: 640, exits: 1930 },
    { value: '/dealers', entries: 512, exits: 1366 },
  ],
  channels: [
    row('Organic Search', 7840),
    row('Direct', 5260),
    row('Email', 2115),
    row('Organic Social', 1690),
    row('Referral', 1312),
    row('Paid Search', 845),
  ],
  sources: [
    row('', 5260),
    row('google.com', 6935),
    row('ecosia.org', 884),
    row('bing.com', 612),
    row('instagram.com', 1095),
    row('fietsersforum.nl', 418),
    row('cargobike-review.eu', 362),
    row('duckduckgo.com', 224),
  ],
  utmSources: [row('newsletter', 2115), row('instagram', 640), row('dealer-site', 302)],
  utmMediums: [row('email', 2115), row('social', 640), row('referral', 302)],
  utmCampaigns: [row('december-gift-guide', 1240), row('cargo-c2-winter', 610), row('test-ride-days', 265)],
  countries: [
    row('NL', 8240),
    row('DE', 3910),
    row('BE', 2185),
    row('FR', 1460),
    row('DK', 1025),
    row('SE', 812),
    row('AT', 540),
    row('IT', 436),
  ],
  regions: [row('NL / Utrecht', 2410), row('NL / Noord-Holland', 2105), row('DE / Nordrhein-Westfalen', 1320), row('BE / Antwerpen', 760)],
  cities: [row('NL / Utrecht', 1980), row('NL / Amsterdam', 1755), row('DE / Köln', 812), row('BE / Antwerpen', 640)],
  devices: [row('mobile', 10450), row('desktop', 7140), row('tablet', 1015)],
  browsers: [row('Chrome', 7820), row('Safari', 6240), row('Firefox', 1960), row('Edge', 1480), row('Samsung Internet', 1105)],
  operatingSystems: [row('iOS', 5890), row('Android', 4560), row('Windows', 4310), row('macOS', 3125), row('Linux', 720)],
  screenSizes: [row('mobile', 10450), row('laptop', 4380), row('desktop', 2210), row('tablet', 1015), row('wide', 550)],
  hostnames: [row(COMPANY.domain, 17240), row(`shop.${COMPANY.domain}`, 1365)],
  goals: [],
}

// ---------------------------------------------------------------------------
// Live (`GET /api/panel/live`)
// ---------------------------------------------------------------------------

const livePages = ['/cargo-c2', '/', '/test-ride', '/stad-s8', '/dealers', '/checkout', '/trek-t10', '/blog/winter-battery-care', '/speed-s45', '/fold-f1']
const liveCountries = ['NL', 'DE', 'NL', 'BE', 'NL', 'DK', 'DE', 'FR', 'NL', 'SE', 'BE', 'NL', 'AT', 'DE', 'NL', 'IT', 'FR', 'NL', 'DE', 'NL', 'ES', 'BE']
const liveDevices = ['mobile', 'desktop', 'mobile', 'desktop', 'mobile', 'tablet', 'mobile']

const sessions = liveCountries.map((country, i) => {
  const lastActive = i < 9 ? ((i * 37) % 4) + 0.2 : 5 + ((i * 13) % 24)
  const onSite = lastActive + 1.5 + ((i * 7) % 13)
  return {
    sessionId: `wps_vv_${i}`,
    distinctId: `anon_${(73129 + i * 6151).toString(36)}`,
    path: livePages[(i * 3) % livePages.length],
    title: null,
    country,
    deviceType: liveDevices[i % liveDevices.length],
    ts: minutesAgo(lastActive),
    startedAt: minutesAgo(onSite),
    pageviews: 1 + ((i * 5) % 7),
  }
})

const live = {
  projectId: SITE,
  visitors: sessions.filter((s) => Date.now() - Date.parse(s.ts) < 5 * 60_000).length,
  visitors30m: sessions.length,
  perMinute: Array.from({ length: 30 }, (_, i) => 9 + ((i * 7) % 8) + Math.round(i / 4)),
  sessions,
}

const usage = {
  month: new Date().toISOString().slice(0, 7),
  planSlug: 'business',
  events: { used: 612_400, allowance: 1_000_000, blocksCharged: 0, creditsCharged: 0 },
  recordings: { used: 3_840, allowance: 10_000, blocksCharged: 0, creditsCharged: 0 },
  quota: 'ok',
  retention: { eventsMonths: 24, recordingsDays: 90, favoritesMonths: 24 },
  projects: [
    { projectId: SITE, name: COMPANY.domain, events: 488_100, recordings: 3_120 },
    { projectId: APP, name: 'Dealer portal', events: 124_300, recordings: 720 },
  ],
}

// ---------------------------------------------------------------------------
// Saved reports: the webshop's checkout funnel and the dealer portal's retention
// ---------------------------------------------------------------------------

const FUNNEL = 'rep_vv_checkout'
const RETENTION = 'rep_vv_dealer_retention'

const funnelSteps = [
  ['bike_viewed', 'Viewed a bike', 15840, null],
  ['add_to_cart', 'Added to cart', 4126, 412],
  ['checkout_started', 'Started checkout', 2371, 186],
  ['delivery_slot_chosen', 'Chose a delivery slot', 1904, 214],
  ['order_paid', 'Paid', 1517, 157],
]

const funnelSpec = {
  kind: 'funnel',
  projectId: SITE,
  dateRange: { preset: '30d' },
  steps: funnelSteps.map(([event, label]) => ({ event, label })),
  window: { value: 7, unit: 'day' },
  order: 'loose',
}

function funnelStepRows(scale = 1) {
  return funnelSteps.map(([event, label, count, seconds], index) => {
    const n = Math.round(count * scale)
    const prev = index === 0 ? n : Math.round(funnelSteps[index - 1][2] * scale)
    const first = Math.round(funnelSteps[0][2] * scale)
    return {
      index,
      event,
      label,
      count: n,
      conversionFromPrevious: index === 0 ? 1 : n / prev,
      conversionFromFirst: n / first,
      droppedOff: prev - n,
      avgSecondsFromPrevious: seconds,
    }
  })
}

const funnelResult = {
  range,
  steps: funnelStepRows(),
  overallConversion: funnelSteps.at(-1)[2] / funnelSteps[0][2],
  breakdowns: null,
}

const retentionSpec = {
  kind: 'retention',
  projectId: APP,
  dateRange: { preset: '90d' },
  firstEvent: 'account_activated',
  returnEvent: 'stock_checked',
  interval: 'week',
  periods: 8,
  mode: 'first_time',
}

/** Monday `weeks` weeks ago, `YYYY-MM-DD`. */
const weekKey = (weeks) => {
  const date = new Date()
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) - weeks * 7)
  return date.toISOString().slice(0, 10)
}

// Dealer staff who activated their portal account each week (portal v2 went out to more
// dealers every week), and the share who came back to check stock in each week after.
const cohortSizes = [38, 42, 35, 51, 47, 64, 58, 72, 69]
const retentionCurve = [1, 0.84, 0.79, 0.76, 0.74, 0.72, 0.71, 0.7, 0.68]
const cohorts = cohortSizes.map((size, i) => {
  const age = cohortSizes.length - 1 - i
  const counts = []
  for (let p = 0; p <= Math.min(age, 8); p++) {
    const wobble = p === 0 ? 0 : [0.02, -0.015, 0.01, -0.02, 0.025, -0.01, 0.015, -0.005, 0][(i + p) % 9]
    counts.push(Math.round(size * Math.min(1, retentionCurve[p] + wobble)))
  }
  return { cohort: weekKey(age), size, counts }
})
const averageRetention = retentionCurve.map((_, p) => {
  const old = cohorts.filter((c) => c.counts.length > p)
  const total = old.reduce((s, c) => s + c.size, 0)
  return old.reduce((s, c) => s + c.counts[p], 0) / total
})
const retentionResult = {
  range: { ...range, from: `${weekKey(8)}T00:00:00.000Z` },
  interval: 'week',
  periods: 8,
  cohorts,
  averageRetention,
  mode: 'first_time',
  unbounded: false,
  breakdowns: null,
}

const reports = [
  {
    id: FUNNEL,
    projectId: SITE,
    kind: 'funnel',
    name: 'Webshop checkout',
    description: 'From a bike page to a paid order, within a week.',
    spec: funnelSpec,
    ownerUserId: 'usr_ravi',
    visibility: 'workspace',
    createdAt: daysAgo(64),
    updatedAt: daysAgo(3),
  },
  {
    id: RETENTION,
    projectId: APP,
    kind: 'retention',
    name: 'Dealer staff who keep coming back',
    description: 'Of the dealer staff who activated a portal account, how many check stock in the weeks after.',
    spec: retentionSpec,
    ownerUserId: 'usr_tomasz',
    visibility: 'workspace',
    createdAt: daysAgo(88),
    updatedAt: daysAgo(5),
  },
]

const lexicon = [
  ['bike_viewed', 'Viewed a bike'],
  ['add_to_cart', 'Added to cart'],
  ['checkout_started', 'Started checkout'],
  ['delivery_slot_chosen', 'Chose a delivery slot'],
  ['order_paid', 'Paid'],
  ['test_ride_booked', 'Booked a test ride'],
  ['account_activated', 'Activated a portal account'],
  ['stock_checked', 'Checked stock'],
]

const handlers = [
  [/^GET \/api\/panel\/projects$/, () => list(projects)],
  [new RegExp(`^GET /api/panel/projects/(${SITE}|${APP})$`), ({ url }) => ({ data: projects.find((p) => url.pathname.endsWith(p.id)) })],
  [/^GET \/api\/panel\/usage$/, () => ({ data: usage })],
  [/^GET \/api\/panel\/live$/, () => ({ data: live })],
  [new RegExp(`^GET /api/panel/reports/(${FUNNEL}|${RETENTION})$`), ({ url }) => ({ data: reports.find((r) => url.pathname.endsWith(r.id)) })],
  [/^GET \/api\/panel\/reports$/, () => list(reports)],
  [
    /^GET \/api\/panel\/lexicon$/,
    () => ({
      data: {
        events: lexicon.map(([name], i) => ({ name, seen: true, count30d: 48000 - i * 5100, description: null, hidden: false, verified: true, definitionId: null })),
        properties: [],
        scannedAt: minutesAgo(40),
      },
    }),
  ],
  [/^GET \/api\/panel\/(annotations|cohorts|custom-events|computed-properties)$/, () => list([])],
  [
    /^POST \/api\/panel\/query$/,
    ({ json }) =>
      json?.kind === 'web'
        ? { data: { kind: 'web', result: webResult, dataAsOf: minutesAgo(2), cached: false } }
        : json?.kind === 'funnel'
          ? { data: { kind: 'funnel', result: funnelResult, dataAsOf: minutesAgo(4), cached: false } }
          : json?.kind === 'retention'
            ? { data: { kind: 'retention', result: retentionResult, dataAsOf: minutesAgo(6), cached: false } }
            : { status: 404, body: { error: { code: 'not_mocked', message: 'No fixture for this query' } } },
  ],
]

const restMouse = async (page) => page.mouse.move(page.viewportSize().width - 10, page.viewportSize().height - 10)

/** Scroll the page's content (the nearest scrolling box around `selector`) to `top`. */
const scrollContent = (page, selector, top) =>
  page.evaluate(
    ([sel, y]) => {
      let el = document.querySelector(sel)
      while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement
      if (el) el.scrollTop = y
    },
    [selector, top],
  )

export default [
  appShot('weldpanel', 1, 'Visitors to velvoort.eu over the last 30 days, with the top pages, sources and countries', '/weldpanel', 'text="/blog/winter-battery-care"', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldpanel', 2, 'Who is on velvoort.eu right now: where they are, which page they are reading and on what device', '/weldpanel/live', 'text="/cargo-c2"', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      // Fly the map to Germany, one step back out to see Velvoort's countries, then bring the lists up.
      await page.getByRole('button', { name: /^Germany/ }).first().click()
      await page.waitForTimeout(1500)
      await page.getByRole('button', { name: 'Zoom out' }).click()
      await page.waitForTimeout(1200)
      // Pan down a little, so Denmark and Sweden come into view above the Netherlands.
      await page.mouse.move(760, 300)
      await page.mouse.down()
      await page.mouse.move(760, 360, { steps: 8 })
      await page.mouse.move(760, 420, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(800)
      await scrollContent(page, '[data-testid="live-panel"]', Number(process.env.LIVE_SCROLL ?? 190))
      await restMouse(page)
    },
  }),
  appShot('weldpanel', 3, 'The velvoort.eu checkout funnel: how many visitors go from a bike page to a paid order, step by step', `/weldpanel/funnels?report=${FUNNEL}`, 'text=Chose a delivery slot', {
    // A little wider than the others, so the funnel's toolbar fits on one row.
    viewport: { width: 1440, height: 900 },
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      // Fold the module sidebar away, so the funnel gets the room.
      await page.mouse.click(299, 29)
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
  appShot('weldpanel', 4, 'Weekly retention in the dealer portal: of the dealer staff who joined each week, the share who came back to check stock', `/weldpanel/retention?report=${RETENTION}`, 'text=Dealer staff who keep coming back', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
]

export { TEAM }

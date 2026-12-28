// WeldReach: prospects and a campaign's sequence (weldreach/index.md, weldreach/campaigns.md).
// No mailbox provider is available on weldsuite.eu, so the shots stay on what a
// workspace can do without one: import prospects and write draft campaigns.
import { change, count, dayPoints, metric, overview, ratio, row, sum } from './analytics-fixture.mjs'
import { daysAgo, fixtures, hoursAgo, list, moduleShot } from './shot.mjs'

const access = {
  status: 'approved',
  limits: { maxDomains: 3, maxMailboxes: 10, maxDailySends: 500, allowConsumerRecipients: false, forceAllowDomains: [] },
  usage: { domains: 0, mailboxes: 0, sendsToday: 0 },
  sendingEnabled: true,
}

const prospectLists = [
  { id: 'rpl_1', name: 'Logistics, Benelux', description: null, source: 'csv', sourceRef: null, prospectCount: 6, createdAt: daysAgo(12) },
  { id: 'rpl_2', name: 'Retail buyers, DACH', description: null, source: 'csv', sourceRef: null, prospectCount: 3, createdAt: daysAgo(9) },
  { id: 'rpl_3', name: 'Event follow-ups', description: null, source: 'manual', sourceRef: null, prospectCount: 2, createdAt: daysAgo(4) },
]

const prospect = (n, firstName, lastName, email, companyName, title, validation, source, age) => ({
  id: `rpr_${n}`,
  email,
  firstName,
  lastName,
  companyName,
  companyDomain: email.split('@')[1],
  title,
  timezone: 'Europe/Amsterdam',
  customFields: {},
  source,
  sourceRef: null,
  personId: null,
  validation,
  createdAt: age,
})

export const prospects = [
  prospect(1, 'Lotte', 'van Dijk', 'lotte.vandijk@harbourline.example.com', 'Harbourline Logistics', 'Head of Operations', 'valid', 'csv', hoursAgo(3)),
  prospect(2, 'Matthias', 'Kremer', 'm.kremer@kremer-handel.example.org', 'Kremer Handel', 'Purchasing Manager', 'valid', 'csv', hoursAgo(3)),
  prospect(3, 'Sophie', 'Lambert', 'sophie.lambert@atelier-nord.example.net', 'Atelier Nord', 'Founder', 'valid', 'manual', daysAgo(1)),
  prospect(4, 'Jonas', 'Peeters', 'jonas.peeters@scheldt-freight.example.com', 'Scheldt Freight', 'Fleet Manager', 'valid', 'csv', daysAgo(2)),
  prospect(5, null, null, 'info@polderpack.example.com', 'Polderpack', null, 'role', 'csv', daysAgo(2)),
  prospect(6, 'Anouk', 'Bakker', 'anouk@bakker-cargo.example.org', 'Bakker Cargo', 'Managing Director', 'valid', 'csv', daysAgo(3)),
  prospect(7, 'Felix', 'Wagner', 'felix.wagner@alpenmarkt.example.net', 'Alpenmarkt', 'Category Lead', 'valid', 'csv', daysAgo(4)),
  prospect(8, 'Clara', 'Hofmann', 'c.hofmann@stadtladen.example.com', 'Stadtladen', 'Store Operations', 'no_mx', 'csv', daysAgo(4)),
  prospect(9, 'Ruben', 'Claes', 'ruben.claes@vlaanderen-transport.example.org', 'Vlaanderen Transport', 'COO', 'valid', 'csv', daysAgo(6)),
  prospect(10, 'Emma', 'Visser', 'emma.visser@greenroute.example.net', 'Greenroute', 'Sustainability Lead', 'valid', 'manual', daysAgo(8)),
]

const SETTINGS = {
  timezone: 'Europe/Amsterdam',
  sendDays: [1, 2, 3, 4, 5],
  windowStart: '09:00',
  windowEnd: '17:00',
  dailyLimit: 150,
  minGapMinutes: 8,
  stopOnAutoReply: true,
}

const campaign = (n, name, prospectsCount, age) => ({
  id: `rca_${n}`,
  name,
  status: 'draft',
  ...SETTINGS,
  stats: { prospects: prospectsCount, sent: 0, replied: 0, interested: 0, bounced: 0, unsubscribed: 0 },
  pausedReason: null,
  launchedAt: null,
  completedAt: null,
  ownerId: 'usr_alex',
  createdAt: age,
  updatedAt: age,
})

const campaigns = [
  campaign(1, 'Q1 outreach: logistics companies', 6, hoursAgo(2)),
  campaign(2, 'Retail buyers, DACH', 3, daysAgo(3)),
  campaign(3, 'Trade fair follow-up', 2, daysAgo(5)),
]

const steps = [
  {
    id: 'rst_1',
    order: 1,
    delayDays: 0,
    delayHours: 0,
    subject: 'Fewer empty kilometres at {{companyName|your company}}?',
    body:
      'Hi {{firstName|there}},\n\nI noticed {{companyName|your team}} runs its own fleet between the ports and inland hubs. ' +
      'We help logistics companies plan return loads, so fewer trucks drive back empty.\n\n' +
      'Would a short call next week be useful?\n\nBest,\n{{senderFirstName}}',
    replyInThread: false,
  },
  {
    id: 'rst_2',
    order: 2,
    delayDays: 3,
    delayHours: 0,
    subject: 'Return loads for {{companyName|your fleet}}',
    body:
      'Hi {{firstName|there}},\n\nA quick follow-up on my note about return loads. ' +
      'One of our customers cut empty runs by a fifth in their first quarter.\n\nWorth a look?\n\n{{senderFirstName}}',
    replyInThread: true,
  },
]

const campaignDetail = { ...campaigns[0], steps, mailboxIds: [] }

const mockRoutes = fixtures([
  ['GET /api/reach/analytics/overview', () => ({ data: analytics })],
  ['GET /api/reach/access', () => ({ data: access })],
  ['GET /api/reach/prospects', () => list(prospects)],
  ['GET /api/reach/lists', () => ({ data: prospectLists })],
  ['GET /api/reach/campaigns', () => list(campaigns)],
  [/^GET \/api\/reach\/campaigns\/rca_1$/, () => ({ data: campaignDetail })],
  [/^GET \/api\/reach\/campaigns\/rca_1\/enrollments$/, () => list([])],
  [
    /^POST \/api\/reach\/campaigns\/rca_1\/preview$/,
    () => ({
      data: {
        subject: 'Fewer empty kilometres at Harbourline Logistics?',
        body: steps[0].body
          .replaceAll('{{firstName|there}}', 'Lotte')
          .replaceAll('{{companyName|your team}}', 'Harbourline Logistics')
          .replaceAll('{{senderFirstName}}', 'Alex'),
        missingVariables: [],
      },
    }),
  ],
])

// The Analytics overview (weldreach/analytics.md), in the shape of
// `GET /api/reach/analytics/overview`.
const sentByDay = [42, 44, 0, 0, 46, 48, 47, 50, 49, 0, 0, 52, 51, 53, 50, 54, 0, 0, 55, 52, 56, 54, 57, 0, 0, 58, 55, 57, 59, 60]
const sentBefore = [30, 32, 0, 0, 34, 33, 36, 35, 37, 0, 0, 38, 36, 39, 40, 38, 0, 0, 41, 40, 42, 41, 43, 0, 0, 44, 42, 43, 45, 44]
const repliesByDay = [2, 3, 0, 1, 4, 3, 2, 5, 3, 1, 0, 4, 3, 5, 2, 4, 0, 1, 5, 3, 4, 6, 3, 0, 1, 5, 4, 3, 6, 5]
const repliesBefore = [1, 2, 0, 0, 2, 3, 1, 2, 3, 0, 1, 2, 2, 3, 2, 1, 0, 0, 3, 2, 3, 2, 2, 0, 0, 3, 2, 3, 2, 3]
const analytics = overview('weldreach', {
  metrics: [
    metric('weldreach', 'reach.sent', 'reach.sent', 'count', { polarity: 'higher_is_better' }),
    metric('weldreach', 'reach.replies', 'reach.replies', 'count', { polarity: 'higher_is_better' }),
    metric('weldreach', 'reach.interested', 'reach.interested', 'count', { polarity: 'higher_is_better' }),
    metric('weldreach', 'reach.reply_rate', 'reach.replyRate', 'ratio', { polarity: 'higher_is_better' }),
    metric('weldreach', 'reach.bounce_rate', 'reach.bounceRate', 'ratio', { polarity: 'lower_is_better' }),
    metric('weldreach', 'reach.unsubscribed', 'reach.unsubscribed', 'count', { polarity: 'lower_is_better' }),
  ],
  kpis: [
    { metric: 'reach.sent', value: count(sum(sentByDay)), previous: count(sum(sentBefore)), change: change('up', 36.8, true) },
    { metric: 'reach.replies', value: count(sum(repliesByDay)), previous: count(sum(repliesBefore)), change: change('up', 76, true) },
    { metric: 'reach.interested', value: count(31), previous: count(19), change: change('up', 63.2, true) },
    { metric: 'reach.reply_rate', value: ratio(sum(repliesByDay), sum(sentByDay)), previous: ratio(sum(repliesBefore), sum(sentBefore)), change: change('up', 28.6, true) },
    { metric: 'reach.bounce_rate', value: ratio(14, sum(sentByDay)), previous: ratio(16, sum(sentBefore)), change: change('down', -36, true) },
    { metric: 'reach.unsubscribed', value: count(6), previous: count(8), change: change('down', -25, true) },
  ],
  series: [
    { metric: 'reach.sent', bucket: 'day', points: dayPoints(sentByDay), previous: dayPoints(sentBefore, 59) },
    { metric: 'reach.replies', bucket: 'day', points: dayPoints(repliesByDay), previous: dayPoints(repliesBefore, 59) },
  ],
  breakdowns: [
    { metric: 'reach.replies', dimension: 'campaign', rows: [row('rca_1', 'Logistics, Benelux', count(41)), row('rca_2', 'Retail buyers, DACH', count(29)), row('rca_3', 'Event follow-ups', count(18))], other: null },
    { metric: 'reach.reply_rate', dimension: 'campaign', rows: [row('rca_3', 'Event follow-ups', ratio(18, 160)), row('rca_1', 'Logistics, Benelux', ratio(41, 540)), row('rca_2', 'Retail buyers, DACH', ratio(29, 449))], other: null },
    { metric: 'reach.replies', dimension: 'label', rows: [row('not_now', 'not_now', count(27)), row('interested', 'interested', count(22)), row('not_interested', 'not_interested', count(19)), row('meeting_request', 'meeting_request', count(9))], other: null },
    { metric: 'reach.bounce_rate', dimension: 'mailbox', rows: [row('mb_1', 'alex@acme-outreach.example', ratio(9, 610)), row('mb_2', 'noor@acme-outreach.example', ratio(5, 539))], other: null },
  ],
})

export default [
  moduleShot('weldreach-prospects.png', '/weldreach/prospects', 'text=Harbourline Logistics', { mockRoutes }),
  moduleShot('weldreach-campaign-sequence.png', '/weldreach/campaigns/rca_1', 'text=Prospect added', {
    mockRoutes,
    // The canvas opens zoomed in on the middle of the sequence; fit it to show every step.
    steps: async (page) => {
      await page.getByText('Hi Lotte,').waitFor()
      await page.getByRole('button', { name: 'Reset layout' }).click()
      await page.waitForTimeout(800)
    },
  }),
  moduleShot('weldreach-analytics.png', '/weldreach/analytics', 'text=Unsubscribed', {
    selector: '[data-video-frame]',
    mockRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
      // The charts draw themselves in.
      await page.waitForTimeout(1500)
    },
  }),
]

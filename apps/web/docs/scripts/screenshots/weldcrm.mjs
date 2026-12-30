// WeldCRM: the People table (weldcrm/index.md), the Add person dialog
// (weldcrm/manage-contacts.md), the Inbox (weldcrm/inbox.md), a pipeline board (weldcrm/sales-pipeline.md)
// and the Analytics overview (weldcrm/analytics.md).
// The fixtures come from the support videos (`../videos/weldcrm-*.mjs`);
// `extend` adds more people and deals, in euros and with EU phone numbers.
import contactsVideo from '../videos/weldcrm-manage-contacts.mjs'
import pipelineVideo from '../videos/weldcrm-sales-pipeline.mjs'
import { daysAgo, daysFromNow, list, moduleShot } from './shot.mjs'

/** Answers `handlers` first and hands every other call on to `base` (a video's `mockRoutes`). */
const extend = (base, handlers) => async (page, env) => {
  await base(page, env)
  const platformOrigin = new URL(env.platformBase).origin
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== platformOrigin,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const signature = `${request.method()} ${url.pathname}`
      const match = handlers.find(([m]) => (typeof m === 'string' ? m === signature : m.test(signature)))
      if (!match) return route.fallback()
      const body = await match[1]({ url })
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
  )
}

function person(n, first, last, email, title, phone, status, days) {
  const displayName = `${first} ${last}`
  return {
    id: `per_${n}`,
    version: 1,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(Math.max(0, days - 3)),
    deletedAt: null,
    archivedAt: null,
    firstName: first,
    lastName: last,
    fullName: displayName,
    displayName,
    title,
    department: null,
    role: null,
    email,
    directPhone: phone,
    mobilePhone: null,
    avatarUrl: null,
    ownerId: null,
    status,
    lifecycleStage: null,
    rating: null,
    source: null,
    isSupplier: false,
    isLead: false,
    isFavorite: false,
    inCrm: true,
    tags: [],
    customFields: {},
    notes: null,
    partyCode: `P-${1000 + n}`,
  }
}

const people = [
  person(1, 'Priya', 'Shah', 'priya.shah@northfield.example', 'Procurement Manager', '+31 20 794 1180', 'active', 40),
  person(2, 'Daniel', 'Okafor', 'daniel.okafor@example.org', 'Marketing Lead', '+32 2 588 1270', 'active', 33),
  person(3, 'Mia', 'Chen', 'mia.chen@example.net', 'Event Coordinator', '+49 30 2084 1630', 'prospect', 21),
  person(4, 'Lucas', 'Berg', 'lucas.berg@example.com', 'Office Manager', '+46 8 506 179 00', 'active', 14),
  person(5, 'Sofia', 'Marino', 'sofia.marino@example.com', 'Finance Director', '+39 02 8295 1840', 'active', 9),
  person(6, 'Jonas', 'Vermeulen', 'jonas.vermeulen@example.net', 'Head of Operations', '+32 3 808 2215', 'prospect', 8),
  person(7, 'Elena', 'Petrova', 'elena.petrova@example.org', 'Purchasing Lead', '+359 2 491 7720', 'active', 7),
  person(8, 'Camille', 'Laurent', 'camille.laurent@example.org', 'CEO', '+33 1 84 88 25 10', 'prospect', 5),
  person(9, 'Pieter', 'Bakker', 'pieter.bakker@example.com', 'IT Manager', '+31 30 760 4410', 'active', 3),
  person(10, 'Hannah', 'Whitfield', 'hannah.whitfield@example.com', 'Operations Director', '+353 1 437 2290', 'inactive', 2),
]

const PIPELINE = 'pip_sales'
const NOW = '2026-01-15T12:00:00.000Z'

const pipeline = {
  id: PIPELINE,
  name: 'Sales',
  description: 'Main sales pipeline',
  color: 'bg-blue-500',
  icon: 'TrendingUp',
  template: 'sales',
  isDefault: true,
  isArchived: false,
  createdAt: NOW,
  updatedAt: NOW,
}

// A new pipeline's stages, with the probabilities weldcrm/sales-pipeline.md lists.
const stages = [
  ['lead', 'Lead', 10, '#94a3b8'],
  ['qualified', 'Qualified', 25, '#3b82f6'],
  ['proposal', 'Proposal', 50, '#8b5cf6'],
  ['negotiation', 'Negotiation', 75, '#f59e0b'],
  ['won', 'Won', 100, '#10b981'],
  ['lost', 'Lost', 0, '#ef4444'],
].map(([key, name, probability, color], position) => ({
  id: `stg_${key}`,
  name,
  color,
  probability,
  pipeline: PIPELINE,
  position,
  isDefault: position === 0,
  isWon: key === 'won',
  isLost: key === 'lost',
  createdAt: NOW,
  updatedAt: NOW,
}))

const lists = [
  ['lst_key', 'Key accounts', 'company', 'bg-amber-500', 'Star', 12],
  ['lst_events', 'Event contacts', 'person', 'bg-emerald-500', 'Users', 28],
  ['lst_newsletter', 'Newsletter', 'person', 'bg-violet-500', 'Mail', 140],
].map(([id, name, kind, color, icon, memberCount]) => ({
  id, name, description: null, color, icon, kind, type: 'static', memberCount, createdAt: NOW, updatedAt: NOW,
}))

const members = [
  ['alex', 'Alex Morgan', 'OWNER'],
  ['priya', 'Priya Shah', 'ADMIN'],
  ['tom', 'Tom Jansen', 'MEMBER'],
].map(([key, name, role]) => ({
  id: `mem_${key}`, userId: `user_${key}`, name, email: `${key}@acme.example`, picture: null, role, status: 'active',
}))

// The sidebar's lists and pipeline, and the workspace's members for the owner pickers.
const shared = [
  ['GET /api/lists', () => list(lists)],
  ['GET /api/pipelines', () => list([pipeline])],
  [`GET /api/pipelines/${PIPELINE}`, () => ({ data: pipeline })],
  ['GET /api/pipeline-stages', () => list(stages)],
  ['GET /api/team-members', () => list(members)],
  ['GET /api/people', () => list(people)],
]

const peopleRoutes = extend(contactsVideo.mockRoutes, shared)

function deal(n, name, company, amount, stage, probability, closeInDays) {
  return {
    id: `opp_${n}`,
    name,
    customerId: `cmp_${n}`,
    customerName: company,
    amount: String(amount),
    value: amount,
    currency: 'EUR',
    stage: `stg_${stage}`,
    stageId: `stg_${stage}`,
    status: 'open',
    probability,
    closeDate: daysFromNow(closeInDays),
    ownerId: 'usr_preview',
    pipeline: PIPELINE,
    tags: [],
    createdAt: daysAgo(30),
    updatedAt: daysAgo(2),
  }
}

const deals = [
  deal(1, 'Website redesign', 'Northfield Studio', 12000, 'lead', 10, 45),
  deal(2, 'Annual support plan', 'Bergman & Co', 8400, 'lead', 10, 38),
  deal(3, 'Webshop migration', 'Vermeulen Retail', 15600, 'lead', 10, 60),
  deal(4, 'CRM rollout', 'Harbor Logistics', 24500, 'qualified', 25, 30),
  deal(5, 'Staff training programme', 'Petrova Trading', 7300, 'qualified', 25, 27),
  deal(6, 'Office fit-out contract', 'Chen Interiors', 18750, 'proposal', 50, 21),
  deal(7, 'Training workshop', 'Marino Foods', 6200, 'proposal', 50, 18),
  deal(8, 'Equipment lease', 'Okafor Media', 31000, 'negotiation', 75, 9),
  deal(9, 'Brand refresh', 'Rivera Design', 9800, 'won', 100, -3),
  deal(10, 'Support retainer', 'Laurent & Fils', 4800, 'won', 100, -8),
]

const pipelineRoutes = extend(pipelineVideo.mockRoutes, [...shared, ['GET /api/opportunities', () => list(deals)]])

// The Analytics overview (weldcrm/analytics.md): the last 30 days, compared
// with the 30 before, in the shape `GET /api/crm-analytics/overview` answers.
const isoDay = (d) => daysAgo(d).slice(0, 10)
const eur = (euros) => ({ kind: 'money', totals: euros ? [{ currency: 'EUR', minor: Math.round(euros * 100) }] : [] })
const count = (value) => ({ kind: 'count', value })
const share = (numerator, denominator) => ({ kind: 'ratio', numerator, denominator, value: numerator / denominator })
const change = (direction, percent, good) => ({ direction, percent, good })

/** A catalogue entry, as the overview lists it. */
function metric(id, labelKey, kind, extra = {}) {
  return {
    id, app: 'weldcrm', labelKey, description: '', kind, polarity: 'higher_is_better', buckets: [], dimensions: [],
    filters: [], compare: true, source: 'live', headline: false, ...extra,
  }
}

// Won deals and new leads per day, oldest first: steady, with a few big days.
const wonByDay = [0, 0, 4800, 0, 0, 0, 0, 9800, 0, 0, 0, 0, 0, 0, 6200, 0, 0, 0, 0, 0, 7300, 0, 0, 0, 12000, 0, 0, 0, 8500, 0]
const wonBefore = [0, 0, 0, 5600, 0, 0, 0, 0, 0, 7900, 0, 0, 0, 0, 0, 0, 11800, 0, 0, 0, 0, 0, 6400, 0, 0, 0, 0, 9500, 0, 0]
const leadsByDay = [2, 3, 1, 0, 0, 4, 2, 3, 2, 1, 0, 0, 3, 2, 4, 3, 2, 0, 0, 3, 2, 3, 4, 2, 0, 0, 3, 4, 3, 5]
const leadsBefore = [1, 2, 2, 0, 0, 3, 2, 1, 2, 2, 0, 0, 2, 3, 1, 2, 2, 0, 0, 2, 3, 2, 1, 2, 0, 0, 2, 3, 2, 3]
const dealsWonByDay = wonByDay.map((v) => (v ? 1 : 0)).map((v, i) => ([7, 14, 24].includes(i) ? v + 1 : v))
const dealsLostByDay = wonByDay.map((_, i) => ([4, 11, 17, 24, 27].includes(i) ? 1 : 0))
const day = (i) => isoDay(29 - i)
const dayBefore = (i) => isoDay(59 - i)
const points = (values, at, value) => values.map((v, i) => ({ start: at(i), value: value(v) }))
const row = (key, label, value) => ({ key, label, value, previous: null })

const analyticsOverview = {
  app: 'weldcrm',
  asOf: new Date().toISOString(),
  range: {
    key: 'last_30_days',
    from: isoDay(29),
    to: isoDay(0),
    timeZone: 'Europe/Amsterdam',
    bucket: 'day',
    previous: { from: isoDay(59), to: isoDay(30) },
    limited: false,
  },
  metrics: [
    metric('crm.won_value', 'crm.wonValue', 'money', { buckets: ['day', 'week', 'month'], dimensions: ['owner', 'pipeline'], headline: true }),
    metric('crm.deals_won', 'crm.dealsWon', 'count', { buckets: ['day', 'week', 'month'], headline: true }),
    metric('crm.deals_lost', 'crm.dealsLost', 'count', { polarity: 'lower_is_better', buckets: ['day', 'week', 'month'] }),
    metric('crm.stage_conversion', 'crm.stageConversion', 'ratio', { dimensions: ['stage'] }),
    metric('crm.win_rate', 'crm.winRate', 'ratio', { headline: true }),
    metric('crm.average_deal_size', 'crm.averageDealSize', 'money'),
    metric('crm.open_pipeline_value', 'crm.openPipelineValue', 'money', { dimensions: ['stage', 'owner', 'pipeline'], compare: false }),
    metric('crm.sales_cycle', 'crm.salesCycle', 'duration', { polarity: 'lower_is_better' }),
    metric('crm.new_leads', 'crm.newLeads', 'count', { buckets: ['day', 'week', 'month'], dimensions: ['source', 'owner'], headline: true }),
    metric('crm.lead_conversion_rate', 'crm.leadConversionRate', 'ratio'),
    metric('crm.activities_completed', 'crm.activitiesCompleted', 'count', { dimensions: ['owner', 'type'] }),
  ],
  kpis: [
    { metric: 'crm.won_value', value: eur(48600), previous: eur(41200), change: change('up', 18, true) },
    { metric: 'crm.deals_won', value: count(9), previous: count(7), change: change('up', 28.6, true) },
    {
      metric: 'crm.win_rate',
      value: { kind: 'ratio', numerator: 9, denominator: 14, value: 0.6429 },
      previous: { kind: 'ratio', numerator: 7, denominator: 13, value: 0.5385 },
      change: change('up', 19.4, true),
    },
    { metric: 'crm.average_deal_size', value: eur(5400), previous: eur(5885.71), change: change('down', -8.3, false) },
    { metric: 'crm.open_pipeline_value', value: eur(125550), previous: null, change: null },
    {
      metric: 'crm.sales_cycle',
      value: { kind: 'duration', medianSeconds: 23 * 86_400 + 4 * 3_600, averageSeconds: 26 * 86_400, count: 9 },
      previous: { kind: 'duration', medianSeconds: 27 * 86_400, averageSeconds: 29 * 86_400, count: 7 },
      change: change('down', -14.2, true),
    },
    { metric: 'crm.new_leads', value: count(64), previous: count(52), change: change('up', 23.1, true) },
    {
      metric: 'crm.lead_conversion_rate',
      value: { kind: 'ratio', numerator: 11, denominator: 64, value: 0.1719 },
      previous: { kind: 'ratio', numerator: 10, denominator: 52, value: 0.1923 },
      change: change('down', -10.6, false),
    },
  ],
  series: [
    { metric: 'crm.won_value', bucket: 'day', points: points(wonByDay, day, eur), previous: points(wonBefore, dayBefore, eur) },
    { metric: 'crm.deals_won', bucket: 'day', points: points(dealsWonByDay, day, count), previous: null },
    { metric: 'crm.deals_lost', bucket: 'day', points: points(dealsLostByDay, day, count), previous: null },
    { metric: 'crm.new_leads', bucket: 'day', points: points(leadsByDay, day, count), previous: points(leadsBefore, dayBefore, count) },
  ],
  breakdowns: [
    {
      metric: 'crm.open_pipeline_value',
      dimension: 'stage',
      rows: [
        row('stg_qualified', 'Qualified', eur(31800)),
        row('stg_negotiation', 'Negotiation', eur(31000)),
        row('stg_lead', 'Lead', eur(36000)),
        row('stg_proposal', 'Proposal', eur(24950)),
      ].sort((a, b) => b.value.totals[0].minor - a.value.totals[0].minor),
      other: null,
    },
    {
      metric: 'crm.stage_conversion',
      dimension: 'stage',
      rows: [
        row('stg_lead', 'Lead', share(21, 34)),
        row('stg_qualified', 'Qualified', share(16, 24)),
        row('stg_proposal', 'Proposal', share(11, 19)),
        row('stg_negotiation', 'Negotiation', share(9, 12)),
      ],
      other: null,
    },
    {
      metric: 'crm.open_pipeline_value',
      dimension: 'owner',
      rows: [
        row('user_alex', 'Alex Morgan', eur(58300)),
        row('user_priya', 'Priya Shah', eur(42500)),
        row('user_tom', 'Tom Jansen', eur(22000)),
        row('none', 'Not set', eur(2750)),
      ],
      other: null,
    },
    {
      metric: 'crm.won_value',
      dimension: 'owner',
      rows: [
        row('user_priya', 'Priya Shah', eur(22300)),
        row('user_alex', 'Alex Morgan', eur(17800)),
        row('user_tom', 'Tom Jansen', eur(8500)),
      ],
      other: null,
    },
    {
      metric: 'crm.activities_completed',
      dimension: 'owner',
      rows: [
        row('user_tom', 'Tom Jansen', count(46)),
        row('user_alex', 'Alex Morgan', count(38)),
        row('user_priya', 'Priya Shah', count(31)),
      ],
      other: null,
    },
  ],
}

const analyticsRoutes = extend(pipelineVideo.mockRoutes, [
  ...shared,
  ['GET /api/crm-analytics/overview', () => ({ data: analyticsOverview })],
])

// The Inbox (weldcrm/inbox.md), in the shape `GET /api/crm-signals` answers.
function signal(n, kind, suggestedAction, days, about, company, source, facts = {}) {
  const contact = (record) => record && {
    id: record.id,
    name: record.displayName,
    firstName: record.firstName,
    avatarUrl: null,
    email: record.email,
    phone: record.directPhone,
    doNotCall: false,
  }
  return {
    id: `csig_${n}`,
    kind,
    status: 'open',
    facts,
    suggestedAction,
    action: null,
    handledBy: null,
    handledAt: null,
    snoozedUntil: null,
    raisedAt: daysAgo(days),
    company: { id: `cmp_${n}`, name: company, avatarUrl: null, email: null, phone: null, doNotCall: false },
    person: contact(about),
    source,
    canAct: true,
  }
}

const signals = [
  signal(1, 'reply_interested', 'open', 0, people[7], 'Laurent & Fils', {
    type: 'reach_message', id: 'msg_1', details: { threadKey: 'thread-1' },
  }, { label: 'meeting_request' }),
  {
    ...signal(7, 'rule', 'task', 1, people[1], 'Brightwater Hotels', {
      type: 'opportunity', id: 'opp_1', details: { title: 'New booking website', balanceDue: '18500', currency: 'EUR', stage: 'Proposal' },
    }, { ruleId: 'crul_2', trigger: 'deal_stuck', days: 14 }),
    rule: { id: 'crul_2', name: 'Big deals that stand still', subject: null, body: null },
  },
  signal(2, 'invoice_overdue', 'email', 1, people[4], 'Marino Foods', {
    type: 'invoice',
    id: 'inv_1',
    details: { number: '2026-0187', balanceDue: '2480.50', currency: 'EUR', dueDate: daysAgo(8) },
  }),
  signal(3, 'support_unhappy', 'task', 1, people[5], 'Vermeulen Retail', {
    type: 'desk_conversation', id: 'conv_1', details: { number: 1204 },
  }, { rating: 2 }),
  signal(4, 'sign_stalled', 'call', 2, people[0], 'Northfield Studio', {
    type: 'sign_envelope', id: 'env_1', details: { title: 'Annual support plan' },
  }, { outcome: 'expired' }),
  signal(6, 'usage_down', 'task', 2, null, 'Solberg Media', {
    type: 'panel_project', id: 'pnp_1', details: { title: 'Atelier' },
  }, { change: 46 }),
  signal(5, 'support_late', 'open', 3, people[6], 'Petrova Trading', {
    type: 'desk_conversation', id: 'conv_2', details: { number: 1198 },
  }),
]

// The workspace's own rules, in the shape `GET /api/crm-signals/rules` answers.
const rule = (id, name, trigger, days, action, changes = {}) => ({
  id: `crul_${id}`,
  name,
  enabled: true,
  trigger,
  days,
  record: 'company',
  fieldId: null,
  companyStatus: null,
  pipelineId: null,
  minAmount: null,
  action,
  subject: null,
  body: null,
  ...changes,
})

const inboxRules = [
  rule(1, 'Customers we have not spoken to', 'no_contact', 30, 'email'),
  rule(2, 'Big deals that stand still', 'deal_stuck', 14, 'task', { record: 'opportunity', minAmount: 10000 }),
  rule(3, 'Contracts that end soon', 'date_near', 60, 'call', { fieldId: 'cf_1' }),
]

const inboxKinds = ['invoice_overdue', 'sign_stalled', 'reply_interested', 'support_unhappy', 'support_late', 'usage_up', 'usage_down']

const inboxRoutes = extend(contactsVideo.mockRoutes, [
  ...shared,
  ['GET /api/crm-signals/rules', () => ({ data: inboxRules })],
  ['POST /api/crm-signals/rules/preview', () => ({ data: { matches: 6, shown: 50 } })],
  ['GET /api/crm-settings', () => ({
    data: { signals: { kinds: Object.fromEntries(inboxKinds.map((kind) => [kind, true])), usagePeople: false } },
  })],
  ['GET /api/crm-signals', () => list(signals)],
  ['GET /api/crm-signals/count', () => ({ data: { open: signals.length } })],
])

export default [
  // With the first signal open beside the list.
  moduleShot('weldcrm-inbox.png', '/weldcrm/inbox?signal=csig_1', '[data-testid="crm-signal-page"]', {
    selector: '[data-video-frame]',
    mockRoutes: inboxRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('weldcrm-inbox-rules.png', '/settings/apps/weldcrm?tab=inbox', 'text=Contracts that end soon', {
    selector: '[data-video-frame]',
    mockRoutes: inboxRoutes,
    steps: async (page) => {
      await page.getByRole('heading', { name: 'Your own rules' }).evaluate((heading) => heading.scrollIntoView({ block: 'center' }))
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('weldcrm-inbox-rule.png', '/settings/apps/weldcrm?tab=inbox', 'text=Contracts that end soon', {
    selector: '[role="dialog"]',
    viewport: { width: 1480, height: 1240 },
    mockRoutes: inboxRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'A quote has no answer' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Worth at least').fill('1000')
      await dialog.getByText('Finds 6 right now.').waitFor()
    },
  }),
  moduleShot('weldcrm-people.png', '/weldcrm/people', 'text=Hannah Whitfield', {
    selector: '[data-video-frame]',
    mockRoutes: peopleRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('weldcrm-add-person.png', '/weldcrm/people', 'text=Hannah Whitfield', {
    selector: '[data-video-frame]',
    mockRoutes: peopleRoutes,
    steps: async (page) => {
      await page.getByTestId('entity-grid-create-btn').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('First Name').fill('Taylor')
      await dialog.getByLabel('Last Name').fill('Brooks')
      await dialog.getByLabel('Email').fill('taylor.brooks@example.com')
      await dialog.getByLabel('Job Title').fill('Head of Operations')
      await dialog.getByLabel('Direct Phone').fill('+31 20 794 1420')
    },
  }),
  moduleShot('weldcrm-analytics.png', '/weldcrm/analytics', 'text=Open pipeline', {
    selector: '[data-video-frame]',
    mockRoutes: analyticsRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('weldcrm-pipeline.png', `/weldcrm/pipeline/${PIPELINE}`, 'text=Website redesign', {
    selector: '[data-video-frame]',
    mockRoutes: pipelineRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
]

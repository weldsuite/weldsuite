// WeldDesk's App Store images: Velvoort's customer care inbox. Riders write
// about display errors, warranty claims and deliveries; dealers about stock.
// Data from `./company.mjs`.
import { CUSTOMERS, RIDERS, TEAM, member } from './company.mjs'
import { appShot, list, minutesAgo, velvoort } from './shot.mjs'

const rider = (first) => {
  const found = RIDERS.find((r) => r.first === first)
  if (!found) throw new Error(`No rider ${first}`)
  return found
}
const dealerContact = (id) => {
  const c = CUSTOMERS.find((x) => x.id === id)
  return { name: `${c.contact.first} ${c.contact.last}`, email: c.contact.email }
}

const TYPES = [
  { id: 'dtt_technical', name: 'Technical problem', description: null, icon: null, color: '#f97316' },
  { id: 'dtt_warranty', name: 'Warranty claim', description: null, icon: null, color: '#8b5cf6' },
  { id: 'dtt_delivery', name: 'Delivery', description: null, icon: null, color: '#0ea5e9' },
  { id: 'dtt_order', name: 'Order question', description: null, icon: null, color: '#10b981' },
  { id: 'dtt_dealer', name: 'Dealer support', description: null, icon: null, color: '#3b82f6' },
]

const TEAMS = [
  { id: 'dep_care', name: 'Customer care' },
  { id: 'dep_service', name: 'Service & repairs' },
  { id: 'dep_dealers', name: 'Dealer support' },
]

function conversation(n, who, title, preview, minutes, extra = {}) {
  return {
    id: `dsk_conv_${n}`,
    createdAt: minutesAgo(minutes + 40),
    updatedAt: minutesAgo(minutes),
    conversationNumber: 2210 + n,
    title,
    state: 'open',
    channel: 'email',
    visitorId: null,
    name: who.name,
    email: who.email,
    contactId: null,
    assigneeId: null,
    waitingSince: null,
    lastMessageAt: minutesAgo(minutes),
    lastMessagePreview: preview,
    tags: [],
    departmentId: 'dep_care',
    ...extra,
  }
}

const waiting = (minutes) => ({ waitingSince: minutesAgo(minutes) })
const sla = (status, dueInMinutes, metric = 'first_response') => ({
  slaPolicyId: 'sla_riders',
  slaStatus: status,
  slaDueAt: minutesAgo(-dueInMinutes),
  slaMetric: metric,
})

const E21 = 'Display shows E21 on my Trek T10'

const conversations = [
  conversation(1, rider('Thomas'), E21, 'The magnet had slipped! The error is gone. Do I need to tighten it?', 6, {
    ...waiting(6), assigneeId: 'usr_mehmet', ticketTypeId: 'dtt_technical', priority: 'high', tags: ['e21', 'trek-t10'],
    departmentId: 'dep_service', ...sla('active', 48, 'next_response'),
  }),
  conversation(2, rider('Freya'), 'Broken box hinge', 'Perfect, I’ll fit it myself this weekend. Can I keep riding until then?', 22, {
    channel: 'messenger', ...waiting(22), assigneeId: 'usr_giulia', ticketTypeId: 'dtt_warranty', priority: 'medium',
    tags: ['cargo-c2', 'hinge'], impact: 'low', urgency: 'medium', ...sla('warning', 9, 'next_response'),
    customFields: { frame_number: 'VC2-30917', purchase_date: '2026-05-14', bought_from: 'webshop', in_warranty: true },
  }),
  conversation(3, dealerContact('cus_amstel'), 'Six spare PowerPack 625 batteries', 'Can they ship today? We have three test-ride weekends coming up.', 38, {
    ...waiting(38), ticketTypeId: 'dtt_dealer', priority: 'high', departmentId: 'dep_dealers', ...sla('active', 85),
  }),
  conversation(4, rider('Lotte'), 'Delivery slot for order VV-10517', 'Could the bike come on Saturday instead? I work on Fridays.', 64, {
    assigneeId: 'usr_giulia', ticketTypeId: 'dtt_delivery', priority: 'medium',
  }),
  conversation(5, rider('Matteo'), 'Missed call', 'Voicemail: I need the certificate of conformity for the S45 number plate.', 95, {
    channel: 'phone', ...waiting(95), assigneeId: 'usr_amira',
  }),
  conversation(6, rider('Sophie'), 'Fold F1 latch won’t close', 'OK! Is there a guide for this? I have the tools at home.', 30, {
    ...waiting(30),
    channel: 'messenger', assigneeId: 'usr_mehmet', ticketTypeId: 'dtt_technical', priority: 'medium', departmentId: 'dep_service',
  }),
  conversation(7, rider('Aoife'), 'Refund for returned pannier set', 'I sent the panniers back two weeks ago and tracking says delivered.', 60 * 4, {
    ...waiting(60 * 4), assigneeId: 'usr_giulia', ticketTypeId: 'dtt_order', priority: 'urgent', ...sla('breached', -25),
  }),
  conversation(8, rider('Eva'), 'New address before delivery', 'We are moving next week. Can order VV-10522 go to our new address?', 60 * 6, {
    assigneeId: 'usr_giulia', ticketTypeId: 'dtt_order', priority: 'low',
  }),
  conversation(9, rider('Jan'), 'Nearest dealer for Service Plus', 'Which dealer near Brno can do the first service on my T10?', 60 * 7, {
    channel: 'messenger', assigneeId: 'usr_amira',
  }),
  conversation(10, dealerContact('cus_radtour'), '2027 dealer price list', 'Could you send the 2027 price list in German before our order?', 60 * 26, {
    assigneeId: 'usr_joris', ticketTypeId: 'dtt_dealer', departmentId: 'dep_dealers',
  }),
  conversation(11, dealerContact('cus_stadsbezorging'), 'Brake service for fleet bike 14', 'Bike 14 brakes late in the rain. Can your technician come by?', 60 * 29, {
    assigneeId: 'usr_mehmet', ticketTypeId: 'dtt_technical', priority: 'medium', departmentId: 'dep_service',
  }),
]

function message(conversationId, n, body, authorType, minutes, extra = {}) {
  return {
    id: `dsk_msg_${conversationId}_${n}`,
    createdAt: minutesAgo(minutes),
    conversationId,
    kind: 'message',
    body,
    authorType,
    authorId: null,
    attachments: null,
    metadata: null,
    ...extra,
  }
}

const threads = {
  dsk_conv_1: [
    ['Hi, since this morning my Trek T10 display shows error E21 and the motor gives no assist at all. I ride 30 km to work every day, so I would love a quick fix. I bought the bike in May, frame number VT10-48213.', 'visitor', 74],
    [null, 'system', 61, { kind: 'event', authorId: 'usr_amira', metadata: { eventType: 'assigned', assigneeId: 'usr_mehmet' } }],
    ['Hi Thomas, E21 means the display can’t find the speed sensor. Most of the time the magnet on the rear wheel spoke has moved. Could you check that it sits within 5 mm of the sensor on the chain stay? If it looks fine, send me a photo and we’ll book you in at Rad & Tour in Köln.', 'agent', 52, { authorId: 'usr_mehmet' }],
    ['Third E21 on a T10 from the May batch this month. Lukas, can engineering check the sensor cable routing?', 'agent', 50, { kind: 'note', authorId: 'usr_mehmet' }],
    ['The magnet had slipped! I pushed it back and the error is gone. Do I need to tighten it somehow?', 'visitor', 6],
  ],
}

threads.dsk_conv_2 = [
  ['Hi! The left hinge on the box of my Cargo C2 cracked this morning. The bike is seven months old, frame number VC2-30917.', 'visitor', 58],
  [null, 'system', 50, { kind: 'event', authorId: 'usr_amira', metadata: { eventType: 'assigned', assigneeId: 'usr_giulia' } }],
  ['Hi Freya, sorry to hear that! Box hinges are covered by the two-year warranty, so we’re sending you a new hinge set free of charge. It takes ten minutes to fit with a 5 mm hex key.', 'agent', 33, { authorId: 'usr_giulia' }],
  ['Warranty approved. Pieter, can a C2 hinge set go out with today’s DPD pickup?', 'agent', 32, { kind: 'note', authorId: 'usr_giulia' }],
  ['Perfect, I’ll fit it myself this weekend. Can I keep riding until then?', 'visitor', 22],
]

threads.dsk_conv_6 = [
  ['Bonjour! Since I raised the stem on my Fold F1, the frame latch won’t click shut.', 'visitor', 41],
  ['Hi Sophie, after a stem change the latch’s tension nut often needs a quarter turn. Please don’t ride it until it closes fully.', 'agent', 36, { authorId: 'usr_mehmet' }],
  ['OK! Is there a guide for this? I have the tools at home.', 'visitor', 30],
]

const messagesFor = (id) => (threads[id] ?? []).map(([body, authorType, minutes, extra], i) => message(id, i + 1, body, authorType, minutes, extra))

const WARRANTY_FIELDS = [
  ['frame_number', 'Frame number', 'text', null],
  ['purchase_date', 'Purchase date', 'date', null],
  ['bought_from', 'Bought from', 'single_select', [{ label: 'Webshop', value: 'webshop' }, { label: 'Dealer', value: 'dealer' }]],
  ['in_warranty', 'Within warranty', 'boolean', null],
].map(([slug, name, fieldType, options], sortOrder) => ({
  id: `dtf_${slug}`, ticketTypeId: 'dtt_warranty', slug, name, description: null, fieldType, options, required: sortOrder === 0, sortOrder,
}))

const attributes = {
  ticketTypes: TYPES,
  teams: TEAMS,
  fields: WARRANTY_FIELDS,
  tags: [
    { tag: 'e21', count: 7 },
    { tag: 'trek-t10', count: 12 },
    { tag: 'cargo-c2', count: 9 },
    { tag: 'battery', count: 5 },
  ],
}

const ARTICLES = [
  ['Adjusting the Fold F1 frame latch', 'adjust-fold-f1-frame-latch', 'Turn the tension nut under the lever a quarter turn at a time.', 'public', 'en'],
  ['Setting the stem height on the Fold F1', 'fold-f1-stem-height', 'Raise the stem up to 8 cm, then tighten the clamp to 6 Nm.', 'public', 'en'],
  ['Torque settings for Velvoort folding bikes', 'torque-settings-folding', 'Every frame and stem bolt, with the torque our workshop uses.', 'logged_in', 'en'],
].map(([title, slug, excerpt, visibility, locale], i) => ({
  id: `art_${i + 1}`, title, slug, excerpt, visibility, locale, url: `https://help.velvoort.eu/${locale}/articles/${slug}`,
}))

const FREYA_EARLIER = [
  { ...conversations[1] },
  conversation(40, rider('Freya'), 'Rain cover for the Cargo C2', 'Thanks, the cover fits perfectly.', 60 * 24 * 38, { channel: 'email', state: 'closed', waitingSince: null }),
  conversation(41, rider('Freya'), 'When will my Cargo C2 arrive?', 'Delivered, thank you! The kids love it.', 60 * 24 * 214, { channel: 'messenger', state: 'closed', waitingSince: null }),
]

const handlers = [
  // Velvoort reads times on a 24-hour clock.
  ['GET /api/user-preferences', () => ({ data: { timeFormat: '24h', timezone: 'Europe/Amsterdam' } })],
  ['GET /api/desk/conversations/attributes', () => ({ data: attributes })],
  [
    /^GET \/api\/desk\/conversations\/[^/]+\/article-suggestions$/,
    () => ({ data: { helpCenterUrl: 'https://help.velvoort.eu', query: '', articles: ARTICLES } }),
  ],
  // No CRM person for riders yet: the panel shows the conversation and its ticket.
  ['POST /api/people/resolve-by-emails', () => ({ data: [] })],
  ['POST /api/people', () => ({ status: 403, body: { error: { code: 'forbidden', message: 'Preview' } } })],
  [
    'GET /api/desk/conversations',
    ({ url }) => {
      let rows = conversations.filter((c) => c.state === (url.searchParams.get('state') ?? 'open'))
      if (url.searchParams.get('unassigned') === 'true') rows = rows.filter((c) => !c.assigneeId)
      const assignee = url.searchParams.get('assigneeId')
      if (assignee) rows = rows.filter((c) => c.assigneeId === assignee)
      const channel = url.searchParams.get('channel')
      if (channel) rows = rows.filter((c) => c.channel === channel)
      // The customer panel asks for the visitor's own conversations.
      const email = url.searchParams.get('email')
      if (email) return list(email === rider('Freya').email ? FREYA_EARLIER : [])
      return list([...rows].sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt)))
    },
  ],
  [
    /^GET \/api\/desk\/conversations\/dsk_conv_\d+$/,
    ({ url }) => {
      const id = url.pathname.split('/').pop()
      const conv = conversations.find((c) => c.id === id)
      return { data: { ...conv, messages: messagesFor(id) } }
    },
  ],
]

// Reports → Overview for the last 30 days: busier on Mondays, quiet at weekends.
const DAY_SECONDS = 86_400
const series = Array.from({ length: 30 }, (_, i) => {
  const day = new Date(Date.now() - (29 - i) * DAY_SECONDS * 1000)
  const weekday = day.getDay()
  const weekend = weekday === 0 || weekday === 6
  const wave = [3, -2, 4, 0, -3, 2, -1][i % 7]
  // Mondays are the busiest working day.
  const workday = weekday === 1 ? 24 + (i % 4) : 15 + wave + (i % 3)
  const created = weekend ? 5 + (i % 3) : workday
  const resolved = weekend ? 4 + (i % 2) : Math.max(8, created + [1, -2, 2, 0, -1][i % 5])
  return {
    label: day.toISOString().slice(0, 10),
    created,
    resolved,
    firstResponseAvg: weekend ? null : (20 + ((i * 7) % 15)) * 60,
    resolutionAvg: weekend ? null : Math.round((4.6 + ((i * 5) % 9) / 4) * 3600),
  }
})
const sum = (key) => series.reduce((total, point) => total + point[key], 0)

const person = (id, name, created, resolved, firstResponseMin, resolutionHours, ratings, csat) => ({
  id, name, created, resolved, firstResponseAvg: firstResponseMin * 60, resolutionAvg: Math.round(resolutionHours * 3600), ratings, csat,
})

const overview = {
  range: { key: 'last_30_days', start: series[0].label, end: series.at(-1).label, bucket: 'day' },
  kpis: {
    created: { value: sum('created'), previous: sum('created') - 27 },
    resolved: { value: sum('resolved'), previous: sum('resolved') - 41 },
    firstResponseAvg: { value: 29 * 60, previous: 38 * 60 },
    firstResponseMedian: { value: 21 * 60, previous: 27 * 60 },
    resolutionAvg: { value: 7.2 * 3600, previous: 8.9 * 3600 },
    resolutionMedian: { value: 5 * 3600 + 40 * 60, previous: 6 * 3600 + 55 * 60 },
    slaCompliance: { value: 94.6, previous: 91.2 },
    csat: { value: 92.3, previous: 89.8 },
  },
  backlog: { open: 37, unassigned: 6, waiting: 14 },
  counts: { firstResponses: 402, resolutions: 389, slaMet: 368, slaBreached: 21, ratings: 168, ratingAverage: 4.6 },
  series,
  byChannel: [
    { key: 'email', count: 184 },
    { key: 'messenger', count: 139 },
    { key: 'phone', count: 66 },
    { key: 'portal', count: 23 },
  ],
  byPriority: [
    { key: 'urgent', count: 17 },
    { key: 'high', count: 76 },
    { key: 'medium', count: 201 },
    { key: 'low', count: 118 },
  ],
  agents: [
    person('usr_giulia', 'Giulia Romano', 148, 151, 17, 4.9, 63, 95.2),
    person('usr_mehmet', 'Mehmet Yılmaz', 97, 92, 26, 9.4, 38, 92.1),
    person('usr_amira', 'Amira Haddad', 88, 90, 19, 5.6, 41, 90.2),
    person('usr_joris', 'Joris van Dam', 46, 41, 34, 11.2, 14, 92.9),
    person('usr_erik', 'Erik Lindqvist', 33, 30, 41, 12.6, 12, 83.3),
  ],
  teams: [
    person('dep_care', 'Customer care', 236, 241, 18, 5.1, 104, 93.3),
    person('dep_service', 'Service & repairs', 97, 92, 26, 9.4, 38, 92.1),
    person('dep_dealers', 'Dealer support', 79, 71, 37, 11.8, 26, 88.5),
  ],
}

handlers.push(
  [/^GET \/api\/helpdesk-analytics\/overview$/, () => ({ data: overview })],
  [/^GET \/api\/helpdesk-analytics\/schedules$/, () => list([])],
)

const restMouse = async (page) => page.mouse.move(1260, 790)
const timeline = (page) => page.getByTestId('desk-inbox-timeline')

export default [
  appShot('welddesk', 1, 'A rider’s question about a display error, with the reply and an internal note for the team', '/welddesk/inbox/dsk_conv_1', `text=${E21}`, {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await timeline(page).getByText('Do I need to tighten it somehow').waitFor({ state: 'visible' })
      await restMouse(page)
    },
  }),
  appShot('welddesk', 2, 'A warranty claim from a chat, with the ticket’s type, priority, team and frame number beside it', '/welddesk/inbox/dsk_conv_2', 'text=Broken box hinge', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await timeline(page).getByText('Can I keep riding until then?').waitFor({ state: 'visible' })
      // Fold the app's side menu away so the ticket panel fits next to the thread.
      await page.locator('[data-sidebar="trigger"]').first().click()
      await page.getByTestId('desk-inbox-ticket-fields').waitFor({ state: 'visible' })
      await restMouse(page)
    },
  }),
  appShot('welddesk', 3, 'Help center articles suggested for a rider’s question, ready to send as a link', '/welddesk/inbox/dsk_conv_6', 'text=Fold F1 latch won’t close', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await timeline(page).getByText('Is there a guide for this?').waitFor({ state: 'visible' })
      await page.getByTestId('desk-inbox-composer-knowledge').click()
      await page.getByTestId('desk-knowledge-results').waitFor({ state: 'visible' })
      await page.mouse.move(1270, 120)
    },
  }),
  appShot('welddesk', 4, 'Support numbers for the last 30 days: response times, SLA, satisfaction and volume per day', '/welddesk/reports', 'text=Giulia Romano', {
    // A little wider than the others, so the numbers and both charts fit whole.
    viewport: { width: 1440, height: 900 },
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.locator('[data-sidebar="trigger"]').first().click()
      // Below the cards, so no chart shows a tooltip.
      await page.mouse.move(1435, 895)
    },
  }),
]

export { TEAM, member }

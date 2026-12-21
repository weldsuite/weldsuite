// WeldDesk: the inbox with a conversation open (welddesk/index.md), an
// internal note being written (welddesk/handle-tickets.md) and the route of a
// WeldCall number with its recorded greetings (welddesk/phone-channel.md). The
// inbox fixtures come from the support video
// (`../videos/welddesk-handle-tickets.mjs`); `extend` adds a fuller inbox,
// ticket fields and a longer conversation.
import ticketsVideo from '../videos/welddesk-handle-tickets.mjs'
import { daysAgo, fixtures, minutesAgo, moduleShot } from './shot.mjs'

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

const members = [
  ['alex', 'Alex Morgan', 'OWNER'],
  ['noor', 'Noor Haddad', 'ADMIN'],
  ['tom', 'Tom Jansen', 'MEMBER'],
  ['sanne', 'Sanne de Vries', 'MEMBER'],
].map(([key, name, role]) => ({
  id: `mem_${key}`,
  userId: `user_${key}`,
  name,
  email: `${key}@acme.example`,
  picture: null,
  role,
  status: 'active',
}))

const TYPES = [
  { id: 'dtt_order', name: 'Order problem', description: null, icon: null, color: '#f97316' },
  { id: 'dtt_billing', name: 'Billing', description: null, icon: null, color: '#3b82f6' },
  { id: 'dtt_question', name: 'Question', description: null, icon: null, color: '#10b981' },
]

function conversation(n, name, email, title, preview, minutes, extra = {}) {
  return {
    id: `dsk_conv_${n}`,
    createdAt: minutesAgo(minutes + 5),
    updatedAt: minutesAgo(minutes),
    conversationNumber: 1040 + n,
    title,
    state: 'open',
    channel: 'email',
    visitorId: null,
    name,
    email,
    contactId: null,
    assigneeId: null,
    waitingSince: null,
    lastMessageAt: minutesAgo(minutes),
    lastMessagePreview: preview,
    tags: [],
    ...extra,
  }
}

const waiting = (minutes) => ({ waitingSince: minutesAgo(minutes) })
const sla = (status, dueInMinutes, metric = 'first_response') => ({ slaPolicyId: 'sla_standard', slaStatus: status, slaDueAt: minutesAgo(-dueInMinutes), slaMetric: metric })

const conversations = [
  conversation(1, 'Sarah Whitfield', 'sarah.whitfield@example.com', 'Damaged mug #4821', 'Thanks! Do I need to send the broken one back?', 4, {
    ...waiting(4), ticketTypeId: 'dtt_order', priority: 'high', tags: ['damaged'], ...sla('active', 52, 'next_response'),
  }),
  conversation(2, 'Marco Bellini', 'marco.bellini@example.org', 'Question about invoice 2026-0317', 'Could you resend the invoice with our VAT number on it?', 34, {
    ...waiting(34), ticketTypeId: 'dtt_billing', priority: 'medium', ...sla('warning', 12),
  }),
  conversation(3, 'Lena Fischer', 'lena.fischer@example.net', 'Shipping to Austria', 'Hi! Do you ship to Austria as well?', 41, { channel: 'messenger', ...waiting(41) }),
  conversation(4, 'Yuki Tanaka', 'yuki.tanaka@example.net', 'Can I change my delivery address?', 'I moved last week and forgot to update my address.', 71, {
    assigneeId: 'user_noor', ticketTypeId: 'dtt_order', priority: 'medium',
  }),
  conversation(5, 'Pieter Bakker', 'pieter.bakker@example.com', 'Missed call', 'Voicemail: please call me back about my order.', 95, { channel: 'phone', assigneeId: 'user_tom', ...waiting(95) }),
  conversation(6, 'Elena Petrova', 'elena.petrova@example.com', 'Discount code not working', 'The code SPRING10 says it has expired, but the email said it runs until Friday.', 140, {
    assigneeId: 'user_tom', ticketTypeId: 'dtt_question', priority: 'low',
  }),
  conversation(7, 'Camille Laurent', 'camille.laurent@example.org', 'Refund for returned order', 'I sent the parcel back on Monday, tracking says it was delivered.', 60 * 5, {
    assigneeId: 'user_sanne', ticketTypeId: 'dtt_billing', priority: 'urgent', ...sla('breached', -20),
  }),
  conversation(8, 'Omar Farouk', 'omar.farouk@example.org', 'Bulk order pricing', 'We are planning to order 200 units in June. Is there a volume discount?', 60 * 26, {
    assigneeId: 'user_noor', ticketTypeId: 'dtt_question',
  }),
  conversation(9, 'Jonas Vermeulen', 'jonas@example.net', 'Gift wrapping options', 'Can you gift wrap an order and leave out the receipt?', 60 * 30, { channel: 'messenger', assigneeId: 'user_alex' }),
]

function message(n, body, authorType, minutes, extra = {}) {
  return {
    id: `dsk_msg_${n}`,
    createdAt: minutesAgo(minutes),
    conversationId: 'dsk_conv_1',
    kind: 'message',
    body,
    authorType,
    authorId: null,
    attachments: null,
    metadata: null,
    ...extra,
  }
}

const thread = [
  message(1, 'Hello, the mug from my last order (#4821) arrived cracked. I took a photo of the box, it looks like it was dropped. Can you help?', 'visitor', 26),
  message(2, null, 'system', 22, { kind: 'event', authorId: 'user_noor', metadata: { eventType: 'assigned', assigneeId: 'user_alex' } }),
  message(3, 'Hi Sarah, I am sorry the mug arrived damaged. I have just sent a replacement; you will get a tracking link by email today.', 'agent', 18, { authorId: 'user_alex' }),
  message(4, 'Replacement shipped from stock, no refund needed.', 'agent', 17, { kind: 'note', authorId: 'user_alex' }),
  message(5, 'Thanks! Do I need to send the broken one back?', 'visitor', 4),
]

const attributes = {
  ticketTypes: TYPES,
  teams: [{ id: 'dep_support', name: 'Customer support' }, { id: 'dep_billing', name: 'Billing' }],
  fields: [],
  tags: [{ tag: 'damaged', count: 4 }, { tag: 'shipping', count: 9 }, { tag: 'vat', count: 2 }],
}

// The inbox, with Sarah's conversation assigned to Alex and answered.
const first = { ...conversations[0], assigneeId: 'user_alex' }
const rows = [first, ...conversations.slice(1)]
const inbox = extend(ticketsVideo.mockRoutes, [
  ['GET /api/team-members', () => ({ data: members })],
  ['GET /api/desk/conversations/attributes', () => ({ data: attributes })],
  [
    'GET /api/desk/conversations',
    ({ url }) => {
      let list = rows.filter((c) => c.state === (url.searchParams.get('state') ?? 'open'))
      if (url.searchParams.get('unassigned') === 'true') list = list.filter((c) => !c.assigneeId)
      const assignee = url.searchParams.get('assigneeId')
      if (assignee) list = list.filter((c) => c.assigneeId === assignee)
      const channel = url.searchParams.get('channel')
      if (channel) list = list.filter((c) => c.channel === channel)
      return { data: list, pagination: { totalCount: list.length, hasMore: false, cursor: null } }
    },
  ],
  ['GET /api/desk/conversations/dsk_conv_1', () => ({ data: { ...first, messages: thread } })],
])

const OPEN = 'Damaged mug #4821'

// Settings → Apps → WeldDesk → Phone: two WeldCall (DIDWW) numbers, whose
// routes play recordings. The clips' keys only need to be there: the recorder
// shows Play and Remove for a stored clip without loading it.
const phoneNumbers = [
  { id: 'vpn_brussels', provider: 'didww', phoneNumber: '+3225550142', displayName: 'Support line', status: 'active', sipTrunkId: null },
  { id: 'vpn_amsterdam', provider: 'didww', phoneNumber: '+31201234567', displayName: 'Amsterdam office', status: 'active', sipTrunkId: null },
]
const phoneRoute = (id, number, action, options) => ({
  id,
  createdAt: daysAgo(40),
  updatedAt: daysAgo(2),
  voipPhoneNumberId: number,
  action,
  voiceAgentId: null,
  forwardToE164: null,
  schedule: null,
  options,
})
const phoneRoutes = [
  phoneRoute('dpr_support', 'vpn_brussels', 'agents', {
    departmentId: 'dep_support',
    greetingAudioKey: 'desk-phone/vpn_brussels/greeting.wav',
    ringSeconds: 20,
    maxWaitSeconds: 180,
    whenUnanswered: 'voicemail',
    voicemailAudioKey: 'desk-phone/vpn_brussels/voicemail.wav',
  }),
  phoneRoute('dpr_office', 'vpn_amsterdam', 'menu', {
    menu: {
      promptAudioKey: 'desk-phone/vpn_amsterdam/menu.wav',
      choices: [
        { digit: '1', label: 'Customer support', action: 'agents', departmentId: 'dep_support' },
        { digit: '2', label: 'Billing', action: 'agents', departmentId: 'dep_billing' },
        { digit: '3', label: 'Leave a message', action: 'voicemail' },
      ],
      fallbackDigit: '1',
    },
    ringSeconds: 20,
    maxWaitSeconds: 120,
    whenUnanswered: 'voicemail',
  }),
]
const teams = attributes.teams.map((team, index) => ({ ...team, createdAt: daysAgo(90), description: null, agentIds: [], isActive: true, sortOrder: index }))
const phoneSettings = fixtures([
  ['GET /api/dashboard/installed-apps', () => ({ data: ['weldcrm', 'welddesk', 'weldmail', 'weldcall'] })],
  ['GET /api/call-intelligence/phone-numbers', () => ({ data: phoneNumbers })],
  ['GET /api/desk/phone/routes', () => ({ data: phoneRoutes })],
  ['GET /api/desk/phone/agents', () => ({ data: [] })],
  ['GET /api/desk/phone/sip-trunks', () => ({ data: [] })],
  ['GET /api/helpdesk-departments', () => ({ data: teams, pagination: { totalCount: teams.length, hasMore: false, cursor: null } })],
])

export default [
  moduleShot('welddesk-inbox.png', '/welddesk/inbox', `text=${OPEN}`, {
    selector: '[data-video-frame]',
    mockRoutes: inbox,
    steps: async (page) => {
      await page.getByText(OPEN).first().click()
      await page.getByTestId('desk-inbox-timeline').getByText('send the broken one back').waitFor({ state: 'visible' })
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('welddesk-internal-note.png', '/welddesk/inbox', `text=${OPEN}`, {
    selector: '[data-video-frame]',
    mockRoutes: inbox,
    steps: async (page) => {
      await page.getByText(OPEN).first().click()
      await page.getByTestId('desk-inbox-timeline').getByText('send the broken one back').waitFor({ state: 'visible' })
      await page.getByTestId('desk-inbox-composer-note').click()
      await page.getByTestId('desk-inbox-composer-textarea').fill('Sarah can keep the broken mug. Noor, can you ask the carrier about the damaged box?')
      await page.mouse.move(160, 800)
    },
  }),
  moduleShot('welddesk-phone-route.png', '/settings/apps/welddesk/phone', '[data-testid="phone-number-list"]', {
    selector: '[data-video-frame]',
    mockRoutes: phoneSettings,
    steps: async (page) => {
      await page.getByRole('button', { name: 'Edit the route of Support line' }).click()
      await page.getByTestId('phone-clip-greeting').waitFor({ state: 'visible' })
      await page.getByTestId('phone-clip-voicemail').waitFor({ state: 'visible' })
      await page.mouse.move(160, 800)
    },
  }),
]

// WeldMail: a conversation in the inbox (weldmail/index.md), a new message
// in the compose window (weldmail/send-email.md), a template that asks
// for its values (weldmail/templates.md), a conversation's AI summary
// (weldmail/ai.md) and the Analytics overview (weldmail/analytics.md). The fixtures come from the
// support videos (`../videos/weldmail-*.mjs`); `extend` adds a fuller inbox.
import replyVideo from '../videos/weldmail-reply-to-email.mjs'
import sendVideo from '../videos/weldmail-send-email.mjs'
import { daysAgo, minutesAgo, moduleShot } from './shot.mjs'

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

const ACCOUNT_ID = 'acc_preview'

function thread(id, sender, email, subject, preview, minutes, { unread = false, attachments = false, messages = 1 } = {}) {
  return {
    threadId: `thr_${id}`,
    accountId: ACCOUNT_ID,
    subject,
    participants: [email],
    latestMessageId: `msg_${id}`,
    latestSender: sender,
    latestSenderEmail: email,
    latestSenderAvatarUrl: null,
    latestDate: minutesAgo(minutes),
    preview,
    messageCount: messages,
    unreadCount: unread ? 1 : 0,
    hasAttachments: attachments,
    isStarred: false,
    labels: ['INBOX'],
    scheduledFor: null,
    sendStatus: null,
    messages: [],
  }
}

// The rest of a working morning's inbox, under the videos' first message.
const moreInbox = [
  thread('2', 'Daniel Okafor', 'daniel@example.org', 'Re: Website copy review', 'I left a few comments on the homepage draft, mostly small wording tweaks.', 48, { unread: true, messages: 3 }),
  thread('3', 'Mia Chen', 'mia.chen@example.net', 'Photos from the workshop', 'Here are the photos from Thursday. Feel free to use them on the blog.', 95, { attachments: true }),
  thread('4', 'Lucas Berg', 'lucas@example.com', 'Quote for the new office chairs', 'As discussed, attached is the quote for 12 chairs including delivery.', 180, { attachments: true }),
  thread('5', 'Sofia Marino', 'sofia.marino@example.com', 'Invoice 2026-0412 paid', 'Payment of € 2,480.00 has been sent today. Thanks for the quick turnaround!', 240),
  thread('6', 'Jonas Vermeulen', 'jonas@example.net', 'Lunch next week?', 'Are you free on Wednesday? There is a new place near the station.', 60 * 5),
  thread('7', 'Elena Petrova', 'elena.petrova@example.org', 'Updated delivery schedule', 'The March deliveries move to Tuesdays from next month on.', 60 * 26, { messages: 2 }),
  thread('8', 'Tom Jansen', 'tom@acme.example', 'Team offsite: venue options', 'I shortlisted three venues in Utrecht. Which one do you prefer?', 60 * 29),
  thread('9', 'Hannah Whitfield', 'hannah@example.com', 'Contract renewal', 'Our contract runs until the end of the month. Shall we renew for another year?', 60 * 50),
]

const stats = (inboxUnread) => ({
  data: {
    total: 128, unread: inboxUnread, inboxUnread, starredUnread: 0, sentUnread: 0, drafts: 1,
    spam: 0, trashUnread: 0, snoozed: 0, scheduled: 0, importantUnread: 0, archiveUnread: 0,
  },
})

const labelThreads = (first) => ({ url }) => {
  const rest = moreInbox.filter((other) => other.subject !== first.subject)
  const threads = url.searchParams.get('labelSlug') === 'inbox' ? [first, ...rest] : []
  return { data: { threads, totalCount: threads.length } }
}

const readingPane = extend(replyVideo.mockRoutes, [
  [
    'GET /api/mail-labels/threads',
    labelThreads(thread('1', 'Priya Shah', 'priya@northfield.example', 'Can we meet on Thursday?', 'Thanks for sending over the proposal. Could we meet on Thursday afternoon…', 12)),
  ],
  ['GET /api/mail-messages/stats', () => stats(1)],
])

const compose = extend(sendVideo.mockRoutes, [
  [
    'GET /api/mail-labels/threads',
    labelThreads(thread('1', 'Priya Shah', 'priya@northfield.example', 'Invoice #1042 received', 'Thanks, we received your invoice and scheduled payment for Friday.', 12, { unread: true })),
  ],
  ['GET /api/mail-messages/stats', () => stats(2)],
  // Autosave keeps the message as a draft while it is written.
  ['POST /api/mail-drafts', () => ({ data: { id: 'drf_preview', accountId: ACCOUNT_ID } })],
  [/^PATCH \/api\/mail-drafts\/[^/]+$/, () => ({ data: { id: 'drf_preview', accountId: ACCOUNT_ID } })],
])

// A template with two variables of its own, picked in the compose window (weldmail/templates.md).
const quoteTemplate = {
  id: 'tpl_quote',
  name: 'Quote follow-up',
  subject: 'Your quote {{quote_number}}',
  htmlContent: '<p>Hi {{first_name}},</p><p>Did you have time to look at quote {{quote_number}}? It is valid until {{due_date}}.</p>',
  textContent: null,
  variables: [{ name: 'quote_number', type: 'text' }, { name: 'due_date', type: 'text' }],
  requiredVariables: null,
  usageCount: 12,
  isActive: true,
}
const templates = [
  quoteTemplate,
  { ...quoteTemplate, id: 'tpl_welcome', name: 'Welcome', subject: 'Welcome to Northwind, {{first_name}}', usageCount: 31 },
  { ...quoteTemplate, id: 'tpl_visit', name: 'Directions to our office', subject: 'How to find us', usageCount: 8 },
]
const composeTemplate = extend(compose, [
  [
    'GET /api/mail-templates',
    () => ({ data: templates, pagination: { totalCount: templates.length, hasMore: false, cursor: null } }),
  ],
  [
    'POST /api/mail-templates/tpl_quote/render',
    () => ({
      data: {
        subject: 'Your quote Q-2041',
        htmlContent: '<p>Hi {{first_name}},</p><p>Did you have time to look at quote Q-2041? It is valid until 30 April.</p>',
        textContent: null,
      },
    }),
  ],
])

// The Analytics overview (weldmail/analytics.md): the last 30 days, compared
// with the 30 before, in the shape `GET /api/mail-analytics/overview` answers.
const isoDay = (d) => daysAgo(d).slice(0, 10)
const count = (value) => ({ kind: 'count', value })
const duration = (medianMinutes, averageMinutes, n) => ({
  kind: 'duration', medianSeconds: medianMinutes * 60, averageSeconds: averageMinutes * 60, count: n,
})
const change = (direction, percent, good) => ({ direction, percent, good })

/** A catalogue entry, as the overview lists it. */
function metric(id, labelKey, kind, extra = {}) {
  return {
    id, app: 'weldmail', labelKey, description: '', kind, polarity: 'neutral', buckets: ['hour', 'day', 'week', 'month'],
    dimensions: ['mailbox', 'hour_of_day'], filters: ['mailboxId'], compare: true, source: 'live', headline: true, ...extra,
  }
}

// Mail per day, oldest first: busy weekdays, quiet weekends.
const receivedByDay = [42, 38, 12, 9, 47, 51, 44, 40, 36, 10, 8, 49, 53, 46, 41, 39, 11, 7, 55, 48, 45, 43, 37, 9, 12, 50, 47, 44, 42, 35]
const receivedBefore = [39, 35, 10, 8, 44, 46, 41, 38, 33, 9, 7, 45, 48, 42, 39, 36, 10, 6, 49, 44, 41, 40, 34, 8, 10, 46, 43, 41, 38, 32]
const sentByDay = [21, 19, 2, 1, 25, 27, 22, 20, 17, 3, 1, 26, 28, 24, 21, 18, 2, 1, 29, 25, 23, 22, 19, 2, 3, 26, 24, 23, 21, 17]
const sentBefore = [19, 17, 2, 1, 22, 24, 20, 18, 16, 2, 1, 23, 25, 21, 19, 17, 2, 1, 25, 22, 21, 20, 17, 2, 2, 23, 22, 20, 19, 16]
const day = (i) => isoDay(29 - i)
const dayBefore = (i) => isoDay(59 - i)
const points = (values, at) => values.map((v, i) => ({ start: at(i), value: count(v) }))
const row = (key, label, value) => ({ key, label, value, previous: null })
const sum = (values) => values.reduce((a, b) => a + b, 0)

// Each breakdown adds up to its number: 1,050 received, 512 sent, 17 unanswered.
const MAILBOXES = [
  ['acc_preview', 'Alex Morgan'],
  ['acc_sales', 'Sales'],
  ['acc_support', 'Support'],
]
const perMailbox = (values) => MAILBOXES.map(([key, label], i) => row(key, label, count(values[i])))

const analyticsOverview = {
  app: 'weldmail',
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
    metric('mail.received', 'mail.received', 'count'),
    metric('mail.sent', 'mail.sent', 'count'),
    metric('mail.first_reply_time', 'mail.firstReplyTime', 'duration', {
      polarity: 'lower_is_better', buckets: ['day', 'week', 'month'], dimensions: ['mailbox'],
    }),
    metric('mail.unanswered_threads', 'mail.unansweredThreads', 'count', {
      polarity: 'lower_is_better', buckets: [], dimensions: ['mailbox'], compare: false, headline: false,
    }),
  ],
  kpis: [
    { metric: 'mail.received', value: count(sum(receivedByDay)), previous: count(sum(receivedBefore)), change: change('up', 8.4, null) },
    { metric: 'mail.sent', value: count(sum(sentByDay)), previous: count(sum(sentBefore)), change: change('up', 10.1, null) },
    {
      metric: 'mail.first_reply_time',
      value: duration(94, 212, 318),
      previous: duration(126, 265, 291),
      change: change('down', -25.4, true),
    },
    { metric: 'mail.unanswered_threads', value: count(17), previous: null, change: null },
  ],
  series: [
    { metric: 'mail.received', bucket: 'day', points: points(receivedByDay, day), previous: points(receivedBefore, dayBefore) },
    { metric: 'mail.sent', bucket: 'day', points: points(sentByDay, day), previous: points(sentBefore, dayBefore) },
  ],
  breakdowns: [
    { metric: 'mail.received', dimension: 'mailbox', rows: perMailbox([402, 361, 287]).sort((a, b) => b.value.value - a.value.value), other: null },
    { metric: 'mail.sent', dimension: 'mailbox', rows: perMailbox([231, 180, 101]).sort((a, b) => b.value.value - a.value.value), other: null },
    {
      metric: 'mail.first_reply_time',
      dimension: 'mailbox',
      rows: [row('acc_support', 'Support', duration(38, 71, 142)), row('acc_preview', 'Alex Morgan', duration(112, 240, 96)), row('acc_sales', 'Sales', duration(165, 318, 80))],
      other: null,
    },
    { metric: 'mail.unanswered_threads', dimension: 'mailbox', rows: perMailbox([9, 5, 3]), other: null },
    {
      metric: 'mail.received',
      dimension: 'hour_of_day',
      rows: [
        row('09', '09:00', count(158)), row('10', '10:00', count(142)), row('14', '14:00', count(126)), row('11', '11:00', count(118)),
        row('13', '13:00', count(104)), row('15', '15:00', count(93)), row('08', '08:00', count(82)), row('16', '16:00', count(70)),
        row('12', '12:00', count(58)), row('17', '17:00', count(46)),
      ],
      other: count(53),
    },
  ],
}

const analytics = extend(replyVideo.mockRoutes, [
  ['GET /api/mail-labels/threads', labelThreads(thread('1', 'Priya Shah', 'priya@northfield.example', 'Can we meet on Thursday?', 'Thanks for sending over the proposal.', 12))],
  ['GET /api/mail-messages/stats', () => stats(1)],
  ['GET /api/mail-analytics/overview', () => ({ data: analyticsOverview })],
])

const BODY = ['Hi Jamie,', '', 'Thanks for signing off on the proposal! Could we schedule the kickoff for Tuesday at 10:00?', '', 'Best,', 'Alex']

// A long conversation with its AI summary (weldmail/ai.md).
const DELIVERY = 'Updated delivery schedule'
const deliveryMail = (n, from, minutes, paragraphs) => {
  const me = { name: 'Alex Morgan', email: 'alex@acme.example' }
  const elena = { name: 'Elena Petrova', email: 'elena.petrova@example.org' }
  const sender = from === 'me' ? me : elena
  return {
    id: `msg_d${n}`, accountId: ACCOUNT_ID, messageId: `<delivery-${n}@example.org>`, threadId: 'thr_d4',
    from: sender, to: [from === 'me' ? elena : me], cc: [], bcc: [], replyTo: null,
    subject: n === 1 ? DELIVERY : `Re: ${DELIVERY}`, preview: paragraphs[1],
    textBody: paragraphs.join('\n\n'), htmlBody: paragraphs.map((p) => `<p>${p}</p>`).join(''),
    sentDate: minutesAgo(minutes), receivedDate: minutesAgo(minutes), isRead: true, isStarred: false,
    isFlagged: false, isImportant: false, isDraft: false, isReply: n > 1, hasAttachments: false,
    attachmentCount: 0, priority: null, labels: [from === 'me' ? 'SENT' : 'INBOX'], sizeBytes: 2048,
    scheduledFor: null, sendStatus: null, source: from === 'me' ? 'outbound' : 'inbound', inReplyTo: null,
    references: null, externalMessageId: null, createdAt: minutesAgo(minutes), updatedAt: minutesAgo(minutes),
    deletedAt: null, attachments: [],
  }
}
const deliveryThread = [
  deliveryMail(1, 'elena', 60 * 30, ['Hi Alex,', 'From next month we would like to move your deliveries to Tuesdays. Does that work?', 'Elena']),
  deliveryMail(2, 'me', 60 * 28, ['Hi Elena,', 'Tuesdays are fine, as long as the truck is here before 10:00.', 'Alex']),
  deliveryMail(3, 'elena', 60 * 5, ['Hi Alex,', 'Before 10:00 is possible. Can you confirm the address of the loading dock?', 'Elena']),
  deliveryMail(4, 'elena', 25, ['Hi Alex,', 'A short reminder: I need the dock address by Friday to plan the first route.', 'Elena']),
]

const summary = extend(replyVideo.mockRoutes, [
  [
    'GET /api/mail-labels/threads',
    labelThreads(thread('d4', 'Elena Petrova', 'elena.petrova@example.org', DELIVERY, 'A short reminder: I need the dock address by Friday.', 25, { messages: 4 })),
  ],
  ['GET /api/mail-messages/stats', () => stats(1)],
  [/^GET \/api\/mail-messages\/msg_d\d\/thread$/, () => ({ data: { threadId: 'thr_d4', messages: deliveryThread } })],
  [/^GET \/api\/mail-messages\/msg_d\d$/, ({ url }) => ({ data: deliveryThread.find((m) => url.pathname.endsWith(m.id)) })],
  [
    'POST /api/mail-ai/thread-summary',
    () => ({
      success: true,
      data: {
        summary: 'Elena moves the deliveries to Tuesdays from next month, and Alex agreed as long as the truck arrives before 10:00. Elena confirmed that time. Alex still has to send the address of the loading dock by Friday, so the first route can be planned.',
        messageCount: 4,
        createdAt: minutesAgo(20),
      },
    }),
  ],
])

export default [
  moduleShot('weldmail-inbox.png', `/weldmail/${ACCOUNT_ID}/inbox`, 'text=Can we meet on Thursday?', {
    selector: '[data-video-frame]',
    mockRoutes: readingPane,
    steps: async (page) => {
      await page.getByText('Can we meet on Thursday?').first().click()
      await page.getByRole('button', { name: 'Reply', exact: true }).first().waitFor({ state: 'visible' })
      // Park the mouse away from the list so no row shows its hover actions.
      await page.mouse.move(1200, 900)
    },
  }),
  moduleShot('weldmail-summary.png', `/weldmail/${ACCOUNT_ID}/inbox`, `text=${DELIVERY}`, {
    selector: '[data-video-frame]',
    mockRoutes: summary,
    steps: async (page) => {
      await page.getByText(DELIVERY).first().click()
      await page.getByRole('region', { name: 'Summary' }).getByText('Elena moves the deliveries').waitFor({ state: 'visible' })
      await page.mouse.move(1200, 900)
    },
  }),
  moduleShot('weldmail-compose.png', `/weldmail/${ACCOUNT_ID}/inbox`, 'text=Invoice #1042 received', {
    selector: '[data-video-frame]',
    mockRoutes: compose,
    steps: async (page) => {
      await page.getByRole('button', { name: 'Compose', exact: true }).click()
      await page.getByTestId('compose-body').waitFor({ state: 'visible' })
      await page.waitForTimeout(2500)
      await page.getByTestId('compose-to-input').pressSequentially('Jam', { delay: 60 })
      await page.getByText('Jamie Rivera').first().click()
      await page.getByLabel('Subject', { exact: true }).fill('Project kickoff next week')
      await page.getByTestId('compose-body').click()
      for (const [i, line] of BODY.entries()) {
        if (i > 0) await page.keyboard.press('Enter')
        if (line) await page.keyboard.type(line)
      }
      await page.mouse.move(1200, 900)
    },
  }),
  moduleShot('weldmail-template.png', `/weldmail/${ACCOUNT_ID}/inbox`, 'text=Invoice #1042 received', {
    selector: '[data-video-frame]',
    mockRoutes: composeTemplate,
    steps: async (page) => {
      await page.getByRole('button', { name: 'Compose', exact: true }).click()
      await page.getByTestId('compose-body').waitFor({ state: 'visible' })
      await page.getByRole('button', { name: 'Insert template' }).click()
      await page.getByText('Quote follow-up').click()
      await page.getByLabel('Quote number').fill('Q-2041')
      await page.getByLabel('Due date').fill('30 April')
      await page.mouse.move(1200, 900)
    },
  }),
  moduleShot('weldmail-analytics.png', '/weldmail/analytics', 'text=Unanswered threads', {
    selector: '[data-video-frame]',
    mockRoutes: analytics,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
]

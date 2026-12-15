// WeldMail: a conversation in the inbox (weldmail/index.md) and a new message
// in the compose window (weldmail/send-email.md). The fixtures come from the
// support videos (`../videos/weldmail-*.mjs`); `extend` adds a fuller inbox.
import replyVideo from '../videos/weldmail-reply-to-email.mjs'
import sendVideo from '../videos/weldmail-send-email.mjs'
import { minutesAgo, moduleShot } from './shot.mjs'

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
  const threads = url.searchParams.get('labelSlug') === 'inbox' ? [first, ...moreInbox] : []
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

const BODY = ['Hi Jamie,', '', 'Thanks for signing off on the proposal! Could we schedule the kickoff for Tuesday at 10:00?', '', 'Best,', 'Alex']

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
]

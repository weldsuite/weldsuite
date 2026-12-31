/**
 * Support video: "How to sort your email with labels" (WeldMail).
 * Embedded in src/content/weldmail/organize-mail.md.
 */
import { mockApi } from '../mock-api.mjs'
import { hoursAgo, list, minutesAgo } from '../screenshots/shot.mjs'

const ACCOUNT_ID = 'acc_preview'
const ME = { name: 'Alex Morgan', email: 'alex@acme.example' }
const LABEL = 'Invoices'

function thread(id, { sender, email, subject, preview, minutes, unread = false }) {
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
    messageCount: 1,
    unreadCount: unread ? 1 : 0,
    hasAttachments: false,
    isStarred: false,
    labels: ['INBOX'],
    scheduledFor: null,
    sendStatus: null,
    messages: [],
  }
}

const seedInbox = () => [
  thread('1', { sender: 'Mia Chen', email: 'mia.chen@example.net', subject: 'Photos from the workshop', preview: 'Here are the photos from Thursday. Feel free to use them on the blog.', minutes: 9, unread: true }),
  thread('2', { sender: 'Priya Shah', email: 'priya.shah@example.com', subject: 'Invoice 1042 for the printed flyers', preview: 'Please find our invoice for the flyers attached. The total is €1,240.00.', minutes: 34, unread: true }),
  thread('3', { sender: 'Daniel Okafor', email: 'daniel.okafor@example.org', subject: 'Re: Website copy review', preview: 'I left a few comments on the homepage draft, mostly small wording tweaks.', minutes: 72 }),
  thread('4', { sender: 'Lucas Berg', email: 'lucas.berg@example.com', subject: 'Delivery of the new office chairs', preview: 'The 12 chairs arrive on Tuesday between 9:00 and 12:00.', minutes: 180 }),
  thread('5', { sender: 'Sofia Marino', email: 'sofia.marino@example.com', subject: 'Agenda for the quarterly review', preview: 'I added two points to the agenda. Let me know if anything is missing.', minutes: 60 * 26 }),
  thread('6', { sender: 'Camille Laurent', email: 'camille.laurent@example.org', subject: 'Thank you for the tour', preview: 'It was great to see the studio last week. The team loved it.', minutes: 60 * 50 }),
]

const account = {
  id: ACCOUNT_ID,
  name: ME.name,
  email: ME.email,
  displayName: ME.name,
  provider: 'weldmail',
  authType: null,
  status: 'active',
  isDefault: true,
  isShared: false,
  assignedUserIds: null,
  syncEnabled: true,
  syncFrequency: 5,
  syncStatus: 'idle',
  lastSyncAt: minutesAgo(1),
  sentToday: 3,
  dailySendLimit: 500,
  imapHost: null,
  imapPort: null,
  imapSecure: null,
  smtpHost: null,
  smtpPort: null,
  smtpSecure: null,
  signature: null,
  aiSettings: null,
  providerConfig: null,
  createdAt: '2026-01-15T12:00:00.000Z',
  updatedAt: '2026-01-15T12:00:00.000Z',
  deletedAt: null,
}

function mockRoutes(page, env) {
  const inbox = seedInbox()
  const labels = []

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/mail-accounts', () => list([account])],
    ['GET /api/mail-labels', () => ({ data: labels })],
    [
      'POST /api/mail-labels',
      ({ json }) => {
        const label = {
          id: `lab_${labels.length + 1}`,
          accountId: ACCOUNT_ID,
          name: json.name,
          color: json.color,
          isSystem: false,
          slug: json.name.toLowerCase(),
          messageCount: 0,
          position: labels.length,
          aiEnabled: false,
          aiKeywords: null,
          aiDescription: null,
          aiConfidence: null,
          createdAt: hoursAgo(0),
          updatedAt: hoursAgo(0),
          deletedAt: null,
        }
        labels.push(label)
        return { data: label }
      },
    ],
    [
      'POST /api/mail-labels/apply-to-thread',
      ({ json }) => {
        const labelled = inbox.find((t) => t.threadId === json.threadId)
        labelled.labels = [...labelled.labels, json.labelName]
        const label = labels.find((l) => l.name === json.labelName)
        if (label) label.messageCount++
        return { data: { affected: 1, action: json.action } }
      },
    ],
    [
      'GET /api/mail-labels/threads',
      ({ url }) => {
        const slug = url.searchParams.get('labelSlug')
        const threads = inbox.filter((t) => t.labels.some((name) => name.toLowerCase() === slug))
        return { data: { threads, totalCount: threads.length, nextCursor: null } }
      },
    ],
    [
      'GET /api/mail-messages/stats',
      () => ({
        data: {
          total: 42, unread: 2, inboxUnread: 2, starredUnread: 0, sentUnread: 0, drafts: 0,
          spam: 0, trashUnread: 0, snoozed: 0, scheduled: 0, importantUnread: 0, archiveUnread: 0,
        },
      }),
    ],
    ['GET /api/user-preferences', () => ({ data: { uiPreferences: { mailLastAccountId: ACCOUNT_ID } } })],
  ])
}

async function run(d, page) {
  await d.caption('In the sidebar, under **Labels**, click **Add label**')
  await d.click(page.getByRole('button', { name: 'Add label', exact: true }))

  const dialog = page.getByRole('dialog', { name: 'Create Label' })
  await d.caption('Enter a **Name** for the label')
  await d.type(dialog.getByLabel('Name'), LABEL)

  await d.caption('Click the square to pick a color')
  await d.click(dialog.getByRole('button', { name: 'Label colour' }))
  await d.click(page.getByTitle('Green', { exact: true }))
  await page.keyboard.press('Escape')

  await d.caption('Click **Create**')
  await d.click(dialog.getByRole('button', { name: 'Create', exact: true }))
  await dialog.waitFor({ state: 'hidden' })

  await d.caption('Right-click the email you want to label')
  d.keepVisible(page.getByRole('menu').first())
  await d.moveTo(page.getByText('Invoice 1042 for the printed flyers').first())
  await page.mouse.click(d.at.x, d.at.y, { button: 'right' })
  await d.pause(500)

  await d.caption(`Choose **Label as**, then **${LABEL}**`)
  await d.click(page.getByRole('menuitem', { name: 'Label as' }))
  // The submenu slides in, and only stays open for a pointer that heads for it.
  await page.waitForTimeout(400)
  await d.glide({ x: d.at.x + 100, y: d.at.y }, { durationMs: 350 })
  await d.click(page.getByRole('menuitem', { name: LABEL }))

  await d.caption('Click the label in the sidebar')
  await d.click(page.getByRole('link', { name: new RegExp(`^${LABEL}`) }))
  await page.getByText('Photos from the workshop').first().waitFor({ state: 'hidden' })

  await d.caption('Every email with this label is now in one place')
  await d.moveTo(page.getByText('Invoice 1042 for the printed flyers').first())
}

export default {
  name: 'weldmail-organize-mail',
  app: 'weldmail',
  url: (env) => `${env.platformBase}/preview/weldmail/${ACCOUNT_ID}/inbox`,
  readySelector: 'text=Photos from the workshop',
  intro: { title: 'How to sort your email with labels', subtitle: 'Create a label and put an email under it' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

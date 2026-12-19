// WeldMail's App Store images: Sanne's inbox at Velvoort, with a dealer's
// spring stock order open, a reply being written and a new message to a
// supplier. Data from `./company.mjs`.
import { ME, customer, member } from './company.mjs'
import { appShot, list, minutesAgo, velvoort } from './shot.mjs'

const ACCOUNT_ID = 'acc_sanne'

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
  sentToday: 14,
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
  createdAt: '2025-03-04T09:00:00.000Z',
  updatedAt: '2025-03-04T09:00:00.000Z',
  deletedAt: null,
}

const radtour = customer('cus_radtour')
const KATRIN = { name: `${radtour.contact.first} ${radtour.contact.last}`, email: radtour.contact.email }
const JORIS = member('usr_joris')

/** The supplier of the PowerPack cells, made up for these images. */
const NORDCELL = { name: 'Johan Ekström', email: 'johan.ekstrom@nordcell-energy.se', company: 'NordCell Energy AB' }

function thread(id, sender, email, subject, preview, minutes, { unread = false, attachments = false, messages = 1, starred = false, labels = ['INBOX'] } = {}) {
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
    isStarred: starred,
    labels,
    scheduledFor: null,
    sendStatus: null,
    messages: [],
  }
}

const c = (id) => customer(id).contact
const m = (id) => member(id)

const inbox = [
  thread('order', KATRIN.name, KATRIN.email, 'Spring stock order: 24 × Trek T10, 10 × Cargo C2', 'Great to see you at the dealer evening in Köln last week. As promised, attached is our order for the spring season.', 14, { attachments: true }),
  thread('cells', NORDCELL.name, NORDCELL.email, 'PowerPack 625 cells: delivery moves to 14 January', 'The 1,200 cells for the Cargo C3 pilot run leave Västerås on Monday instead of Thursday.', 52, { unread: true, attachments: true }),
  thread('cph', `${c('cus_norrebro').first} ${c('cus_norrebro').last}`, c('cus_norrebro').email, 'Test-ride day in Copenhagen on 8 March?', 'We would love to host a roadshow stop. The square in front of the shop is free that Saturday.', 95, { unread: true }),
  thread('q4', m('usr_femke').name, m('usr_femke').email, 'Q4 dealer revenue and the January forecast', 'Dealer revenue closed at € 1.38M for Q4, 11% above plan. Details per country in the sheet.', 140, { attachments: true }),
  thread('shoot', m('usr_ines').name, m('usr_ines').email, 'Cargo C3 photo shoot: Thursday at the Kanaalweg', 'Weather looks dry. We start at 08:30 with the family shots, then the delivery fleet.', 60 * 3, { messages: 4, starred: true }),
  thread('fleet', `${c('cus_stadsbezorging').first} ${c('cus_stadsbezorging').last}`, c('cus_stadsbezorging').email, 'Signed: fleet renewal for 2027', 'Please find the signed contract for the 12 Cargo C2s attached. Delivery in two batches works for us.', 60 * 5, { attachments: true }),
  thread('fw', m('usr_lukas').name, m('usr_lukas').email, 'Display firmware 2.4 is ready for dealers', 'Fixes the E21 speed sensor warning on the Stad S8. Dealers can flash it with the service tool.', 60 * 7, { messages: 3 }),
  thread('warranty', `${c('cus_velolumiere').first} ${c('cus_velolumiere').last}`, c('cus_velolumiere').email, 'Warranty: Stad S8 with a creaking bottom bracket', 'A customer brought back her Stad S8 after 14 months. Photos and the frame number are attached.', 60 * 22, { attachments: true }),
  thread('tyres', `${c('cus_nordicride').first} ${c('cus_nordicride').last}`, c('cus_nordicride').email, 'Re: Studded tyres for the Trek T10', 'Thanks, the 42 mm studded tyres fit. We will order 30 sets with the next shipment.', 60 * 26, { messages: 2 }),
  thread('expo', 'Utrecht Bike Expo', 'exhibitors@utrechtbikeexpo.nl', 'Your stand B14 is confirmed for 2027', 'We have reserved stand B14 (6 × 4 m) in hall 2 for Velvoort Cycles from 12 to 14 February.', 60 * 29),
  thread('paid', `${c('cus_amstel').first} ${c('cus_amstel').last}`, c('cus_amstel').email, 'Invoice VV-2026-0981 paid', 'Payment of € 18,640.00 went out this morning. Thanks for the quick delivery of the Fold F1s!', 60 * 46),
  thread('count', m('usr_pieter').name, m('usr_pieter').email, 'Stock count on Friday afternoon', 'The warehouse closes at 13:00 on Friday for the year-end count. Orders after 12:00 ship Monday.', 60 * 50),
]

const stats = (inboxUnread) => ({
  data: {
    total: 2384, unread: inboxUnread, inboxUnread, starredUnread: 0, sentUnread: 0, drafts: 2,
    spam: 0, trashUnread: 0, snoozed: 1, scheduled: 1, importantUnread: 0, archiveUnread: 0,
  },
})

const html = (paragraphs) =>
  paragraphs.map((p) => `<p>${p.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>')}</p>`).join('')

function message(id, from, to, subject, paragraphs, minutes, { attachments = [], cc = [], isRead = true, threadId = 'thr_order' } = {}) {
  return {
    id,
    accountId: ACCOUNT_ID,
    messageId: `<${id}@${from.email.split('@')[1]}>`,
    threadId,
    from: { email: from.email, name: from.name },
    to: to.map((p) => ({ email: p.email, name: p.name })),
    cc: cc.map((p) => ({ email: p.email, name: p.name })),
    bcc: [],
    replyTo: null,
    subject,
    preview: paragraphs[1] ?? paragraphs[0],
    textBody: paragraphs.join('\n\n'),
    htmlBody: html(paragraphs),
    sentDate: minutesAgo(minutes),
    receivedDate: minutesAgo(minutes),
    isRead,
    isStarred: false,
    isFlagged: false,
    isImportant: false,
    isDraft: false,
    isReply: false,
    hasAttachments: attachments.length > 0,
    attachmentCount: attachments.length,
    priority: null,
    labels: ['INBOX'],
    sizeBytes: 48_000,
    scheduledFor: null,
    sendStatus: null,
    source: null,
    inReplyTo: null,
    references: null,
    externalMessageId: null,
    createdAt: minutesAgo(minutes),
    updatedAt: minutesAgo(minutes),
    deletedAt: null,
    attachments,
  }
}

const SANNE = { name: ME.name, email: ME.email }

const order = message(
  'msg_order',
  KATRIN,
  [SANNE],
  'Spring stock order: 24 × Trek T10, 10 × Cargo C2',
  [
    'Hi Sanne,',
    'Great to see you at the dealer evening in Köln last week. As promised, attached is our order for the spring season:',
    '• 24 × Velvoort Trek T10, frame sizes M and L\n• 10 × Velvoort Cargo C2 with rain cover, two of them with the child seat fitted\n• 20 × PowerPack 625 Wh spare batteries',
    'Could you confirm delivery to our shop in Köln before 1 March? Our first test-ride weekend is on 8 March and we would like the bikes in the window by then.',
    'The delivery addresses for the two branches are in the sheet. Joris has the prices from our 2027 dealer terms.',
    'Viele Grüße,\nKatrin Hofmann\nPurchasing Manager, Rad & Tour GmbH',
  ],
  14,
  {
    cc: [{ name: JORIS.name, email: JORIS.email }],
    attachments: [
      { id: 'att_order_pdf', messageId: 'msg_order', fileName: 'Order-2027-014.pdf', contentType: 'application/pdf', size: 186_000, isInline: false, scanStatus: 'clean' },
      { id: 'att_order_xlsx', messageId: 'msg_order', fileName: 'Delivery-addresses.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 24_000, isInline: false, scanStatus: 'clean' },
    ],
  },
)

const mette = customer('cus_norrebro').contact
const METTE = { name: `${mette.first} ${mette.last}`, email: mette.email }

const roadshow = message(
  'msg_cph',
  METTE,
  [SANNE],
  'Test-ride day in Copenhagen on 8 March?',
  [
    'Hi Sanne,',
    'Erik told us the spring roadshow still has a free Saturday. We would love to host a stop in Copenhagen: the square in front of the shop is free on 8 March, and the municipality is fine with a test-ride lane.',
    'We could bring 40 to 60 riders from our customer list, and the local cargo-bike club wants to try the new C3. Would that date work for you?',
    'Hilsen,\nMette Sørensen\nCykelværkstedet Nørrebro',
  ],
  95,
  { threadId: 'thr_cph', isRead: false },
)

const katrinPerson = {
  id: 'per_katrin',
  version: 1,
  createdAt: '2024-05-14T09:00:00.000Z',
  updatedAt: minutesAgo(60 * 24 * 3),
  deletedAt: null,
  archivedAt: null,
  firstName: radtour.contact.first,
  lastName: radtour.contact.last,
  fullName: KATRIN.name,
  displayName: KATRIN.name,
  title: radtour.contact.title,
  department: 'Purchasing',
  role: null,
  email: KATRIN.email,
  directPhone: radtour.contact.phone,
  mobilePhone: '+49 171 552 0418',
  avatarUrl: null,
  ownerId: 'usr_joris',
  status: 'active',
  lifecycleStage: 'customer',
  rating: null,
  source: null,
  isSupplier: false,
  isLead: false,
  isFavorite: false,
  inCrm: true,
  tags: [],
  customFields: {},
  notes: 'Buys for both Köln shops. Wants spring stock in the window before the first test-ride weekend.',
  companyName: radtour.name,
  customerId: radtour.id,
  partyCode: 'P-2102',
  city: radtour.city,
  country: radtour.country,
}

const messages = [order, roadshow]
const byId = (id) => messages.find((msg) => msg.id === id)

/** People the compose window suggests, in the `/api/people` shape. */
const person = (id, first, last, email, companyName) => ({ id, firstName: first, lastName: last, email, companyName, fullName: `${first} ${last}`, displayName: `${first} ${last}` })
const correspondents = [
  person('per_johan', 'Johan', 'Ekström', NORDCELL.email, NORDCELL.company),
  person('per_katrin', KATRIN.name.split(' ')[0], 'Hofmann', KATRIN.email, radtour.name),
  person('per_mette', mette.first, mette.last, mette.email, customer('cus_norrebro').name),
]

const handlers = [
  ['GET /api/mail-accounts', () => list([account])],
  ['GET /api/mail-labels', () => ({ data: [] })],
  [
    'GET /api/mail-labels/threads',
    ({ url }) => {
      const threads = url.searchParams.get('labelSlug') === 'inbox' ? inbox : []
      return { data: { threads, totalCount: threads.length } }
    },
  ],
  ['GET /api/mail-messages/stats', () => stats(2)],
  [/^GET \/api\/mail-messages\/msg_(order|cph)$/, ({ url }) => ({ data: byId(url.pathname.split('/').pop()) })],
  [/^GET \/api\/mail-messages\/msg_(order|cph)\/thread$/, ({ url }) => { const msg = byId(url.pathname.split('/')[3]); return { data: { threadId: msg.threadId, messages: [msg] } } }],
  [/^GET \/api\/mail-attachments\/message\/[^/]+$/, ({ url }) => ({ data: byId(url.pathname.split('/').pop())?.attachments ?? [] })],
  ['GET /api/people/recent-correspondents', () => ({ data: correspondents })],
  [
    'GET /api/people',
    ({ url }) => {
      const q = (url.searchParams.get('search') ?? '').toLowerCase()
      return list(correspondents.filter((p) => `${p.fullName} ${p.email}`.toLowerCase().includes(q)))
    },
  ],
  ['GET /api/mail-signatures', () => ({ data: [] })],
  ['POST /api/people/resolve-by-emails', () => ({ data: [katrinPerson] })],
  ['GET /api/people/per_katrin', () => ({ data: katrinPerson })],
  [/^PATCH \/api\/mail-messages\/[^/]+$/, () => ({ data: { id: 'msg_order' } })],
  [/^POST \/api\/mail-threads\/[^/]+\/read$/, () => ({ data: { updated: 1 } })],
  ['POST /api/mail-messages/bulk', () => ({ data: { affected: 1 } })],
  ['GET /api/mail-drafts', () => list([])],
  ['POST /api/mail-drafts', () => ({ data: { id: 'drf_velvoort', accountId: ACCOUNT_ID } })],
  [/^PATCH \/api\/mail-drafts\/[^/]+$/, () => ({ data: { id: 'drf_velvoort', accountId: ACCOUNT_ID } })],
  ['GET /api/user-preferences', () => ({ data: { uiPreferences: { mailLastAccountId: ACCOUNT_ID } } })],
]

const restMouse = async (page) => page.mouse.move(1270, 790)

const REPLY = [
  'Hi Mette,',
  '',
  'Yes, 8 March works for us! Erik will bring 14 test bikes, including two Cargo C3 prototypes, and our service van.',
  '',
  'Could you send me the shop’s customer list invitation text by Friday? Inés will add the stop to the roadshow page.',
  '',
  'Best,',
  'Sanne',
]

const NEW_MAIL = {
  subject: 'Cargo C3 pilot run: cells by 14 January',
  body: [
    'Hi Johan,',
    '',
    'Thanks for the heads-up. The new date still works for us, as long as the cells reach Utrecht by 14 January: the pilot run of the Cargo C3 starts on the 18th.',
    '',
    'Could you send us three things before the truck leaves?',
    '- the tracking number',
    '- the test reports for this batch',
    '- the updated invoice with the new delivery date',
    '',
    'Pieter will book the goods-in slot at our warehouse.',
    '',
    'Best regards,',
    'Sanne de Wit',
    'Velvoort Cycles',
  ],
}

const typeLines = async (page, lines) => {
  for (const [i, line] of lines.entries()) {
    if (i > 0) await page.keyboard.press('Enter')
    if (line) await page.keyboard.type(line)
  }
}

export default [
  appShot(
    'weldmail',
    1,
    'The inbox with a dealer’s spring stock order open, its order form and delivery sheet attached',
    `/weldmail/${ACCOUNT_ID}/inbox`,
    'text=Spring stock order: 24 × Trek T10, 10 × Cargo C2',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        await page.getByText('Spring stock order: 24 × Trek T10, 10 × Cargo C2').first().click()
        await page.getByRole('button', { name: 'Reply', exact: true }).first().waitFor({ state: 'visible' })
        await restMouse(page)
      },
    },
  ),
  appShot(
    'weldmail',
    2,
    'A reply being written to a Copenhagen dealer who offers to host a test-ride day',
    `/weldmail/${ACCOUNT_ID}/inbox`,
    'text=Test-ride day in Copenhagen on 8 March?',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        await page.getByText('Test-ride day in Copenhagen on 8 March?').first().click()
        await page.getByRole('button', { name: 'Reply', exact: true }).first().click()
        const editor = page.locator('[contenteditable="true"]').first()
        await editor.waitFor({ state: 'visible' })
        await editor.click()
        await typeLines(page, REPLY)
        await restMouse(page)
      },
    },
  ),
  appShot(
    'weldmail',
    3,
    'A new message to the battery supplier in the compose window',
    `/weldmail/${ACCOUNT_ID}/inbox`,
    'text=Spring stock order: 24 × Trek T10, 10 × Cargo C2',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        await page.getByRole('button', { name: 'Compose', exact: true }).click()
        await page.getByTestId('compose-body').waitFor({ state: 'visible' })
        await page.waitForTimeout(1500)
        await page.getByTestId('compose-to-input').pressSequentially('Joh', { delay: 60 })
        await page.getByText('Johan Ekström').last().click()
        await page.getByLabel('Subject', { exact: true }).fill(NEW_MAIL.subject)
        await page.getByTestId('compose-body').click()
        await typeLines(page, NEW_MAIL.body)
        await restMouse(page)
      },
    },
  ),
  appShot(
    'weldmail',
    4,
    'The dealer’s contact card from WeldCRM next to her message',
    `/weldmail/${ACCOUNT_ID}/inbox`,
    'text=Spring stock order: 24 × Trek T10, 10 × Cargo C2',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        // Fold the sidebar away so the message keeps its width next to the contact card.
        await page.locator('[data-sidebar="trigger"]').filter({ visible: true }).first().click()
        await page.getByText('Spring stock order: 24 × Trek T10, 10 × Cargo C2').first().click()
        await page.getByRole('button', { name: 'Reply', exact: true }).first().waitFor({ state: 'visible' })
        await page.getByRole('button', { name: 'Katrin Hofmann' }).first().click()
        await page.waitForTimeout(1500)
        // Opening the card scrolls the message list a little; put it back at the top.
        await page
          .getByText('Spring stock order: 24 × Trek T10, 10 × Cargo C2')
          .first()
          .evaluate((row) => {
            for (let el = row.parentElement; el; el = el.parentElement) {
              if (['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) {
                el.scrollTop = 0
                return
              }
            }
          })
        await page.waitForTimeout(300)
        await restMouse(page)
      },
    },
  ),
]

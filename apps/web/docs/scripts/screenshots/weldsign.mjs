// WeldSign: the signature requests (weldsign/index.md) and a draft in the
// request editor, with its PDF, recipients and fields (weldsign/send-for-signature.md).
// The PDF is drawn here, so the editor renders a real page with pdf.js.
import { change, count, dayPoints, duration, metric, overview, row, sum } from './analytics-fixture.mjs'
import { daysAgo, daysFromNow, fixtures, hoursAgo, list, moduleShot, PREVIEW_API_ORIGIN } from './shot.mjs'

// ---------------------------------------------------------------------------
// A one-page agreement as a PDF (A4, Helvetica), signature blocks mid-page.
// ---------------------------------------------------------------------------

export const PAGE = { width: 595, height: 842 }

const esc = (s) => s.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')

function wrap(text, max) {
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    if ((line + ' ' + word).trim().length > max) {
      lines.push(line)
      line = word
    } else line = (line + ' ' + word).trim()
  }
  if (line) lines.push(line)
  return lines
}

function agreementContent() {
  const ops = []
  const text = (x, top, size, str, font = 'F1') => ops.push(`BT /${font} ${size} Tf ${x} ${PAGE.height - top} Td (${esc(str)}) Tj ET`)
  const rule = (x1, top, x2) => ops.push(`0.6 w ${x1} ${PAGE.height - top} m ${x2} ${PAGE.height - top} l S`)
  let top = 72
  text(56, top, 18, 'Service Agreement', 'F2')
  top += 22
  text(56, top, 9.5, 'Agreement no. ACM-2026-042', 'F1')
  top += 30
  const para = (heading, body) => {
    text(56, top, 10.5, heading, 'F2')
    top += 15
    for (const l of wrap(body, 96)) {
      text(56, top, 9.5, l)
      top += 13
    }
    top += 9
  }
  para(
    '1. Parties',
    'This agreement is made between Acme Studio B.V., Keizersgracht 120, 1015 CW Amsterdam, the Netherlands ("the Studio"), and Claire Dubois, 14 rue des Lilas, 69003 Lyon, France ("the Client").',
  )
  para(
    '2. Services',
    'The Studio designs and builds a new website for the Client, as described in the proposal of 2 December 2026: discovery, design of up to twelve page templates, development and two rounds of revisions.',
  )
  para(
    '3. Fees and payment',
    'The fee is EUR 18,400 excluding VAT, invoiced in three instalments: 40% on signing, 40% on delivery of the designs and 20% on launch. Invoices are payable within 30 days.',
  )
  para(
    '4. Term',
    'The work starts on 5 January 2027 and is planned to be delivered by 31 March 2027. Either party may end this agreement with 30 days written notice.',
  )
  para(
    '5. Governing law',
    'This agreement is governed by Dutch law. Disputes are brought before the competent court in Amsterdam.',
  )
  top += 18
  const blockTop = top
  for (const [x, who, name] of [
    [56, 'For the Studio', 'Jonas Weber, Managing Director'],
    [318, 'For the Client', 'Claire Dubois'],
  ]) {
    text(x, blockTop, 10.5, who, 'F2')
    rule(x, blockTop + 62, x + 220)
    text(x, blockTop + 76, 9, 'Signature')
    text(x, blockTop + 94, 9.5, name)
    rule(x, blockTop + 130, x + 220)
    text(x, blockTop + 144, 9, 'Date')
  }
  return { stream: ops.join('\n'), blockTop }
}

function buildPdf(stream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

export const agreement = agreementContent()
export const agreementPdf = buildPdf(agreement.stream)

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const summary = (n, title, status, recipients, preview, docs, updated, extra = {}) => ({
  id: `senv_${n}`,
  kind: 'envelope',
  title,
  status,
  senderUserId: 'user_alex',
  senderName: 'Alex Morgan',
  documentCount: docs,
  recipients,
  recipientPreview: preview,
  sentAt: status === 'draft' ? null : updated,
  completedAt: status === 'completed' ? updated : null,
  expiresAt: status === 'draft' ? null : daysFromNow(25),
  createdAt: daysAgo(30),
  updatedAt: updated,
  ...extra,
})

export const envelopes = [
  summary(1, 'Service agreement, Claire Dubois', 'draft', { signers: 2, signed: 0, cc: 1 }, ['Claire Dubois', 'Jonas Weber'], 1, hoursAgo(1)),
  summary(2, 'Office lease renewal 2027', 'in_progress', { signers: 2, signed: 1, cc: 0 }, ['Jonas Weber', 'Maarten Visser'], 2, hoursAgo(5)),
  summary(3, 'Mutual NDA, Noah Jansen', 'sent', { signers: 1, signed: 0, cc: 0 }, ['Noah Jansen'], 1, daysAgo(1)),
  summary(4, 'Freelance contract, Lena Hoffmann', 'completed', { signers: 2, signed: 2, cc: 1 }, ['Lena Hoffmann', 'Alex Morgan'], 1, daysAgo(2)),
  summary(5, 'Photography licence, spring campaign', 'in_progress', { signers: 3, signed: 1, cc: 0 }, ['Tomás Ortega', 'Sofia Romano'], 1, daysAgo(3)),
  summary(6, 'Employment contract, Hannah Schulz', 'completed', { signers: 2, signed: 2, cc: 1 }, ['Hannah Schulz', 'Priya Desai'], 2, daysAgo(6)),
  summary(7, 'Quote Q-2026-118 acceptance', 'expired', { signers: 1, signed: 0, cc: 0 }, ['Marco Bianchi'], 1, daysAgo(9)),
  summary(8, 'Print supplier terms', 'completed', { signers: 2, signed: 2, cc: 0 }, ['Inès Moreau', 'Jonas Weber'], 1, daysAgo(12)),
  summary(9, 'Event venue booking', 'declined', { signers: 1, signed: 0, cc: 0 }, ['Pieter de Graaf'], 1, daysAgo(15)),
  summary(10, 'Partnership agreement, first draft', 'voided', { signers: 2, signed: 0, cc: 0 }, ['Elena Petrova', 'Alex Morgan'], 3, daysAgo(21)),
  summary(11, 'Data processing agreement', 'completed', { signers: 1, signed: 1, cc: 1 }, ['Noah Jansen'], 1, daysAgo(27)),
]

export const recipient = (id, role, name, email, order, extra = {}) => ({
  id,
  role,
  roleName: null,
  name,
  email,
  personId: null,
  locale: 'en',
  routingOrder: order,
  authMode: 'link',
  hasAccessCode: false,
  status: 'pending',
  sentAt: null,
  openedAt: null,
  signedAt: null,
  declinedAt: null,
  declineReason: null,
  lastRemindedAt: null,
  remindersSent: 0,
  ...extra,
})

const field = (id, recipientId, type, x, y, width, height, label = null) => ({
  id,
  documentId: 'sdoc_agreement',
  recipientId,
  type,
  page: 0,
  x,
  y,
  width,
  height,
  required: type !== 'checkbox',
  label,
})

const b = agreement.blockTop
export const draft = {
  ...envelopes[0],
  message: 'Hi Claire, here is the service agreement for the website project. Let me know if you have any questions.',
  signingOrderEnabled: true,
  reminderAfterDays: 3,
  reminderEveryDays: 3,
  reminderMaxCount: 3,
  documents: [
    {
      id: 'sdoc_agreement',
      name: 'Service agreement.pdf',
      position: 0,
      sizeBytes: agreementPdf.length,
      pageCount: 1,
      pageSizes: [PAGE],
      sha256: 'a3f1c9e27b5d48e0b6c2d9f17e4a8b3c5d6e7f8091a2b3c4d5e6f708192a3b4c',
      createdAt: hoursAgo(2),
    },
  ],
  recipientList: [
    recipient('srec_claire', 'signer', 'Claire Dubois', 'claire.dubois@example.com', 1, { authMode: 'email_code', locale: 'fr' }),
    recipient('srec_jonas', 'signer', 'Jonas Weber', 'jonas@acme.example', 2),
    recipient('srec_priya', 'cc', 'Priya Desai', 'priya@acme.example', 3),
  ],
  fields: [
    field('sfld_1', 'srec_jonas', 'signature', 60, b + 22, 200, 36),
    field('sfld_2', 'srec_jonas', 'date_signed', 60, b + 112, 140, 16),
    field('sfld_3', 'srec_claire', 'signature', 322, b + 22, 200, 36),
    field('sfld_4', 'srec_claire', 'date_signed', 322, b + 112, 140, 16),
  ],
  voidedReason: null,
  voidedAt: null,
  source: null,
  fileBackFolderId: null,
  filing: null,
  canEdit: true,
  isOwner: true,
  canVoid: true,
  canRemind: false,
  mySignerId: null,
}

export const templates = [
  {
    id: 'stpl_nda',
    title: 'Mutual NDA',
    documentCount: 1,
    roles: [
      { id: 'srole_1', roleName: 'Other party', role: 'signer' },
      { id: 'srole_2', roleName: 'Acme Studio', role: 'signer' },
    ],
    createdByName: 'Alex Morgan',
    createdAt: daysAgo(60),
    updatedAt: daysAgo(20),
  },
]

export const capabilities = { seal: false, levels: ['ses'], provider: null, prices: { aes: null, qes: null } }

const handlers = fixtures([
  [/^GET \/api\/sign\/capabilities$/, () => ({ data: capabilities })],
  [/^GET \/api\/sign\/envelopes$/, () => list(envelopes)],
  [/^GET \/api\/sign\/envelopes\/senv_1$/, () => ({ data: draft })],
  [/^GET \/api\/sign\/envelopes\/senv_1\/recipients\/suggestions$/, () => ({ data: [] })],
  [/^GET \/api\/sign\/templates$/, () => list(templates)],
])

/**
 * pdf.js 6 calls `Map.prototype.getOrInsertComputed`, which current Chrome has
 * and Playwright's Chromium does not yet: add it for the capture.
 */
export function upsertShim() {
  for (const C of [Map, WeakMap]) {
    if (!C.prototype.getOrInsert) {
      C.prototype.getOrInsert = function (key, value) {
        if (!this.has(key)) this.set(key, value)
        return this.get(key)
      }
    }
    if (!C.prototype.getOrInsertComputed) {
      C.prototype.getOrInsertComputed = function (key, compute) {
        if (!this.has(key)) this.set(key, compute(key))
        return this.get(key)
      }
    }
  }
}

/** The JSON fixtures, plus the PDF bytes (registered last, so they answer first). */
async function mockRoutes(page, env) {
  await page.addInitScript(upsertShim)
  await handlers(page, env)
  await page.route(`${PREVIEW_API_ORIGIN}/api/sign/envelopes/*/documents/*/content`, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/pdf' },
      body: agreementPdf,
    }),
  )
}


// The Analytics overview (weldsign/analytics.md), in the shape of
// `GET /api/sign-analytics/overview`.
const sentByDay = [6, 5, 0, 0, 7, 8, 6, 5, 4, 0, 0, 7, 9, 6, 5, 4, 0, 0, 8, 7, 6, 5, 4, 0, 0, 7, 6, 5, 6, 4]
const sentBefore = [5, 4, 0, 0, 6, 7, 5, 4, 3, 0, 0, 6, 8, 5, 4, 3, 0, 0, 7, 6, 5, 4, 3, 0, 0, 6, 5, 4, 5, 3]
const completedByDay = [4, 5, 0, 0, 5, 7, 5, 5, 3, 0, 0, 6, 8, 5, 4, 3, 0, 0, 6, 6, 5, 4, 3, 0, 0, 6, 5, 4, 5, 3]
const completedBefore = [4, 3, 0, 0, 5, 6, 4, 3, 3, 0, 0, 5, 7, 4, 4, 2, 0, 0, 6, 5, 4, 3, 2, 0, 0, 5, 4, 3, 4, 3]
const signMetric = (id, labelKey, kind, extra = {}) =>
  metric('weldsign', id, labelKey, kind, { dimensions: ['sender'], ...extra })
const signOverview = overview('weldsign', {
  metrics: [
    signMetric('sign.sent', 'sign.sent', 'count'),
    signMetric('sign.completed', 'sign.completed', 'count'),
    signMetric('sign.declined', 'sign.declined', 'count', { polarity: 'lower_is_better' }),
    signMetric('sign.time_to_sign', 'sign.timeToSign', 'duration', { polarity: 'lower_is_better', buckets: ['day', 'week', 'month'] }),
    signMetric('sign.outstanding', 'sign.outstanding', 'count', { buckets: [], compare: false, headline: false }),
  ],
  kpis: [
    { metric: 'sign.sent', value: count(sum(sentByDay)), previous: count(sum(sentBefore)), change: change('up', 17.2, null) },
    { metric: 'sign.completed', value: count(sum(completedByDay)), previous: count(sum(completedBefore)), change: change('up', 18.9, null) },
    { metric: 'sign.declined', value: count(4), previous: count(6), change: change('down', -33.3, true) },
    { metric: 'sign.time_to_sign', value: duration(26 * 60, 41 * 60, 112), previous: duration(33 * 60, 48 * 60, 94), change: change('down', -21.2, true) },
    { metric: 'sign.outstanding', value: count(19), previous: null, change: null },
  ],
  series: [
    { metric: 'sign.sent', bucket: 'day', points: dayPoints(sentByDay), previous: dayPoints(sentBefore, 59) },
    { metric: 'sign.completed', bucket: 'day', points: dayPoints(completedByDay), previous: dayPoints(completedBefore, 59) },
  ],
  breakdowns: [
    { metric: 'sign.sent', dimension: 'sender', rows: [row('u_1', 'Alex Morgan', count(61)), row('u_2', 'Jonas Weber', count(47)), row('u_3', 'Priya Shah', count(23))], other: null },
    { metric: 'sign.completed', dimension: 'sender', rows: [row('u_1', 'Alex Morgan', count(55)), row('u_2', 'Jonas Weber', count(41)), row('u_3', 'Priya Shah', count(19))], other: null },
    { metric: 'sign.outstanding', dimension: 'sender', rows: [row('u_2', 'Jonas Weber', count(9)), row('u_1', 'Alex Morgan', count(7)), row('u_3', 'Priya Shah', count(3))], other: null },
  ],
})

/** The JSON fixtures of the Analytics page (the same preview API origin as the lists). */
const signAnalytics = fixtures([['GET /api/sign-analytics/overview', () => ({ data: signOverview })]])

export default [
  moduleShot('weldsign-requests.png', '/weldsign', 'text=Office lease renewal 2027', { mockRoutes }),
  moduleShot('weldsign-request-editor.png', '/weldsign/senv_1', 'canvas', {
    mockRoutes,
    steps: async (page) => {
      await page.waitForTimeout(1500)
    },
  }),
  moduleShot('weldsign-send.png', '/weldsign/senv_1', 'canvas', {
    mockRoutes,
    steps: async (page) => {
      await page.waitForTimeout(1500)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.getByRole('dialog').waitFor()
      // The date field takes focus with its day selected; show it at rest.
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
      await page.waitForTimeout(500)
    },
  }),
  moduleShot('weldsign-analytics.png', '/weldsign/analytics', 'text=Outstanding', {
    selector: '[data-video-frame]',
    mockRoutes: signAnalytics,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
]

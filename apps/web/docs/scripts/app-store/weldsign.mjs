// WeldSign's App Store images: Velvoort's signature requests. Dealer
// agreements for 2027, employment contracts and supplier terms; a dealer
// agreement in the request editor, with a real PDF drawn here; and one that is
// halfway signed, with its activity.
import { COMPANY, customer, member } from './company.mjs'
import { appShot, daysAgo, daysFromNow, hoursAgo, list, minutesAgo, PREVIEW_API_ORIGIN, velvoort } from './shot.mjs'

// ---------------------------------------------------------------------------
// The dealer agreement as a one-page PDF (A4, Helvetica)
// ---------------------------------------------------------------------------

const PAGE = { width: 595, height: 842 }

const esc = (s) => s.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')

/** Splits `text` into lines of at most `max` characters, on spaces. */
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

const DEALER = customer('cus_nordicride')
const year = new Date().getFullYear() + 1

/** The page's drawing operators, and where the signature blocks start. */
function dealerAgreement() {
  const ops = []
  const text = (x, top, size, str, font = 'F1') => ops.push(`BT /${font} ${size} Tf ${x} ${PAGE.height - top} Td (${esc(str)}) Tj ET`)
  const rule = (x1, top, x2) => ops.push(`0.6 w ${x1} ${PAGE.height - top} m ${x2} ${PAGE.height - top} l S`)
  let top = 64
  text(56, top, 9, `${COMPANY.legalName.toUpperCase()}`, 'F2')
  text(408, top, 9, `Agreement VV-DA-${year}-014`)
  top += 34
  text(56, top, 18, `Dealer Agreement ${year}`, 'F2')
  top += 30
  const para = (heading, body) => {
    text(56, top, 10.5, heading, 'F2')
    top += 15
    for (const l of wrap(body, 98)) {
      text(56, top, 9.5, l)
      top += 13
    }
    top += 8
  }
  para(
    '1. Parties',
    `${COMPANY.legalName}, ${COMPANY.address.line1}, ${COMPANY.address.postalCode} ${COMPANY.address.city}, the Netherlands ("Velvoort"), and ${DEALER.name}, Sveavägen 64, 111 34 Stockholm, Sweden ("the Dealer").`,
  )
  para(
    '2. Territory and range',
    'Velvoort appoints the Dealer as an authorised dealer for Stockholm and Uppsala. The Dealer may sell the full 2027 range: the Stad S8, Trek T10, Cargo C2, Fold F1 and Speed S45, with batteries and accessories.',
  )
  para(
    '3. Prices and discount',
    'The Dealer buys at the 2027 dealer price list, with a base discount of 38% on bikes and 30% on accessories. Orders of 40 bikes or more in one season earn a further 3%, credited after the season.',
  )
  para(
    '4. Demo fleet and display',
    'The Dealer keeps at least six demo bikes, including one Cargo C2, and shows the range in its store. Velvoort supplies the display stand, signage and two demo batteries free of charge.',
  )
  para(
    '5. Service and warranty',
    'The Dealer handles warranty claims for its customers through the Velvoort dealer portal and keeps a technician trained on the PowerPack battery system. Velvoort replaces approved parts within five working days.',
  )
  para(
    '6. Term',
    `This agreement runs from 1 January ${year} to 31 December ${year} and renews for one year unless either party gives three months written notice.`,
  )
  top += 14
  const blockTop = top
  for (const [x, who, name] of [
    [56, 'For Velvoort Cycles B.V.', 'Joris van Dam, Head of Sales'],
    [318, `For ${DEALER.name}`, `${DEALER.contact.first} ${DEALER.contact.last}, ${DEALER.contact.title}`],
  ]) {
    text(x, blockTop, 10.5, who, 'F2')
    rule(x, blockTop + 62, x + 220)
    text(x, blockTop + 76, 9, 'Signature')
    text(x, blockTop + 94, 9.5, name)
    rule(x, blockTop + 130, x + 220)
    text(x, blockTop + 144, 9, 'Date')
  }
  text(56, PAGE.height - 40, 8, `${COMPANY.legalName} · KvK ${COMPANY.kvk} · VAT ${COMPANY.vatNumber} · ${COMPANY.website.replace('https://', '')}`)
  text(510, PAGE.height - 40, 8, 'Page 1 of 1')
  return { stream: ops.join('\n'), blockTop }
}

function buildPdf(stream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`,
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const agreement = dealerAgreement()
const agreementPdf = buildPdf(agreement.stream)

// ---------------------------------------------------------------------------
// The requests
// ---------------------------------------------------------------------------

const JORIS = member('usr_joris')
const NOOR = member('usr_noor')
const PIETER = member('usr_pieter')
const nameOf = (m) => `${m.first} ${m.last}`
const contactName = (id) => {
  const c = customer(id).contact
  return `${c.first} ${c.last}`
}

const summary = (n, title, status, recipients, preview, docs, updated, sender = JORIS, extra = {}) => ({
  id: `senv_${n}`,
  kind: 'envelope',
  title,
  status,
  senderUserId: sender.id,
  senderName: nameOf(sender),
  documentCount: docs,
  recipients,
  recipientPreview: preview,
  sentAt: status === 'draft' ? null : updated,
  completedAt: status === 'completed' ? updated : null,
  expiresAt: status === 'draft' ? null : daysFromNow(21),
  createdAt: daysAgo(30),
  updatedAt: updated,
  ...extra,
})

export const envelopes = [
  summary(1, `Dealer agreement ${year}, ${DEALER.name}`, 'draft', { signers: 2, signed: 0, cc: 1 }, [contactName('cus_nordicride'), 'Joris van Dam'], 1, minutesAgo(40)),
  summary(2, `Dealer agreement ${year}, Rad & Tour GmbH`, 'in_progress', { signers: 3, signed: 1, cc: 1 }, [contactName('cus_radtour'), 'Markus Becker', 'Sanne de Wit'], 1, hoursAgo(3)),
  summary(3, 'Employment contract, Merel Visscher', 'sent', { signers: 2, signed: 0, cc: 0 }, ['Merel Visscher', 'Sanne de Wit'], 2, hoursAgo(6), NOOR),
  summary(4, 'Fleet lease, 24 Cargo C2 bikes', 'in_progress', { signers: 2, signed: 1, cc: 1 }, [contactName('cus_stadsbezorging'), 'Sanne de Wit'], 2, daysAgo(1)),
  summary(5, `Dealer agreement ${year}, Pedal Point Antwerpen`, 'completed', { signers: 2, signed: 2, cc: 1 }, [contactName('cus_pedalpoint'), 'Joris van Dam'], 1, daysAgo(2)),
  summary(6, `Dealer agreement ${year}, Ciclofficina Milano`, 'sent', { signers: 2, signed: 0, cc: 0 }, [contactName('cus_ciclo'), 'Joris van Dam'], 1, daysAgo(3)),
  summary(7, 'Employment contract, Ilse Kramer', 'completed', { signers: 2, signed: 2, cc: 1 }, ['Ilse Kramer', 'Sanne de Wit'], 2, daysAgo(4), NOOR),
  summary(8, 'Battery cell supply agreement, Voltcell Europe', 'in_progress', { signers: 2, signed: 1, cc: 0 }, ['Tobias Kern', 'Pieter Hoekstra'], 3, daysAgo(5), PIETER),
  summary(9, `Dealer agreement ${year}, Fietshuis Amstel`, 'completed', { signers: 2, signed: 2, cc: 0 }, [contactName('cus_amstel'), 'Joris van Dam'], 1, daysAgo(7)),
  summary(10, 'Internship agreement, Max Vogel', 'completed', { signers: 3, signed: 3, cc: 0 }, ['Max Vogel', 'Noor Bakker', 'Hogeschool Utrecht'], 1, daysAgo(9), NOOR),
  summary(11, 'Quote VV-Q-2026-031, Bloom Bakery', 'completed', { signers: 1, signed: 1, cc: 1 }, [contactName('cus_bloom')], 1, daysAgo(12)),
  summary(12, 'Service contract, Greenline Logistics', 'expired', { signers: 1, signed: 0, cc: 0 }, [contactName('cus_greenline')], 1, daysAgo(16)),
  summary(13, 'Mutual NDA, Alutec Frames', 'completed', { signers: 2, signed: 2, cc: 0 }, ['Ruben Claes', 'Pieter Hoekstra'], 1, daysAgo(24), PIETER),
]

const recipient = (id, role, name, email, order, extra = {}) => ({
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
  documentId: 'sdoc_dealer',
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

const documentOf = (name) => ({
  id: 'sdoc_dealer',
  name,
  position: 0,
  sizeBytes: agreementPdf.length,
  pageCount: 1,
  pageSizes: [PAGE],
  sha256: '5c0e9a71d24b83f6e1a0c7d95b32f48e6a1d0c9b7e25f3a48d61c0b9e7f2a354',
  createdAt: hoursAgo(2),
})

const detailBase = {
  signingOrderEnabled: true,
  reminderAfterDays: 3,
  reminderEveryDays: 3,
  reminderMaxCount: 3,
  voidedReason: null,
  voidedAt: null,
  fileBackFolderId: null,
  filing: null,
  isOwner: true,
}

const b = agreement.blockTop
const draft = {
  ...envelopes[0],
  ...detailBase,
  message: `Hi Anna, here is the dealer agreement for ${year}, with the new Cargo C2 in the range and the extra season discount we talked about in Stockholm. Erik is in copy.`,
  documents: [documentOf(`Dealer agreement ${year}, ${DEALER.name}.pdf`)],
  recipientList: [
    recipient('srec_anna', 'signer', contactName('cus_nordicride'), DEALER.contact.email, 1, { authMode: 'email_code', locale: 'sv' }),
    recipient('srec_joris', 'signer', 'Joris van Dam', JORIS.email, 2),
    recipient('srec_erik', 'cc', 'Erik Lindqvist', member('usr_erik').email, 3),
  ],
  fields: [
    field('sfld_1', 'srec_joris', 'signature', 60, b + 22, 200, 36),
    field('sfld_2', 'srec_joris', 'date_signed', 60, b + 112, 140, 16),
    field('sfld_3', 'srec_anna', 'signature', 322, b + 22, 200, 36),
    field('sfld_4', 'srec_anna', 'date_signed', 322, b + 112, 140, 16),
  ],
  source: { entityType: 'company', entityId: 'cus_nordicride', name: DEALER.name },
  canEdit: true,
  canVoid: true,
  canRemind: false,
  mySignerId: null,
}

const RADTOUR = customer('cus_radtour')
const inProgress = {
  ...envelopes[1],
  ...detailBase,
  sentAt: daysAgo(4),
  message: `Dear Katrin and Markus, attached is the dealer agreement for ${year}. Once you have both signed, Sanne countersigns for Velvoort.`,
  documents: [documentOf(`Dealer agreement ${year}, Rad & Tour GmbH.pdf`)],
  recipientList: [
    recipient('srec_katrin', 'signer', contactName('cus_radtour'), RADTOUR.contact.email, 1, {
      locale: 'de',
      authMode: 'email_code',
      status: 'signed',
      sentAt: daysAgo(4),
      openedAt: daysAgo(3),
      signedAt: daysAgo(2),
    }),
    recipient('srec_markus', 'signer', 'Markus Becker', 'm.becker@radundtour.de', 2, {
      locale: 'de',
      authMode: 'email_code',
      status: 'opened',
      sentAt: daysAgo(2),
      openedAt: hoursAgo(3),
      lastRemindedAt: hoursAgo(20),
      remindersSent: 1,
    }),
    recipient('srec_sanne', 'signer', 'Sanne de Wit', member('usr_sanne').email, 3),
    recipient('srec_joris2', 'cc', 'Joris van Dam', JORIS.email, 4),
  ],
  fields: [],
  source: { entityType: 'opportunity', entityId: 'opp_radtour', name: `Rad & Tour, ${year} season order` },
  canEdit: false,
  canVoid: true,
  canRemind: true,
  mySignerId: null,
}

const event = (n, type, at, extra = {}) => ({
  id: `sevt_${n}`,
  type,
  recipientId: null,
  recipientName: null,
  actorName: null,
  actorEmail: null,
  ip: null,
  createdAt: at,
  details: null,
  ...extra,
})
const katrin = { recipientId: 'srec_katrin', recipientName: contactName('cus_radtour') }
const markus = { recipientId: 'srec_markus', recipientName: 'Markus Becker' }
const events = [
  event(1, 'created', daysAgo(4.1), { actorName: 'Joris van Dam' }),
  event(2, 'sent', daysAgo(4), { ...katrin, actorName: 'Joris van Dam' }),
  event(3, 'opened', daysAgo(3), { ...katrin, ip: '203.0.113.27' }),
  event(4, 'code_verified', daysAgo(2.01), { ...katrin, ip: '203.0.113.27' }),
  event(5, 'signed', daysAgo(2), { ...katrin, ip: '203.0.113.27' }),
  event(6, 'sent', daysAgo(2), markus),
  event(7, 'reminded', hoursAgo(20), markus),
  event(8, 'opened', hoursAgo(3), { ...markus, ip: '198.51.100.212' }),
]

const templates = [
  ['stpl_dealer', `Dealer agreement`, ['Dealer', 'Velvoort'], 'Joris van Dam', 4],
  ['stpl_employment', 'Employment contract', ['Employee', 'Velvoort'], 'Noor Bakker', 9],
  ['stpl_nda', 'Mutual NDA', ['Other party', 'Velvoort'], 'Pieter Hoekstra', 31],
].map(([id, title, roles, by, age]) => ({
  id,
  title,
  documentCount: 1,
  roles: roles.map((roleName, i) => ({ id: `${id}_r${i}`, roleName, role: 'signer' })),
  createdByName: by,
  createdAt: daysAgo(age + 120),
  updatedAt: daysAgo(age),
}))

const capabilities = { seal: false, levels: ['ses'], provider: null, prices: { aes: null, qes: null } }

const handlers = [
  [/^GET \/api\/sign\/capabilities$/, () => ({ data: capabilities })],
  [/^GET \/api\/sign\/envelopes$/, () => list(envelopes)],
  [/^GET \/api\/sign\/envelopes\/senv_1$/, () => ({ data: draft })],
  [/^GET \/api\/sign\/envelopes\/senv_2$/, () => ({ data: inProgress })],
  [/^GET \/api\/sign\/envelopes\/senv_2\/events$/, () => ({ data: events })],
  [/^GET \/api\/sign\/envelopes\/[^/]+\/recipients\/suggestions$/, () => ({ data: [] })],
  [/^GET \/api\/sign\/templates$/, () => list(templates)],
]

/**
 * pdf.js 6 calls `Map.prototype.getOrInsertComputed`, which current Chrome has
 * and Playwright's bundled Chromium may not yet: add it for the capture.
 */
function upsertShim() {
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
  await velvoort(handlers)(page, env)
  await page.route(`${PREVIEW_API_ORIGIN}/api/sign/envelopes/*/documents/*/content`, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/pdf' },
      body: agreementPdf,
    }),
  )
}

/** Parks the mouse on the empty part of the top bar, so no row shows its hover state. */
const restMouse = async (page) => page.mouse.move(700, 30)

export default [
  appShot('weldsign', 1, 'Signature requests for dealer agreements, employment contracts and supplier terms, with who has signed', '/weldsign', 'text=Fleet lease, 24 Cargo C2 bikes', {
    mockRoutes,
    steps: restMouse,
  }),
  appShot('weldsign', 2, 'A dealer agreement in the request editor, with signature and date fields placed for each signer', '/weldsign/senv_1', 'canvas', {
    mockRoutes,
    steps: async (page) => {
      await page.waitForTimeout(1500)
      await restMouse(page)
    },
  }),
  appShot('weldsign', 3, 'A dealer agreement halfway through signing: who has signed, who is next and what happened so far', '/weldsign/senv_2', 'text=Markus Becker', {
    mockRoutes,
    steps: restMouse,
  }),
]

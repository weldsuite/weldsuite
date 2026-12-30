/**
 * Support video: "How to send a document for signature" (WeldSign).
 * Embedded in src/content/weldsign/send-for-signature.md.
 */
import { mockApi } from '../mock-api.mjs'
import { list, PREVIEW_API_ORIGIN } from '../screenshots/shot.mjs'
import {
  agreement,
  agreementPdf,
  capabilities,
  draft,
  envelopes as seedEnvelopes,
  PAGE,
  recipient,
  templates,
  upsertShim,
} from '../screenshots/weldsign.mjs'

const ID = 'senv_new'
const TITLE = 'Service agreement, Claire Dubois'
const FILE = 'Service agreement.pdf'
const SIGNER = { id: 'per_claire', firstName: 'Claire', lastName: 'Dubois', email: 'claire.dubois@example.com' }

/** What the request holds, as the list shows it. */
const counts = (envelope) => ({
  documentCount: envelope.documents.length,
  recipients: { signers: envelope.recipientList.length, signed: 0, cc: 0 },
  recipientPreview: envelope.recipientList.map((r) => r.name),
})

async function mockRoutes(page, env) {
  await page.addInitScript(upsertShim)
  // The file the sender picks on their computer.
  page.on('filechooser', (chooser) => chooser.setFiles({ name: FILE, mimeType: 'application/pdf', buffer: agreementPdf }))

  // The draft of this name in the guide's screenshot is the one this video makes.
  const envelopes = seedEnvelopes.filter((e) => e.id !== draft.id)
  const events = []
  const log = (type, extra = {}) =>
    events.push({
      id: `sevt_${events.length + 1}`, type, recipientId: null, recipientName: null, actorName: 'Alex Morgan', actorEmail: 'alex@acme.example',
      ip: null, createdAt: new Date().toISOString(), details: null, ...extra,
    })
  let request = null
  const change = (patch) => {
    request = { ...request, ...patch, updatedAt: new Date().toISOString() }
    request = { ...request, ...counts(request) }
    envelopes[0] = request
    return { data: request }
  }

  await mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/sign/capabilities', () => ({ data: capabilities })],
    ['GET /api/sign/templates', () => list(templates)],
    ['GET /api/sign/envelopes', ({ url }) => list(url.searchParams.has('expiresBefore') ? [] : envelopes)],
    [
      'POST /api/sign/envelopes',
      ({ json }) => {
        envelopes.unshift(null)
        log('created')
        return change({
          ...draft,
          id: ID,
          title: json.title,
          message: null,
          signingOrderEnabled: false,
          documents: [],
          recipientList: [],
          fields: [],
          createdAt: new Date().toISOString(),
        })
      },
    ],
    [`GET /api/sign/envelopes/${ID}`, () => ({ data: request })],
    [`PATCH /api/sign/envelopes/${ID}`, ({ json }) => change(json)],
    [`GET /api/sign/envelopes/${ID}/recipients/suggestions`, () => ({ data: [] })],
    [
      `POST /api/sign/envelopes/${ID}/documents`,
      () => {
        change({ documents: [{ ...draft.documents[0], name: FILE, createdAt: new Date().toISOString() }] })
        return { data: request.documents[0] }
      },
    ],
    [
      `POST /api/sign/envelopes/${ID}/recipients`,
      ({ json }) => {
        change({ recipientList: [recipient('srec_claire', json.role, json.name, json.email, 1, { authMode: json.authMode, locale: json.locale, personId: json.personId })] })
        return { data: request.recipientList[0] }
      },
    ],
    [
      `PUT /api/sign/envelopes/${ID}/fields`,
      ({ json }) => {
        change({ fields: json.fields.map((f, n) => ({ ...f, id: `sfld_${n + 1}` })) })
        return { data: request.fields }
      },
    ],
    [
      `POST /api/sign/envelopes/${ID}/send`,
      ({ json }) => {
        const sentAt = new Date().toISOString()
        log('sent', { recipientId: 'srec_claire', recipientName: request.recipientList[0].name })
        return change({
          status: 'sent',
          sentAt,
          expiresAt: json.expiresAt,
          canEdit: false,
          canRemind: true,
          recipientList: request.recipientList.map((r) => ({ ...r, status: 'sent', sentAt })),
        })
      },
    ],
    [`GET /api/sign/envelopes/${ID}/events`, () => ({ data: events })],
    [
      'GET /api/people',
      ({ url }) => {
        const q = (url.searchParams.get('search') ?? '').toLowerCase()
        return list([SIGNER].filter((p) => `${p.firstName} ${p.lastName} ${p.email}`.toLowerCase().includes(q)))
      },
    ],
    [
      'GET /api/team-members',
      () =>
        list(
          [['alex', 'Alex Morgan', 'OWNER'], ['jonas', 'Jonas Weber', 'ADMIN'], ['priya', 'Priya Desai', 'MEMBER']].map(([key, name, role]) => ({
            id: `mem_${key}`, userId: `user_${key}`, name, email: `${key}@acme.example`, picture: null, role, status: 'active',
          })),
        ),
    ],
  ])
  await page.route(`${PREVIEW_API_ORIGIN}/api/sign/envelopes/*/documents/*/content`, (route) =>
    route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/pdf' }, body: agreementPdf }),
  )
}

async function run(d, page) {
  await d.caption('Click **New request**')
  await d.click(page.getByRole('button', { name: 'New request' }).first())

  await d.caption('Click the title and give the request a name')
  await d.click(page.getByText('Untitled request').last())
  await page.keyboard.press('ControlOrMeta+a')
  await d.write(TITLE)
  await page.keyboard.press('Enter')

  await d.caption('Click **Import** and choose your PDF')
  await d.click(page.getByRole('button', { name: 'Import', exact: true }))
  await d.click(page.getByRole('menuitem', { name: 'From your computer' }))
  const pdf = page.locator('canvas').first()
  await pdf.waitFor({ state: 'visible' })

  await d.caption('Click **Add recipient** and search for the person who signs')
  await d.click(page.getByRole('button', { name: 'Add recipient' }))
  await d.write('Claire')
  await d.click(page.getByRole('option', { name: /Claire Dubois/ }))
  await d.click(page.getByRole('button', { name: 'Add', exact: true }))

  await d.caption('Click **Signature**, then click where they should sign')
  await d.click(page.getByRole('button', { name: 'Signature', exact: true }))
  // Scrolls the end of the page up, so the caption leaves the signature line in view.
  const sheet = await pdf.boundingBox()
  await d.glide({ x: sheet.x + sheet.width * 0.6, y: sheet.y + 260 })
  for (let n = 0; n < 14; n++) {
    await page.mouse.wheel(0, 14)
    await page.waitForTimeout(25)
  }
  await d.pause(300)
  const box = await pdf.boundingBox()
  const scale = box.width / PAGE.width
  await d.glide({ x: box.x + 420 * scale, y: box.y + (agreement.blockTop + 40) * scale })
  await page.mouse.down()
  await page.mouse.up()
  await d.pause(900)

  await d.caption('Click **Send** and confirm with **Send request**')
  await d.click(page.getByRole('button', { name: 'Send', exact: true }))
  await d.click(page.getByRole('button', { name: 'Send request' }))

  await page.getByText('0 of 1').first().waitFor({ state: 'visible' })
  await d.caption('Claire gets an email with a link to sign')
  await d.pause(1500)
}

export default {
  name: 'weldsign-send-for-signature',
  app: 'weldsign',
  url: (env) => `${env.platformBase}/preview/weldsign`,
  readySelector: 'text=Office lease renewal 2027',
  intro: { title: 'How to send a document for signature', subtitle: 'Add a PDF, choose who signs and send it with WeldSign' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

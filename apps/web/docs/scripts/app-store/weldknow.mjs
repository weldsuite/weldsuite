// WeldKnow's App Store images: Velvoort's service manual, dealer handbook
// and company handbook. A page is edited live in its room (ADR KNOW-005): the
// shots stand in for the room with a socket that asks this browser to seed it
// from the stored page, then lets it in, as an empty room does (the help
// docs' `../screenshots/weldknow.mjs` does the same). Data from `./company.mjs`.
import { ME, REFERENCES, TEAM, member } from './company.mjs'
import { appShot, daysAgo, hoursAgo, minutesAgo, velvoort } from './shot.mjs'

const space = (id, name, kind, extra = {}) => ({
  id,
  name,
  description: null,
  icon: null,
  color: null,
  kind,
  ownerId: kind === 'personal' ? ME.id : null,
  visibility: kind === 'personal' ? 'private' : 'open',
  isDefault: false,
  sortOrder: 0,
  createdBy: ME.id,
  createdAt: daysAgo(400),
  updatedAt: daysAgo(2),
  deletedAt: null,
  role: 'owner',
  isMember: true,
  canRead: true,
  canWrite: true,
  canManage: true,
  memberCount: kind === 'personal' ? 1 : 14,
  ...extra,
})

const spaces = [
  space('ksp_private', 'Private', 'personal'),
  space('ksp_service', 'Service manual', 'team', { sortOrder: 1, memberCount: 9, description: 'Repairs, error codes and workshop guides for every Velvoort model' }),
  space('ksp_dealers', 'Dealer handbook', 'team', { sortOrder: 2, memberCount: 7, description: 'How dealers order, sell, claim warranty and run test rides' }),
  space('ksp_company', 'Company handbook', 'team', { sortOrder: 3, memberCount: 14, description: 'How we work at Velvoort' }),
]

const ERROR_CODES = 'kpg_errorcodes'
const TEST_RIDES = 'kpg_testrides'
const TRUE_WHEEL = 'kpg_truewheel'

// [id, space, parent, title, icon, updated]
const pages = [
  ['kpg_board', 'ksp_private', null, 'Board meeting prep, January', null, daysAgo(1)],

  ['kpg_models', 'ksp_service', null, 'Models and specs', '🚲', daysAgo(14)],
  ['kpg_trouble', 'ksp_service', null, 'Troubleshooting', '🧰', daysAgo(3)],
  [ERROR_CODES, 'ksp_service', 'kpg_trouble', 'Display error codes E07, E21, E30', null, minutesAgo(6)],
  ['kpg_noassist', 'ksp_service', 'kpg_trouble', 'No motor assist', null, daysAgo(5)],
  ['kpg_charging', 'ksp_service', 'kpg_trouble', 'Battery will not charge', null, daysAgo(8)],
  ['kpg_workshop', 'ksp_service', null, 'Workshop guides', '🔧', daysAgo(2)],
  [TRUE_WHEEL, 'ksp_service', 'kpg_workshop', 'How to true a wheel', null, daysAgo(2)],
  ['kpg_bleed', 'ksp_service', 'kpg_workshop', 'Bleeding hydraulic disc brakes', null, daysAgo(12)],
  ['kpg_torque', 'ksp_service', null, 'Torque settings', '📏', daysAgo(30)],

  ['kpg_ordering', 'ksp_dealers', null, 'Ordering stock', '📦', daysAgo(6)],
  ['kpg_warranty', 'ksp_dealers', null, 'Warranty claims', '🛡️', daysAgo(4)],
  [TEST_RIDES, 'ksp_dealers', null, 'Running a test-ride day', '🚴', hoursAgo(3)],
  ['kpg_material', 'ksp_dealers', null, 'Marketing material', '🎨', daysAgo(19)],

  ['kpg_welcome', 'ksp_company', null, 'Welcome to Velvoort', '👋', daysAgo(40)],
  ['kpg_leave', 'ksp_company', null, 'Holidays and leave', '🌴', daysAgo(21)],
  ['kpg_bikes', 'ksp_company', null, 'Lease a Velvoort', '🔑', daysAgo(33)],
]

const tree = pages.map(([id, spaceId, parentId, title, icon, updatedAt], position) => ({ id, spaceId, parentId, position, title, icon, updatedAt }))

const text = (t) => [{ type: 'text', text: t, styles: {} }]
const bold = (t) => [{ type: 'text', text: t, styles: { bold: true } }]
const cell = (t, styles = {}) => ({ type: 'tableCell', props: {}, content: [{ type: 'text', text: t, styles }] })
const row = (cells, header = false) => ({ cells: cells.map((c) => cell(c, header ? { bold: true } : {})) })

const { E07, E21, E30 } = REFERENCES.displayErrors

/** "Display error codes E07, E21, E30": a table and the steps for the commonest code. */
const errorCodes = [
  { type: 'paragraph', content: text('What the rider sees on the display, what it means and what to try first. Most codes clear after a restart. If a code comes back within a day, book the bike in for a workshop check.') },
  { type: 'callout', props: { icon: '💡' }, content: text('Ask the rider for a photo of the display and the frame number before you start. Both are on the WeldDesk ticket form.') },
  { type: 'heading', props: { level: 2 }, content: text('Codes at a glance') },
  {
    type: 'table',
    content: {
      type: 'tableContent',
      columnWidths: [90, 230, 380],
      headerRows: 1,
      rows: [
        row(['Code', 'Meaning', 'First step'], true),
        row(['E07', E07, 'Let the motor cool for 15 minutes, then ride on a lower support level']),
        row(['E21', E21, 'Check that the spoke magnet passes within 5 mm of the sensor']),
        row(['E30', E30, 'Take the battery out, clean the contacts and click it back in']),
      ],
    },
  },
  { type: 'heading', props: { level: 2 }, content: text('E21: speed sensor not detected') },
  { type: 'numberedListItem', content: text('Switch the bike off and take the battery out.') },
  { type: 'numberedListItem', content: text('Spin the rear wheel and watch the magnet pass the sensor on the chainstay.') },
  { type: 'numberedListItem', content: [...text('Set the gap to '), ...bold('3 to 5 mm'), ...text(' with a 2.5 mm hex key.')] },
  { type: 'numberedListItem', content: text('Refit the battery and ride 50 metres. The code clears on its own.') },
  { type: 'paragraph', content: [] },
]

/** "Running a test-ride day": the dealer's checklist. */
const testRides = [
  { type: 'paragraph', content: text('A test-ride day brings 40 to 80 riders to a dealer in one Saturday. Velvoort sends the demo fleet and a technician; the dealer brings the people. This is the checklist we share with every dealer on the spring roadshow.') },
  { type: 'heading', props: { level: 2 }, content: text('Two weeks before') },
  { type: 'checkListItem', props: { checked: true }, content: text('Book the date with Joris and confirm the demo fleet (8 bikes, including two Cargo C3)') },
  { type: 'checkListItem', props: { checked: true }, content: text('Put the event on your website and in your newsletter') },
  { type: 'checkListItem', props: { checked: false }, content: text('Mark out a test loop of 1 to 2 km, away from busy roads') },
  { type: 'heading', props: { level: 2 }, content: text('On the day') },
  { type: 'bulletListItem', content: [...bold('Check-in: '), ...text('every rider shows ID and signs the ride form on the tablet')] },
  { type: 'bulletListItem', content: [...bold('Rides: '), ...text('20 minutes each; the Cargo C3 with a staff member along')] },
  { type: 'bulletListItem', content: [...bold('Batteries: '), ...text('swap at 30%, spare packs are in the blue crate')] },
  { type: 'callout', props: { icon: '🚲' }, content: text('Riders who order on the day get a free Service Plus year. Use the code ROADSHOW27 in the dealer portal.') },
  { type: 'heading', props: { level: 2 }, content: text('Afterwards') },
  { type: 'paragraph', content: text('Send the sign-up list to dealers@velvoort.eu within two days, so we can follow up together.') },
  { type: 'paragraph', content: [] },
]

/** "How to true a wheel": short steps, for the block menu shot. */
const trueWheel = [
  { type: 'paragraph', content: text('For a wheel that wobbles more than 1 mm sideways. You need the truing stand, a 3.3 mm spoke key and about 20 minutes.') },
  { type: 'heading', props: { level: 2 }, content: text('Steps') },
  { type: 'numberedListItem', content: text('Spin the wheel and find where the rim rubs the stand.') },
  { type: 'numberedListItem', content: text('Loosen the spoke on the rubbing side, tighten the opposite one, a quarter turn each.') },
  { type: 'numberedListItem', content: text('Spin again and repeat until the gap stays even all round.') },
  { type: 'paragraph', content: [] },
]

const CONTENT = { [ERROR_CODES]: errorCodes, [TEST_RIDES]: testRides, [TRUE_WHEEL]: trueWheel }

const page = (id) => {
  const node = tree.find((n) => n.id === id) ?? tree.find((n) => n.id === ERROR_CODES)
  return {
    id: node.id,
    spaceId: node.spaceId,
    parentId: node.parentId,
    position: node.position,
    title: node.title,
    contentJson: CONTENT[node.id] ?? [{ type: 'paragraph', content: [] }],
    contentText: null,
    icon: node.icon,
    coverImage: null,
    isLocked: false,
    createdBy: 'usr_mehmet',
    lastEditedBy: 'usr_mehmet',
    createdAt: daysAgo(120),
    updatedAt: node.updatedAt,
    deletedAt: null,
  }
}

const favorites = [
  { id: 'kfv_1', pageId: ERROR_CODES, position: 0, title: 'Display error codes E07, E21, E30', icon: null, spaceId: 'ksp_service' },
  { id: 'kfv_2', pageId: 'kpg_warranty', position: 1, title: 'Warranty claims', icon: '🛡️', spaceId: 'ksp_dealers' },
]

/** Who is in the Service manual teamspace, and with which role. */
const serviceMembers = [
  ['usr_mehmet', 'owner', 300],
  ['usr_amira', 'owner', 300],
  ['usr_lukas', 'editor', 280],
  ['usr_giulia', 'editor', 210],
  ['usr_ravi', 'editor', 160],
  ['usr_chloe', 'editor', 64],
  ['usr_sanne', 'viewer', 300],
  ['usr_joris', 'viewer', 120],
  ['usr_erik', 'viewer', 90],
].map(([id, role, days]) => {
  const m = member(id)
  return { userId: m.id, role, name: m.name, email: m.email, picture: null, addedBy: 'usr_amira', createdAt: daysAgo(days) }
})

const peer = (id, color) => {
  const m = member(id)
  return { clientId: `c_${id}`, userId: m.id, name: m.name, picture: null, color, canEdit: true }
}
const peers = [peer('usr_mehmet', '#65a30d'), peer('usr_giulia', '#db2777')]

/** Stands in for the page's room: the first one in seeds it from the stored page, then joins. */
async function fakeRoom(page) {
  await page.routeWebSocket(/\/api\/knowledge\/connect/, (ws) => {
    ws.send(JSON.stringify({ type: 'welcome', clientId: 'c_usr_sanne', canEdit: true, epoch: null, seed: true }))
    ws.onMessage((message) => {
      if (typeof message === 'string') {
        if (message.includes('"seeded"')) {
          ws.send(JSON.stringify({ type: 'seeded', epoch: 'ep_store' }))
          ws.send(JSON.stringify({ type: 'peers', peers }))
        }
        return
      }
      // A sync step 1 (tag 0, step 0) is answered with step 2: the room has nothing this browser lacks.
      if (message[0] === 0 && message[1] === 0) ws.send(Buffer.from([0, 1, 2, 0, 0]))
    })
  })
}

const api = velvoort([
  ['GET /api/knowledge/spaces', () => ({ data: spaces })],
  ['GET /api/knowledge/pages/tree', () => ({ data: tree })],
  ['GET /api/knowledge/favorites', () => ({ data: favorites })],
  [/^GET \/api\/knowledge\/spaces\/[^/]+\/members$/, () => ({ data: serviceMembers })],
  ['GET /api/knowledge/teammates', () => ({ data: TEAM.map((m) => ({ userId: m.id, name: m.name, email: m.email, picture: null })) })],
  [/^POST \/api\/knowledge\/pages\/[^/]+\/session$/, () => ({ data: { ticket: 'tkt_store', canEdit: true, color: '#0f766e' } })],
  [/^GET \/api\/knowledge\/pages\/[^/]+$/, ({ url }) => ({ data: page(url.pathname.split('/').pop()) })],
  [/^(PATCH|PUT) \/api\/knowledge\/pages\/[^/]+/, ({ url }) => ({ data: page(url.pathname.split('/')[4]) })],
])

const mockRoutes = async (page, env) => {
  await fakeRoom(page)
  await api(page, env)
}

/** Waits for the live editor (the room let this browser in) and parks the mouse. */
async function openLive(page) {
  await page.waitForSelector('[contenteditable="true"]', { timeout: 30_000 })
  await page.waitForTimeout(1000)
  await page.mouse.move(1270, 790)
}

export default [
  appShot('weldknow', 1, 'A service manual page with a table of display error codes, while two teammates read along', `/weldknow/page/${ERROR_CODES}`, 'text=Codes at a glance', {
    mockRoutes,
    steps: openLive,
  }),
  appShot('weldknow', 2, "The dealer handbook's checklist for running a test-ride day", `/weldknow/page/${TEST_RIDES}`, 'text=Two weeks before', {
    mockRoutes,
    steps: openLive,
  }),
  appShot('weldknow', 3, 'Adding a block to a workshop guide: headings, lists, tables, callouts and more', `/weldknow/page/${TRUE_WHEEL}`, 'text=Spin again and repeat', {
    mockRoutes,
    steps: async (page) => {
      await openLive(page)
      // A new line after the last step (Enter twice leaves the list), then "/" for the block menu.
      await page.getByText('Spin again and repeat', { exact: false }).click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await page.keyboard.type('/')
      await page.waitForTimeout(800)
    },
  }),
  appShot('weldknow', 4, 'The members of the Service manual teamspace and what each of them can do', `/weldknow/page/${ERROR_CODES}`, 'text=Codes at a glance', {
    mockRoutes,
    steps: async (page) => {
      await openLive(page)
      // The Service manual row's "…" menu, then Members.
      const row = page.getByRole('button', { name: 'Service manual', exact: true }).locator('..')
      await row.hover()
      await row.getByRole('button', { name: 'Teamspace actions' }).click()
      await page.getByRole('menuitem', { name: 'Members' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Chloé Dubois').waitFor()
      // Click the dialog's description, so no button keeps the focus ring.
      await dialog.getByText(/Owners manage the teamspace/).click()
      await page.mouse.move(1270, 790)
    },
  }),
]

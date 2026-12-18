// WeldBoard's App Store images: Velvoort's Cargo C3 launch plan on a board,
// a retrospective after the autumn dealer days with its votes counted, and the
// list of the company's boards. The preview keeps boards in the browser
// (IndexedDB `weldboard:preview`), so the boards are written there: the list
// as plain entries, the two drawn boards built in the page by the board engine.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appShot, daysAgo, daysFromNow, hoursAgo, minutesAgo } from './shot.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** The board engine's source, as the dev server serves it (`/@fs/<path>`). */
const ENGINE = `/@fs${encodeURI(path.resolve(__dirname, '../../../../../packages/core/board-engine/src/index.ts'))}`

const HOME = 'text=Start a new board'
const NOTE = 'This preview keeps boards in your browser.'
const PLAN_ID = 'brd_vvcargoc3plan'
const RETRO_ID = 'brd_vvdealerdaysretro'

/** "14 Jan", for a card's due date. */
const shortDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** The list: [id, name, updated, created]. */
const boards = [
  [PLAN_ID, 'Cargo C3 launch plan', minutesAgo(18), daysAgo(41)],
  [RETRO_ID, 'Autumn dealer days: retro', hoursAgo(3), daysAgo(2)],
  ['brd_vvjourney', 'Cargo bike rider journey', hoursAgo(26), daysAgo(19)],
  ['brd_vvroadshow', 'Spring dealer roadshow: route and dates', daysAgo(2), daysAgo(12)],
  ['brd_vvrideapp', 'Ride app 3.0: theft alert flow', daysAgo(3), daysAgo(27)],
  ['brd_vvcheckout', 'Webshop checkout: new steps', daysAgo(5), daysAgo(33)],
  ['brd_vveurobike', 'Eurobike 2027 stand layout', daysAgo(8), daysAgo(15)],
  ['brd_vvservice', 'Service desk: E21 and E30 triage', daysAgo(11), daysAgo(64)],
  ['brd_vvwarehouse', 'Nieuwegein warehouse floor plan', daysAgo(16), daysAgo(48)],
]

/**
 * The Cargo C3 launch plan: four phases side by side, each a frame with a
 * heading, four sticky notes and a milestone card, the headings joined by arrows.
 */
const PLAN = {
  title: 'Cargo C3 launch plan',
  subtitle: 'From prototype to the spring dealer days in March 2027',
  phases: [
    {
      frame: 'Sep – Nov 2026',
      heading: 'Prototype',
      fill: '#dcfce7',
      sticky: 3, // green
      notes: ['Box 10 cm longer', '750 Wh battery under the box', 'Hinge prototype 2', '6 test bikes with Stadsbezorging'],
      card: { title: 'Prototype signed off', description: 'Chloé and Lukas, with the test riders', due: daysAgo(18), tags: ['done'] },
    },
    {
      frame: 'Dec 2026',
      heading: 'Certification',
      fill: '#dbeafe',
      sticky: 5, // light blue
      notes: ['EN 17860 cargo bike test', 'Brake test at 250 kg', 'Battery transport check', 'Child belt and canopy check'],
      card: { title: 'Test report from the lab', description: 'Lukas sends the frame and brake results to Pieter', due: daysFromNow(9), tags: ['lab'] },
    },
    {
      frame: 'Jan – Feb 2027',
      heading: 'Production',
      fill: '#fef9c3',
      sticky: 0, // yellow
      notes: ['First 300 bikes before March', 'Order 750 Wh cells', 'Frames from the Utrecht line', 'Manual in NL, DE and FR'],
      card: { title: 'First 300 bikes built', description: 'Pieter plans the line and the cell deliveries', due: daysFromNow(52), tags: ['operations'] },
    },
    {
      frame: 'Mar 2027',
      heading: 'Dealer launch',
      fill: '#fce7f3',
      sticky: 8, // pink
      notes: ['Test-ride days at 8 dealers', 'Dealer price list 2027', 'Launch film with Bloom Bakery', 'Pre-orders on velvoort.eu'],
      card: { title: 'Spring dealer days', description: 'Joris and Inés, in five countries', due: daysFromNow(84), tags: ['launch'] },
    },
  ].map((p) => ({ ...p, card: { ...p.card, due: shortDate(p.card.due) } })),
}

/**
 * The retrospective: three columns of sticky notes, and the votes of a closed
 * round (four votes each). `votes` is how many votes a note got.
 */
const RETRO = {
  title: 'Autumn dealer days: retro',
  subtitle: 'Six dealers, 412 test rides, 38 orders on the day',
  columns: [
    {
      name: 'What went well',
      sticky: 3,
      notes: [
        ['Test rides booked online in advance', 7],
        ['Cargo C2 demo route through the park', 4],
        ['Dealers had stock on the day', 2],
        ['Coffee bike at every stop', 1],
        ['Nordic Ride sold 9 bikes in one day', 2],
        ["Mehmet's repair corner", 3],
      ],
    },
    {
      name: 'What could be better',
      sticky: 8,
      notes: [
        ['Too few small frames to try', 5],
        ['Battery chargers were missing twice', 3],
        ['Price lists only in Dutch', 4],
        ['Rain in Köln, no tent', 1],
        ['Long queue for the Fold F1', 0],
        ['No follow-up after the ride', 2],
      ],
    },
    {
      name: 'Next time',
      sticky: 5,
      notes: [
        ['Two bikes of every frame size', 4],
        ['Price list in five languages', 3],
        ['A spare charger kit per van', 2],
        ['Sign-up form for a follow-up call', 3],
        ['Book a tent for every stop', 1],
        ['A fleet corner for business buyers', 2],
      ],
    },
  ],
  voters: ['usr_sanne', 'usr_joris', 'usr_amira', 'usr_ines', 'usr_pieter', 'usr_erik', 'usr_chloe', 'usr_giulia', 'usr_mehmet', 'usr_femke', 'usr_noor', 'usr_lukas', 'usr_tomasz', 'usr_ravi'],
}

/** Builds the two boards with the board engine in the page and writes them, and the list, into the preview's IndexedDB. */
async function seedBoards(page) {
  await page.evaluate(
    async ({ engineUrl, plan, retro, planId, retroId, rows }) => {
      const e = await import(engineUrl)
      const bold = (text) => ({ text, marks: [[text.length, { b: true }]] })
      const coloured = (text, c) => ({ text, marks: [[text.length, { c }]] })

      /** A snapshot from a list of elements, in stacking order (frames first). */
      const snapshotOf = (elements, extra = {}) => {
        const frames = elements.filter((el) => el.type === 'frame')
        const rest = elements.filter((el) => el.type !== 'frame')
        const ordered = [...frames, ...rest]
        const keys = e.keysBetween(null, null, ordered.length)
        ordered.forEach((el, i) => (el.order = keys[i]))
        const board = e.Board.fromSnapshot({ version: e.SNAPSHOT_VERSION, props: { grid: 'dots', ...(extra.props ?? {}) }, elements: ordered, ...(extra.votes ? { votes: extra.votes } : {}) })
        return board.toSnapshot()
      }

      // ---- The Cargo C3 launch plan
      const planEls = []
      planEls.push(e.makeText(0, 0, bold(plan.title), {}, { fontSize: 52, w: 1100 }))
      planEls.push({ ...e.makeText(0, 78, coloured(plan.subtitle, '#6b7280'), {}, { fontSize: 26, w: 1100 }) })
      const COL = 470
      const W = 430
      const headings = []
      plan.phases.forEach((phase, i) => {
        const x = i * COL
        const frame = e.makeFrame(x, 170, W, 686, phase.frame, {}, { fill: '#ffffff' })
        planEls.push(frame)
        const heading = e.makeShape('rounded', x + 20, 190, W - 40, 76, { parent: frame.id }, { fill: phase.fill, stroke: phase.fill, text: bold(phase.heading) })
        heading.fontSize = 30
        heading.radius = 12
        planEls.push(heading)
        headings.push(heading)
        phase.notes.forEach((note, n) => {
          const sx = x + 20 + (n % 2) * 205
          const sy = 288 + Math.floor(n / 2) * 205
          const sticky = e.makeSticky(sx, sy, { parent: frame.id }, { color: e.STICKY_COLORS[phase.sticky], text: note, size: 185 })
          sticky.fontSize = 26
          planEls.push(sticky)
        })
        const card = e.makeCard(x + 20, 712, phase.card.title, { parent: frame.id }, { description: phase.card.description })
        card.w = W - 40
        card.h = 124
        card.fontSize = 24
        card.due = phase.card.due
        card.tags = phase.card.tags
        card.stroke = ['#22c55e', '#3b82f6', '#eab308', '#ec4899'][i]
        planEls.push(card)
      })
      for (let i = 0; i < headings.length - 1; i++) {
        const a = headings[i]
        const b = headings[i + 1]
        const y = a.y + a.h / 2
        planEls.push(e.makeConnector({ x: a.x + a.w, y, el: a.id, side: 'right' }, { x: b.x, y, el: b.id, side: 'left' }, {}, { route: 'straight', stroke: '#6b7280' }))
      }
      const planSnap = snapshotOf(planEls)

      // ---- The retrospective, with the votes of a closed round
      const retroEls = []
      retroEls.push(e.makeText(0, 0, bold(retro.title), {}, { fontSize: 52, w: 1200 }))
      retroEls.push(e.makeText(0, 78, coloured(retro.subtitle, '#6b7280'), {}, { fontSize: 26, w: 1200 }))
      const RCOL = 520
      const ballot = []
      retro.columns.forEach((column, i) => {
        const x = i * RCOL
        const frame = e.makeFrame(x, 170, RCOL - 40, 700, '', {}, { fill: '#ffffff' })
        retroEls.push(frame)
        const heading = e.makeText(x + 24, 190, bold(column.name), { parent: frame.id }, { fontSize: 32, w: RCOL - 88 })
        retroEls.push(heading)
        column.notes.forEach(([note, votes], n) => {
          const sx = x + 24 + (n % 2) * 220
          const sy = 256 + Math.floor(n / 2) * 200
          const sticky = e.makeSticky(sx, sy, { parent: frame.id }, { color: e.STICKY_COLORS[column.sticky], text: note, size: 190 })
          sticky.fontSize = 24
          retroEls.push(sticky)
          for (let v = 0; v < votes; v++) ballot.push(sticky.id)
        })
      })
      // Hand the votes out in turn, at most four per person.
      const votes = {}
      ballot.forEach((id, i) => {
        const who = retro.voters[i % retro.voters.length]
        votes[who] ??= []
        votes[who].push(id)
      })
      const voting = { id: 'vretro', votesPerPerson: 4, anonymous: false, status: 'closed', title: 'What do we change first?' }
      const retroSnap = snapshotOf(retroEls, { props: { voting }, votes })

      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('weldboard:preview', 1)
        req.onupgradeneeded = () => {
          req.result.createObjectStore('meta', { keyPath: 'id' })
          req.result.createObjectStore('snapshots')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['meta', 'snapshots'], 'readwrite')
        for (const [id, name, updated, created] of rows) {
          tx.objectStore('meta').put({ id, name, createdAt: Date.parse(created), updatedAt: Date.parse(updated), canEdit: true })
        }
        tx.objectStore('snapshots').put(planSnap, planId)
        tx.objectStore('snapshots').put(retroSnap, retroId)
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { engineUrl: ENGINE, plan: PLAN, retro: RETRO, planId: PLAN_ID, retroId: RETRO_ID, rows: boards },
  )
}

/** Opens a seeded board and waits for its canvas. */
async function openBoard(page, id, name) {
  await seedBoards(page)
  await page.goto(page.url().replace(/\/weldboard\/?$/, `/weldboard/${id}`), { waitUntil: 'load' })
  await page.waitForSelector('canvas', { timeout: 60_000 })
  await page.getByText(name).first().waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForTimeout(1200)
}

/** Folds the module sidebar, so the board has the width. */
async function foldSidebar(page) {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(500)
}

/** Fits the board in view: a click on empty canvas at (x, y) gives the editor the keyboard, Shift+1 fits. */
async function fitBoard(page, x, y) {
  await page.mouse.click(x, y)
  await page.keyboard.press('Shift+1')
  await page.waitForTimeout(400)
}

/** Parks the pointer on the app rail's empty foot, where it shows no hover. */
const restMouse = (page) => page.mouse.move(26, 780)

export default [
  appShot('weldboard', 1, 'The Cargo C3 launch plan on a board: four phases with sticky notes, milestone cards and arrows', '/weldboard', HOME, {
    steps: async (page) => {
      await openBoard(page, PLAN_ID, 'Cargo C3 launch plan')
      await foldSidebar(page)
      // Fit the board again, now that the canvas is wider.
      await fitBoard(page, 1240, 785)
      await restMouse(page)
    },
    settle: 1200,
  }),
  appShot('weldboard', 2, 'A retrospective board after a vote, with the most voted notes listed beside it', '/weldboard', HOME, {
    steps: async (page) => {
      await openBoard(page, RETRO_ID, 'Autumn dealer days: retro')
      await foldSidebar(page)
      await page.getByRole('button', { name: /Facilitate/ }).first().click()
      await page.waitForTimeout(600)
      await fitBoard(page, 960, 785)
      await restMouse(page)
    },
    settle: 1200,
  }),
  appShot('weldboard', 3, "Velvoort's boards in one list, newest first", '/weldboard', HOME, {
    steps: async (page) => {
      await seedBoards(page)
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector('text=Cargo C3 launch plan', { timeout: 60_000 })
      await page.getByText(NOTE).evaluate((el) => (el.style.visibility = 'hidden')).catch(() => {})
      await restMouse(page)
    },
  }),
]

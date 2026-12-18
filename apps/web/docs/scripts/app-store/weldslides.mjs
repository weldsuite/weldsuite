// WeldSlides' App Store images: Velvoort's Cargo C3 dealer presentation in the
// editor, and the list of the company's decks. The preview keeps decks in the
// browser (IndexedDB `weldslides:preview`), so the decks are written there: the
// list as plain entries, the Cargo C3 deck built in the page by the slides
// engine (a built-in template with Velvoort's text, a chart and a table).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appShot, daysAgo, hoursAgo, minutesAgo } from './shot.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** The slides engine's source, as the dev server serves it (`/@fs/<path>`). */
const ENGINE = `/@fs${encodeURI(path.resolve(__dirname, '../../../../../packages/core/slides-engine/src/index.ts'))}`

const HOME = 'text=Start a new presentation'
const NOTE = 'This preview keeps presentations in your browser.'
const DECK_ID = 'vvcargoc3dealers'
const DECK_NAME = 'Cargo C3 dealer launch'

/** The list: [name, updated, created]. The Cargo C3 deck is the first. */
const decks = [
  [DECK_NAME, minutesAgo(12), daysAgo(9)],
  ['Spring dealer roadshow: test-ride days', hoursAgo(3), daysAgo(16)],
  ['Q4 2026 results for the team', hoursAgo(27), daysAgo(6)],
  ['Velvoort Ride app 3.0: what is new', daysAgo(2), daysAgo(20)],
  ['Fleet offer: Greenline Logistics', daysAgo(3), daysAgo(11)],
  ['Webshop checkout revamp: findings', daysAgo(5), daysAgo(23)],
  ['Service technician training: E21 and E30', daysAgo(8), daysAgo(41)],
  ['Board meeting December 2026', daysAgo(10), daysAgo(14)],
  ['Eurobike 2026 stand recap', daysAgo(24), daysAgo(80)],
]

/** The Cargo C3 deck: the Product launch template's slides, in Velvoort's words and colours. */
const DECK = {
  template: 'productLaunch',
  brand: { colors: { accent1: '2DD4BF', accent2: 'FBBF24', hlink: '2DD4BF', folHlink: 'FBBF24' }, fonts: { heading: 'Inter', body: 'Inter' } },
  texts: {
    title: 'Velvoort Cargo C3',
    subtitle: 'Dealer launch · Spring dealer days, March 2027',
    whyTitle: 'Why a new cargo bike',
    whyBody: [
      'Cargo C2 sold out twice in 2026: 1,240 bikes',
      'Families ask for room for three children',
      'Fleet customers want more range per charge',
      'Dealers ask for a belt drive: less time in the workshop',
    ].join('\n'),
    featuresTitle: "What's new on the C3",
    featuresBody: ['Box 10 cm longer, 120 kg load', '750 Wh battery, up to 140 km', 'Belt drive and stepless hub'].join('\n'),
    featuresRight: ['Hydraulic disc brakes, 4 pistons', 'Rain cover and bench included', '10-year frame warranty'].join('\n'),
    availabilityTitle: 'Availability',
    availabilityBody: [
      'Pre-orders open 1 February 2027',
      'First deliveries to dealers in week 11',
      'A test bike at every roadshow stop',
      'Launch kit: banners, photos, demo battery',
    ].join('\n'),
  },
  /** Key figures on the title slide. */
  figures: [
    ['750 Wh', 'battery'],
    ['140 km', 'range'],
    ['120 kg', 'load in the box'],
  ],
  notes: {
    0:'Welcome everyone. Today: why we built the C3, what is new, prices and when you get your first bikes.',
  },
  /** Extra slides after the template's: [index to insert after, slide]. */
  chart: {
    after: 2,
    title: 'Cargo pre-orders by country',
    rows: [
      ['Country', 'Cargo C2 (2026)', 'Cargo C3 pre-orders'],
      ['Netherlands', 412, 538],
      ['Germany', 286, 351],
      ['Belgium', 154, 203],
      ['Denmark', 118, 162],
      ['Sweden', 96, 131],
      ['France', 74, 112],
      ['Austria', 48, 70],
    ],
    notes: 'Pre-orders from the dealer portal up to this morning. The Nordics grow fastest.',
  },
  table: {
    after: 3,
    title: 'Range and dealer prices',
    rows: [
      ['Model', 'Battery', 'Range', 'Retail price', 'Dealer price'],
      ['Cargo C2', '625 Wh', '110 km', '€4,890', '€3,520'],
      ['Cargo C3', '750 Wh', '140 km', '€5,690', '€4,100'],
      ['Cargo C3 Family', '750 Wh', '140 km', '€6,190', '€4,460'],
      ['Cargo C3 Fleet', '2 × 750 Wh', '260 km', '€6,490', '€4,670'],
    ],
    notes: 'Dealer prices exclude VAT. Fleet orders of 10 or more go through Joris.',
  },
}

/** Builds the deck with the slides engine in the page and writes it, and the list, into the preview's IndexedDB. */
async function seedDecks(page) {
  await page.evaluate(
    async ({ engineUrl, deck, deckId, rows }) => {
      const e = await import(engineUrl)
      const p = e.templatePresentation(deck.template, { texts: deck.texts, name: 'Velvoort', brandKit: deck.brand })
      const slideAt = (i) => p.slides()[i]
      const setNotes = (slide, text) => {
        const op = e.setStoryText(p, e.notesStoryId(slide.id), text)
        if (!e.isNoop(op)) e.applyOp(p, op)
      }
      // A chart slide and a table slide (spec slides on the deck's own layouts).
      const chartAfter = slideAt(deck.chart.after).id
      const added = e.applySpec(p, { slides: [{ layout: 'titleOnly', title: deck.chart.title, notes: deck.chart.notes }] }, { after: chartAfter })
      e.applyOp(p, added.op)
      const chartSlide = added.slides[0]
      const { width, height } = p.props
      const titleEl = p.elements(chartSlide).find((el) => el.placeholder && ['title', 'ctrTitle'].includes(el.placeholder.type))
      const top = titleEl ? titleEl.y + titleEl.h + 8 : height * 0.2
      const chart = e.chartFromData('column', deck.chart.rows, { legend: 'bottom', colors: ['#64748B', '#2DD4BF'] })
      const inserted = e.insertElements(p, chartSlide, [{ type: 'chart', x: width * 0.08, y: top, w: width * 0.84, h: height * 0.92 - top, chart }])
      e.applyOp(p, inserted.op)
      const tableAfter = slideAt(deck.table.after).id
      const tableSpec = e.applySpec(p, { slides: [{ layout: 'titleOnly', title: deck.table.title, table: { rows: deck.table.rows }, notes: deck.table.notes }] }, { after: tableAfter })
      // Dark text in the table: its cells take the theme's light accent, and the deck's text is light.
      const tableText = Object.values(tableSpec.op.text ?? {}).find((c) => c.stories)
      for (const [key, story] of Object.entries(tableText?.stories ?? {})) {
        const header = tableText.tables && Object.values(tableText.tables).some((t) => t.rows.some((r) => r.header && key.includes(`:${r.id}:`)))
        const length = story.text.length
        story.runs = [[length, header ? { bold: true, color: '#0B0D17' } : { color: '#0B0D17' }]]
      }
      e.applyOp(p, tableSpec.op)
      for (const [i, text] of Object.entries(deck.notes)) setNotes(slideAt(Number(i)), text)

      // The title slide: a "new" tag above the title, three key figures under it, a footer.
      const cover = slideAt(0)
      const ph = (types) => p.elements(cover.id).find((el) => el.placeholder && types.includes(el.placeholder.type))
      const coverTitle = ph(['ctrTitle', 'title'])
      const coverSub = ph(['subTitle'])
      const none = { fill: { type: 'none' } }
      const centred = (text, runs) => ({ text, runs, paras: [...text].flatMap((ch, i) => (ch === '\n' ? [[i, { align: 'center' }]] : [])).concat([[text.length, { align: 'center' }]]) })
      // Title and subtitle a little higher, so the figures fit under them.
      e.applyOp(p, { type: 'set', id: coverTitle.id, patch: { y: 118, h: 112, anchor: 'bottom' } })
      e.applyOp(p, { type: 'set', id: coverSub.id, patch: { y: 236, h: 44, anchor: 'top' } })
      const tagW = 150
      const tiles = deck.figures.map(([value, label], i) => {
        const w = 184
        const gap = 24
        const x = (width - (deck.figures.length * w + (deck.figures.length - 1) * gap)) / 2 + i * (w + gap)
        const text = `${value}\n${label}`
        return {
          type: 'shape', geometry: 'roundRect', adjust: { adj: 12000 }, x, y: 318, w, h: 86,
          fill: { type: 'solid', color: { scheme: 'dk2' } }, line: none, anchor: 'middle',
          text: centred(text, [[value.length + 1, { size: 26, bold: true, color: '#2DD4BF' }], [label.length, { size: 13, color: '#CBD5E1' }]]),
        }
      })
      const footer = (text, x, align) => ({
        type: 'shape', textBox: true, x, y: height - 44, w: 300, h: 24, line: none,
        text: { text, runs: [[text.length, { size: 11, color: '#94A3B8' }]], paras: [[text.length, { align }]] },
      })
      const decorations = e.insertElements(p, cover.id, [
        {
          type: 'shape', geometry: 'roundRect', adjust: { adj: 50000 }, x: (width - tagW) / 2, y: 104, w: tagW, h: 28,
          fill: { type: 'solid', color: { scheme: 'accent1' } }, line: none, anchor: 'middle',
          text: centred('NEW FOR 2027', [[12, { size: 12, bold: true, color: '#0B0D17', spacing: 1 }]]),
        },
        ...tiles,
        footer('Velvoort Cycles · Utrecht', 40, 'left'),
        footer('velvoort.eu', width - 340, 'right'),
      ])
      e.applyOp(p, decorations.op)
      const snapshot = p.toSnapshot()

      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('weldslides:preview', 1)
        req.onupgradeneeded = () => {
          req.result.createObjectStore('meta', { keyPath: 'id' })
          req.result.createObjectStore('snapshots')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['meta', 'snapshots'], 'readwrite')
        rows.forEach(([name, updated, created], i) => {
          const id = i === 0 ? deckId : `vvdeck${String(i).padStart(2, '0')}`
          tx.objectStore('meta').put({ id, name, createdAt: Date.parse(created), updatedAt: Date.parse(updated), canEdit: true })
          if (i === 0) tx.objectStore('snapshots').put(snapshot, id)
        })
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { engineUrl: ENGINE, deck: DECK, deckId: DECK_ID, rows: decks },
  )
}

/** Opens the Cargo C3 deck and waits for the editor. */
async function openDeck(page) {
  await seedDecks(page)
  await page.goto(page.url().replace(/\/weldslides\/?$/, `/weldslides/${DECK_ID}`), { waitUntil: 'load' })
  await page.waitForSelector('text=Velvoort Cargo C3', { timeout: 60_000 })
  await page.waitForTimeout(1500)
}

/** Parks the pointer on the empty part of the module sidebar, away from rows and buttons. */
const restMouse = (page) => page.mouse.move(150, 700)

/** Gives the slide the room: the module sidebar folded, the side panel closed. */
async function roomForTheSlide(page) {
  await page.locator('[data-sidebar="trigger"]').first().click()
  const close = page.getByRole('button', { name: 'Close panel' })
  if (await close.isVisible().catch(() => false)) await close.click()
  await page.waitForTimeout(600)
}

/** Selects slide `n` (1-based) in the filmstrip. */
const showSlide = (page, n) => page.locator('[data-slot="filmstrip"] [role="option"]').nth(n - 1).click()

export default [
  appShot('weldslides', 1, 'The Cargo C3 dealer presentation open in the editor, with its slides down the side', '/weldslides', HOME, {
    steps: async (page) => {
      await openDeck(page)
      await roomForTheSlide(page)
      await restMouse(page)
    },
    settle: 1500,
  }),
  appShot('weldslides', 2, "Velvoort's presentations in one list, newest first", '/weldslides', HOME, {
    steps: async (page) => {
      await seedDecks(page)
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector(`text=${DECK_NAME}`, { timeout: 60_000 })
      await page.getByText(NOTE).evaluate((el) => (el.style.visibility = 'hidden')).catch(() => {})
      await restMouse(page)
    },
  }),
  appShot('weldslides', 3, 'A slide with a column chart of Cargo pre-orders by country', '/weldslides', HOME, {
    steps: async (page) => {
      await openDeck(page)
      await roomForTheSlide(page)
      await showSlide(page, 4)
      await restMouse(page)
    },
    settle: 1500,
  }),
]

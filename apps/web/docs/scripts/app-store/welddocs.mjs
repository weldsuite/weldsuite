// WeldDocs' App Store images: Velvoort's Cargo C3 launch plan open in the
// editor, the 2027 dealer agreement with suggested changes beside it, and the
// list of the company's documents. The preview keeps documents in the browser
// (IndexedDB `welddocs:preview`), so the documents are written there: the list
// as plain entries, the two open ones built in the page by the docs engine.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appShot, daysAgo, daysFromNow, hoursAgo, minutesAgo } from './shot.mjs'
import { member } from './company.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** The docs engine's source, as the dev server serves it (`/@fs/<path>`). */
const ENGINE = `/@fs${encodeURI(path.resolve(__dirname, '../../../../../packages/core/docs-engine/src/index.ts'))}`

const HOME = 'text=Start a new document'
const NOTE = 'This preview keeps documents in your browser.'
const PLAN_ID = 'vvcargoc3plan'
const AGREEMENT_ID = 'vvdealeragree27'

/** "7 February". */
const longDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

/** The list: [id, name, updated, created]. */
const docs = [
  [PLAN_ID, 'Cargo C3 launch plan', minutesAgo(9), daysAgo(38)],
  [AGREEMENT_ID, 'Dealer agreement 2027 (draft)', hoursAgo(2), daysAgo(11)],
  ['vvdoc03', 'Spring dealer roadshow: briefing for dealers', hoursAgo(20), daysAgo(6)],
  ['vvdoc04', 'Press release: Velvoort Cargo C3', daysAgo(1), daysAgo(4)],
  ['vvdoc05', 'Ride app 3.0: release notes', daysAgo(3), daysAgo(15)],
  ['vvdoc06', 'Service manual: display errors E07, E21 and E30', daysAgo(6), daysAgo(120)],
  ['vvdoc07', 'Fleet offer for Greenline Logistics', daysAgo(9), daysAgo(13)],
  ['vvdoc08', 'Minutes: board meeting December', daysAgo(12), daysAgo(12)],
  ['vvdoc09', 'Onboarding guide for new staff', daysAgo(25), daysAgo(210)],
]

const chloe = member('usr_chloe')

/** The launch plan: headings, a milestone table, lists. */
const planHtml = `<!doctype html><html><body>
<h1>Cargo C3 launch plan</h1>
<p>Owner: <strong>${chloe.name}</strong>, ${chloe.title} · For the launch team and the dealer account managers</p>
<h2>What we are launching</h2>
<p>The Cargo C3 takes over from the Cargo C2 as our main cargo bike. The box is 10 cm longer, the new 750 Wh battery sits under the box, and a full charge lasts about 140 km. We show it to dealers at the spring dealer days in March and open pre-orders on velvoort.eu in the same week.</p>
<h2>Milestones</h2>
<table>
<tr><th>Milestone</th><th>Owner</th><th>Date</th><th>Status</th></tr>
<tr><td>Prototype signed off</td><td>Chloé Dubois</td><td>${longDate(daysAgo(18))}</td><td>Done</td></tr>
<tr><td>Lab report, EN 17860</td><td>Lukas Brandt</td><td>${longDate(daysFromNow(9))}</td><td>In progress</td></tr>
<tr><td>First 300 bikes built</td><td>Pieter Hoekstra</td><td>${longDate(daysFromNow(52))}</td><td>Planned</td></tr>
<tr><td>Dealer price list 2027</td><td>Joris van Dam</td><td>${longDate(daysFromNow(59))}</td><td>Planned</td></tr>
<tr><td>Spring dealer days</td><td>Joris van Dam</td><td>${longDate(daysFromNow(84))}</td><td>Planned</td></tr>
</table>
<h2>Prices</h2>
<ul>
<li>Cargo C3: <strong>€5,690</strong> including VAT</li>
<li>Cargo C3 Family, with rain canopy and second child seat: <strong>€6,190</strong></li>
<li>Cargo C3 Fleet, with two batteries: <strong>€6,490</strong></li>
</ul>
<h2>Open questions</h2>
<ol>
<li>Do we keep selling the Cargo C2 until the last 37 bikes are gone?</li>
<li>Which three dealers get the first demo bikes in February?</li>
</ol>
</body></html>`

/** The dealer agreement, and the changes three people suggested in it (below). */
const agreementHtml = `<!doctype html><html><body>
<h1>Dealer agreement 2027</h1>
<p>Between <strong>Velvoort Cycles B.V.</strong>, Kanaalweg 48, 3526 KM Utrecht, and the dealer named in the order form. This draft is for the spring dealer days.</p>
<h2>1. Range and stock</h2>
<p>The dealer keeps at least two bikes from the Velvoort range in the shop, one of them a cargo bike. From March 2027 that includes the Cargo C3.</p>
<h2>2. Prices and margin</h2>
<p>Velvoort sells to the dealer at the prices in the 2027 dealer price list. The dealer margin is 28% of the retail price.</p>
<table>
<tr><th>Model</th><th>Retail price</th><th>Dealer price</th></tr>
<tr><td>Cargo C3</td><td>€5,690</td><td>€4,100</td></tr>
<tr><td>Cargo C3 Family</td><td>€6,190</td><td>€4,460</td></tr>
<tr><td>Cargo C3 Fleet</td><td>€6,490</td><td>€4,670</td></tr>
</table>
<h2>3. Payment</h2>
<p>The dealer pays each invoice within 30 days of delivery. Orders above €25,000 may be paid in two parts.</p>
<h2>4. Service and warranty</h2>
<p>The dealer does the first service of every bike it sells. Warranty claims go through the dealer portal within 14 days of the repair.</p>
</body></html>`

const reviewer = (id) => ({ id, name: member(id).name })

/** Suggested changes, each by a team member: `insert` text after `after`, or `remove` text. */
const suggestions = [
  { who: 'usr_joris', after: 'one of them a cargo bike. From March 2027 that includes the Cargo C3.', insert: ' Dealers on the spring roadshow get one demo Cargo C3 at the dealer price.' },
  { who: 'usr_femke', remove: ' Orders above €25,000 may be paid in two parts.' },
  { who: 'usr_pieter', after: 'The dealer margin is 28% of the retail price.', insert: " Prices include delivery to the dealer's shop." },
].map((s) => ({ ...s, author: reviewer(s.who) }))

/** Builds the two documents with the docs engine in the page and writes them, and the list, into the preview's IndexedDB. */
async function seedDocs(page) {
  await page.evaluate(
    async ({ engineUrl, planHtml, agreementHtml, suggestions, planId, agreementId, rows }) => {
      const e = await import(engineUrl)
      const fromHtml = (html) => {
        const doc = e.DocModel.create()
        e.applyOp(doc, e.insertFragment(doc, e.caretAt(e.BODY, 0), e.fromHtml(html)).op)
        // The empty paragraph a new document starts with stays at the end; drop it.
        const body = doc.body
        if (body.length >= 2 && body.text(body.length - 2) === '\n\n') e.applyOp(doc, { type: 'delete', story: e.BODY, from: body.length - 2, to: body.length - 1 })
        return doc
      }
      const plan = fromHtml(planHtml)

      const agreement = fromHtml(agreementHtml)
      const find = (text) => {
        const all = agreement.body.text(0, agreement.body.length)
        const at = all.indexOf(text)
        if (at < 0) throw new Error(`Not in the agreement: ${text}`)
        return at
      }
      let minute = 0
      for (const s of suggestions) {
        minute += 17
        const now = Date.now() - (90 - minute) * 60_000
        if (s.remove) {
          const from = find(s.remove)
          const del = e.suggestDelete(agreement, { story: e.BODY, anchor: from, head: from + s.remove.length }, s.author, 1, undefined, now)
          e.applyOp(agreement, del.op)
        } else {
          const at = find(s.after) + s.after.length
          const ins = e.suggestText(agreement, e.caretAt(e.BODY, at), s.insert, s.author, null, undefined, now)
          e.applyOp(agreement, ins.op)
        }
      }

      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('welddocs:preview', 1)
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
        tx.objectStore('snapshots').put(plan.toSnapshot(), planId)
        tx.objectStore('snapshots').put(agreement.toSnapshot(), agreementId)
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { engineUrl: ENGINE, planHtml, agreementHtml, suggestions, planId: PLAN_ID, agreementId: AGREEMENT_ID, rows: docs },
  )
}

/** Opens a seeded document and waits for its text. */
async function openDoc(page, id, text) {
  await seedDocs(page)
  await page.goto(page.url().replace(/\/welddocs\/?$/, `/welddocs/${id}`), { waitUntil: 'load' })
  await page.getByText(text).first().waitFor({ state: 'visible', timeout: 60_000 }).catch(() => {})
  await page.waitForTimeout(2000)
}

/** Folds the module sidebar, so the page has the width. */
async function foldSidebar(page) {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(500)
}

/** Parks the pointer on the app rail's empty foot, where it shows no hover. */
const restMouse = (page) => page.mouse.move(26, 780)

export default [
  appShot('welddocs', 1, 'The Cargo C3 launch plan open in the editor, with headings, a milestone table and lists', '/welddocs', HOME, {
    steps: async (page) => {
      await openDoc(page, PLAN_ID, 'Cargo C3 launch plan')
      await foldSidebar(page)
      await restMouse(page)
    },
    settle: 1500,
  }),
  appShot('welddocs', 2, 'The 2027 dealer agreement with suggested changes, listed beside the text to accept or reject', '/welddocs', HOME, {
    steps: async (page) => {
      await openDoc(page, AGREEMENT_ID, 'Dealer agreement 2027')
      await foldSidebar(page)
      // Scroll the clauses up, so every suggestion and its card are in view.
      await page.mouse.move(700, 500)
      await page.mouse.wheel(0, 190)
      await page.waitForTimeout(800)
      await restMouse(page)
    },
    settle: 1500,
  }),
  appShot('welddocs', 3, "Velvoort's documents in one list, newest first", '/welddocs', HOME, {
    steps: async (page) => {
      await seedDocs(page)
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector('text=Cargo C3 launch plan', { timeout: 60_000 })
      await page.getByText(NOTE).evaluate((el) => (el.style.visibility = 'hidden')).catch(() => {})
      await restMouse(page)
    },
  }),
]

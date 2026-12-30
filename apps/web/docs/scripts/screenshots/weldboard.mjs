// WeldBoard: the board list (weldboard/index.md) and the editor (weldboard/draw-on-a-board.md).
// The preview mirror keeps boards in the browser (IndexedDB `weldboard:preview`), so
// the list is seeded there and a board is started from a template, the way a person would.
import { daysAgo, hoursAgo, moduleShot } from './shot.mjs'

const FRAME = '[data-video-frame]'
const home = 'text=Start a new board'
export const NOTE = 'This preview keeps boards in your browser.'

/** Boards the list shows: name, last updated, created. */
export const boards = [
  ['Sprint 24 retrospective', hoursAgo(2), daysAgo(3)],
  ['Website relaunch: user flow', hoursAgo(26), daysAgo(18)],
  ['Spring campaign brainstorm', daysAgo(2), daysAgo(9)],
  ['Customer onboarding journey', daysAgo(4), daysAgo(31)],
  ['Product roadmap 2027', daysAgo(6), daysAgo(44)],
  ['Team offsite planning', daysAgo(9), daysAgo(12)],
  ['Checkout flowchart', daysAgo(12), daysAgo(27)],
  ['Brand workshop', daysAgo(16), daysAgo(20)],
  ['Support process mind map', daysAgo(21), daysAgo(60)],
]

/**
 * Writes files into a preview mirror's IndexedDB (`<app>:preview`, as WeldBoard,
 * WeldDocs and WeldSheets keep them there) and reloads the list.
 * `rows` are [name, updated, created] (ISO times). Also used by welddocs.mjs and weldsheets.mjs.
 */
export async function seedLocalFiles(page, dbName, idPrefix, rows) {
  await page.evaluate(
    async ({ dbName, idPrefix, rows }) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1)
        req.onupgradeneeded = () => {
          req.result.createObjectStore('meta', { keyPath: 'id' })
          req.result.createObjectStore('snapshots')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['meta'], 'readwrite')
        rows.forEach(([name, updated, created], i) =>
          tx.objectStore('meta').put({ id: `${idPrefix}help${String(i).padStart(2, '0')}`, name, createdAt: Date.parse(created), updatedAt: Date.parse(updated), canEdit: true }),
        )
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { dbName, idPrefix, rows },
  )
  await page.reload({ waitUntil: 'load' })
  await page.waitForSelector(`text=${rows[0][0]}`, { timeout: 60_000 })
}

/** Hides a preview-only note (such as "This preview keeps boards in your browser."), which the module itself lacks. */
export async function hidePreviewNote(page, text) {
  await page.getByText(text).evaluate((el) => (el.style.visibility = 'hidden')).catch(() => {})
}

/** Starts a board from a template on the home page and waits for the editor. */
async function startBoard(page, template) {
  await page.getByRole('button', { name: template, exact: true }).first().click()
  await page.waitForURL(/\/preview\/weldboard\/brd_/, { timeout: 60_000 })
  await page.waitForSelector('canvas', { timeout: 60_000 })
  await page.waitForTimeout(1500)
}

/** Types into an item on the board: double-click it, type, leave the text with Escape. */
async function typeAt(page, x, y, text, { replace = false } = {}) {
  await page.mouse.dblclick(x, y)
  await page.waitForTimeout(300)
  if (replace) await page.keyboard.press('Control+A')
  await page.keyboard.type(text)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
}

/** The Brainstorm template's sticky notes (centres at the default 1480x960 view), filled in. */
const ideas = [
  [640, 375, 'Customer stories on video'],
  [878, 300, 'Early-bird discount for members'],
  [1117, 375, 'Partner with local cafés'],
  [540, 557, 'Newsletter series in March'],
  [1216, 557, 'Pop-up shop weekend'],
  [640, 740, 'Refresh the product photos'],
  [878, 815, 'Referral bonus'],
  [1117, 740, 'Spring colour edition'],
]

export default [
  moduleShot('weldboard-home.png', '/weldboard', home, {
    selector: FRAME,
    steps: async (page) => {
      await seedLocalFiles(page, 'weldboard:preview', 'brd_', boards)
      await hidePreviewNote(page, NOTE)
      await page.mouse.move(1300, 900)
    },
  }),
  moduleShot('weldboard-editor.png', '/weldboard', home, {
    selector: FRAME,
    steps: async (page) => {
      await startBoard(page, 'Brainstorm')
      // Rename the board in the header.
      await page.getByRole('heading', { name: 'Brainstorm' }).or(page.getByText('Brainstorm', { exact: true }).last()).first().click()
      await page.keyboard.press('Control+A')
      await page.keyboard.type('Spring campaign brainstorm')
      await page.keyboard.press('Enter')
      await typeAt(page, 878, 557, 'Spring campaign', { replace: true })
      for (const [x, y, text] of ideas) await typeAt(page, x, y, text)
      // Select one note, so its style toolbar shows.
      await page.mouse.click(1350, 250)
      await page.waitForTimeout(300)
      await page.mouse.click(1117, 375)
      await page.waitForTimeout(600)
    },
  }),
]

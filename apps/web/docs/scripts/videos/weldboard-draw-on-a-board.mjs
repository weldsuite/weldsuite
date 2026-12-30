/**
 * Support video: "How to draw on a board" (WeldBoard).
 * Embedded in src/content/weldboard/draw-on-a-board.md.
 */
import { mockApi } from '../mock-api.mjs'
import { boards, NOTE } from '../screenshots/weldboard.mjs'
import { localFiles, preloadEditor } from './local-files-fixtures.mjs'

async function mockRoutes(page, env) {
  await localFiles(page, { app: 'weldboard', idPrefix: 'brd_', rows: boards, note: NOTE })
  await mockApi(page, new URL(env.platformBase).origin, [])
}

/** Where the three items go, in the app: the middle of each. */
const FIRST = { x: 470, y: 350 }
const SECOND = { x: 800, y: 350 }
const THIRD = { x: 1130, y: 350 }

/**
 * Double-clicks an item and types in it. A new sticky note is open for typing
 * already, but the click that places it moves the focus off the board, so what
 * is typed right after it is lost. The double-click works for every item.
 */
async function typeIn(d, page, at, text) {
  await d.glide(at)
  await page.mouse.dblclick(at.x, at.y)
  await page.waitForFunction(() => document.activeElement?.matches('[data-board-input]'), undefined, { timeout: 5000 })
  // Off the item, so the cursor doesn't cover the text.
  await d.glide({ x: at.x + 40, y: at.y + 125 })
  await d.write(text)
}

/** Clicks the board with the tool that is picked, and waits so a double-click after it is one of its own. */
async function place(d, page, at) {
  await d.glide(at)
  await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(700)
}

/** Drags with the connector from one item to the next. */
async function connect(d, page, from, to) {
  await d.glide(from)
  await page.mouse.down()
  await d.glide(to, { durationMs: 900 })
  await page.mouse.up()
  await d.pause(400)
}

async function run(d, page) {
  await d.caption('Click **New board**')
  await preloadEditor(page, 'weldboard')
  await d.click(page.getByRole('button', { name: 'New board', exact: true }))
  const tools = page.getByRole('toolbar', { name: 'Tools' })
  await tools.waitFor({ state: 'visible' })
  await d.pause(500)

  await d.caption('Pick **Sticky note** and click on the board')
  await d.click(tools.getByRole('button', { name: 'Sticky note' }))
  await place(d, page, FIRST)

  await d.caption('Double-click the note and type')
  await typeIn(d, page, FIRST, 'Customer asks for a quote')

  await d.caption('Add another one the same way')
  await d.click(tools.getByRole('button', { name: 'Sticky note' }))
  await place(d, page, SECOND)
  await typeIn(d, page, SECOND, 'We visit and measure')

  await d.caption('Pick **Shape** and choose one')
  await d.click(tools.getByRole('button', { name: 'Shape' }))
  await d.click(page.getByRole('button', { name: 'Circle' }))

  await d.caption('Click on the board to place it. Double-click it to type')
  await place(d, page, THIRD)
  await typeIn(d, page, THIRD, 'Quote sent')

  await d.caption('Pick **Connector** and drag from one item to the next')
  await d.click(tools.getByRole('button', { name: 'Connector' }))
  await connect(d, page, { x: FIRST.x + 85, y: FIRST.y }, { x: SECOND.x - 85, y: SECOND.y })
  await d.click(tools.getByRole('button', { name: 'Connector' }))
  await connect(d, page, { x: SECOND.x + 85, y: SECOND.y }, { x: THIRD.x - 48, y: THIRD.y })

  await d.caption('The lines stay attached when you move an item')
  await d.glide({ x: SECOND.x, y: SECOND.y + 60 })
  await page.mouse.down()
  await d.glide({ x: SECOND.x, y: SECOND.y + 190 }, { durationMs: 1200 })
  await page.mouse.up()
  await d.pause(300)
  // Click beside the items, so none is selected on the last picture.
  await d.glide({ x: 1130, y: 640 })
  await page.mouse.click(d.at.x, d.at.y)
  await d.pause(1200)
}

export default {
  name: 'weldboard-draw-on-a-board',
  app: 'weldboard',
  url: (env) => `${env.platformBase}/preview/weldboard`,
  readySelector: `text=${boards[2][0]}`,
  intro: { title: 'How to draw on a board', subtitle: 'Sticky notes, shapes and arrows in WeldBoard' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

/**
 * Support video: "How to add up numbers" (WeldSheets).
 * Embedded in src/content/weldsheets/cells-and-formulas.md.
 */
import { mockApi } from '../mock-api.mjs'
import { NOTE, sheets } from '../screenshots/weldsheets.mjs'
import { localFiles, preloadEditor } from './local-files-fixtures.mjs'

const ROWS = [
  ['Cost', 'Per month'],
  ['Office rent', '1250'],
  ['Internet', '85'],
  ['Cleaning', '160'],
  ['Insurance', '140'],
]

/** The grid is drawn on a canvas: the middle of a cell in column B, by row number. */
const cellB = (row) => ({ x: 516, y: 229.5 + 21 * (row - 1) })

async function mockRoutes(page, env) {
  await localFiles(page, { app: 'weldsheets', idPrefix: 'sh', rows: sheets, note: NOTE })
  await mockApi(page, new URL(env.platformBase).origin, [])
}

/** Drags over the cells of column B from one row to another. */
async function dragB(d, page, from, to) {
  await d.glide(cellB(from))
  await page.mouse.down()
  await d.glide(cellB(to), { durationMs: 900 })
  await page.mouse.up()
  await d.pause(400)
}

async function run(d, page) {
  await d.caption('Click **Blank spreadsheet**')
  await preloadEditor(page, 'weldsheets')
  await d.click(page.getByRole('button', { name: 'Blank spreadsheet' }).first())
  await page.getByRole('button', { name: 'Format as currency' }).first().waitFor({ state: 'visible' })
  await d.glide({ x: 760, y: 420 })

  await d.caption('Type in a cell. Tab goes to the right, Enter to the next row')
  for (const [item, amount] of ROWS) {
    await d.write(item)
    await page.keyboard.press('Tab')
    await d.write(amount)
    await page.keyboard.press('Enter')
  }
  await d.write('Total')
  await page.keyboard.press('Tab')

  await d.caption('For the total, type **=SUM(**')
  await d.write('=SUM(')

  await d.caption('Drag over the amounts, then press Enter')
  await dragB(d, page, 2, 5)
  await page.keyboard.press('Enter')
  await d.pause(700)

  await d.caption('Select the amounts and click **Format as currency**')
  await dragB(d, page, 2, 6)
  await d.click(page.getByRole('button', { name: 'Format as currency' }).first())
  await d.pause(500)

  await d.caption('Change an amount and the total changes with it')
  await d.glide(cellB(4))
  await page.mouse.click(d.at.x, d.at.y)
  await d.write('200')
  await page.keyboard.press('Enter')
  await d.glide({ x: 640, y: cellB(6).y + 6 })
  await d.pause(1500)
}

export default {
  name: 'weldsheets-cells-and-formulas',
  app: 'weldsheets',
  url: (env) => `${env.platformBase}/preview/weldsheets`,
  readySelector: `text=${sheets[2][0]}`,
  intro: { title: 'How to add up numbers', subtitle: 'Enter amounts and total them with a formula in WeldSheets' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

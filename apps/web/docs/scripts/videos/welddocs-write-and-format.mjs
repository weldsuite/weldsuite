/**
 * Support video: "How to write a document" (WeldDocs).
 * Embedded in src/content/welddocs/write-and-format.md.
 */
import { mockApi } from '../mock-api.mjs'
import { docs, NOTE } from '../screenshots/welddocs.mjs'
import { localFiles, preloadEditor } from './local-files-fixtures.mjs'

const HEADING = 'Team day in the studio'
const TEXT = 'We meet on Friday at 10:00 and finish with dinner in town. Please bring:'
const LIST = ['Your laptop', 'Two ideas for the new website', 'A photo of your best work']

async function mockRoutes(page, env) {
  await localFiles(page, { app: 'welddocs', idPrefix: 'doc', rows: docs, note: NOTE })
  await mockApi(page, new URL(env.platformBase).origin, [])
}

async function run(d, page) {
  await d.caption('Click **Blank document**')
  await preloadEditor(page, 'welddocs')
  await d.click(page.getByRole('button', { name: 'Blank document' }).first())
  const toolbar = page.getByRole('toolbar', { name: 'WeldDocs' })
  await toolbar.waitFor({ state: 'visible' })
  await d.pause(500)

  await d.caption('Click **Normal text** and pick **Heading 1**')
  await d.click(toolbar.getByRole('button', { name: 'Styles' }))
  await d.click(page.getByRole('menuitem', { name: 'Heading 1' }).or(page.getByRole('menuitemradio', { name: 'Heading 1' })))

  await d.caption('Type your heading and press Enter')
  await d.write(HEADING)
  await page.keyboard.press('Enter')

  await d.caption('Write your text')
  await d.write(TEXT)
  await d.pause(300)

  // The text is drawn on a canvas, so these are places in the app: the word "Friday" and the line's end.
  await d.caption('Double-click a word to select it, then click **Bold**')
  await d.glide({ x: 681, y: 350 })
  await page.mouse.dblclick(d.at.x, d.at.y)
  await d.pause(500)
  await d.click(toolbar.getByRole('button', { name: /^Bold/ }))
  await d.pause(400)

  await d.caption('On a new line, click **Bulleted list**')
  await d.glide({ x: 1060, y: 350 })
  await page.mouse.click(d.at.x, d.at.y)
  await page.keyboard.press('Enter')
  await d.click(toolbar.getByRole('button', { name: /^Bulleted list/ }))

  await d.caption('Type your list. Enter starts the next line')
  for (const [n, line] of LIST.entries()) {
    if (n) await page.keyboard.press('Enter')
    await d.write(line)
  }

  await d.caption('Click the name at the top to change it')
  const name = page.getByRole('textbox', { name: 'Rename' })
  await d.click(name)
  await name.press('ControlOrMeta+a')
  await d.write(HEADING)
  await page.keyboard.press('Enter')
  await d.pause(500)

  await d.caption('Your document is ready. WeldDocs saves as you type')
  await d.glide({ x: 1010, y: 520 })
  await d.pause(1200)
}

export default {
  name: 'welddocs-write-and-format',
  app: 'welddocs',
  url: (env) => `${env.platformBase}/preview/welddocs`,
  readySelector: 'text=Press release: spring collection',
  intro: { title: 'How to write a document', subtitle: 'Headings, bold text and lists in WeldDocs' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

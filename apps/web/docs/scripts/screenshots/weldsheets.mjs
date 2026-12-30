// WeldSheets: the spreadsheet list (weldsheets/index.md) and the editor (weldsheets/cells-and-formulas.md).
// The preview mirror keeps spreadsheets in the browser (IndexedDB `weldsheets:preview`): the list is
// seeded there, and the editor shot imports a CSV file from the home page, the way a person would.
import { daysAgo, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'
import { hidePreviewNote, seedLocalFiles } from './weldboard.mjs'

const FRAME = '[data-video-frame]'
const home = 'text=Start a new spreadsheet'
export const NOTE = 'This preview keeps spreadsheets in your browser.'

export const sheets = [
  ['Event budget 2027', minutesAgo(40), daysAgo(3)],
  ['Sales forecast Q1', hoursAgo(4), daysAgo(21)],
  ['Price list 2027', daysAgo(1), daysAgo(35)],
  ['Holiday rota', daysAgo(2), daysAgo(50)],
  ['Marketing spend by channel', daysAgo(5), daysAgo(64)],
  ['Stock count December', daysAgo(7), daysAgo(8)],
  ['Freelancer hours', daysAgo(11), daysAgo(90)],
  ['Supplier comparison', daysAgo(18), daysAgo(19)],
  ['Office move checklist', daysAgo(26), daysAgo(41)],
]

/** The file the editor shot imports: an event budget with a formula per row and a total. */
const budget = [
  'Item,Category,Quantity,Unit price,Total',
  'Venue hire (day),Venue,1,2400,=C2*D2',
  'Lunch buffet,Catering,85,24.5,=C3*D3',
  'Coffee and pastries,Catering,85,6.75,=C4*D4',
  'Projector and screen,Equipment,2,180,=C5*D5',
  'Name badges,Print,85,1.2,=C6*D6',
  'Speaker travel,Travel,3,320,=C7*D7',
  'Photographer (half day),Services,1,650,=C8*D8',
  'Welcome bags,Gifts,85,9.9,=C9*D9',
  ',,,,',
  'Total,,,,=SUM(E2:E9)',
].join('\n')

export default [
  moduleShot('weldsheets-home.png', '/weldsheets', home, {
    selector: FRAME,
    steps: async (page) => {
      await seedLocalFiles(page, 'weldsheets:preview', 'sh', sheets)
      await hidePreviewNote(page, NOTE)
      await page.mouse.move(1300, 900)
    },
  }),
  moduleShot('weldsheets-editor.png', '/weldsheets', home, {
    selector: FRAME,
    steps: async (page) => {
      await page.locator('input[type="file"]').first().setInputFiles({
        name: 'Event budget 2027.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(budget),
      })
      await page.waitForURL(/\/preview\/weldsheets\/(?!$)/, { timeout: 60_000 })
      await page.waitForSelector('text=Event budget 2027 >> nth=1', { timeout: 60_000 })
      await page.waitForTimeout(1500)
      // The grid is drawn on a canvas: positions are those of the default 1480x960 view.
      const mouse = page.mouse
      // Widen column A by dragging the edge of its header.
      await mouse.move(427, 195)
      await mouse.down()
      await mouse.move(500, 195, { steps: 5 })
      await mouse.move(577, 195, { steps: 5 })
      await mouse.up()
      await page.waitForTimeout(300)
      // Bold header and total rows (click the row header, Ctrl+B).
      for (const y of [218, 428]) {
        await mouse.click(303, y)
        await page.keyboard.press('Control+B')
      }
      // D2:E11 as currency.
      await mouse.click(827, 239)
      await page.keyboard.down('Shift')
      await mouse.click(927, 428)
      await page.keyboard.up('Shift')
      await page.getByRole('button', { name: 'Format as currency' }).first().click()
      await page.waitForTimeout(300)
      // Open the total's formula (F2): its range is outlined on the grid.
      await mouse.click(927, 428)
      await page.keyboard.press('F2')
      // Let the import's toast go.
      await page.waitForTimeout(5000)
    },
  }),
]

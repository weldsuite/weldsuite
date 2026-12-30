// WeldDocs: the document list (welddocs/index.md) and the editor (welddocs/write-and-format.md).
// The preview mirror keeps documents in the browser (IndexedDB `welddocs:preview`): the list is
// seeded there, and the editor shot imports a file from the home page, the way a person would.
import { daysAgo, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'
import { hidePreviewNote, seedLocalFiles } from './weldboard.mjs'

const FRAME = '[data-video-frame]'
const home = 'text=Start a new document'
export const NOTE = 'This preview keeps documents in your browser.'

export const docs = [
  ['Website relaunch proposal', minutesAgo(25), daysAgo(6)],
  ['Meeting notes: design review', hoursAgo(5), hoursAgo(6)],
  ['Q4 report to the board', daysAgo(1), daysAgo(14)],
  ['Press release: spring collection', daysAgo(2), daysAgo(5)],
  ['Supplier agreement (draft)', daysAgo(4), daysAgo(22)],
  ['Employee handbook', daysAgo(8), daysAgo(120)],
  ['Brand voice guidelines', daysAgo(13), daysAgo(40)],
  ['New starter checklist', daysAgo(19), daysAgo(65)],
  ['Customer survey summary', daysAgo(27), daysAgo(29)],
]

/** The file the editor shot imports: headings, formatted text, a list, a checklist and a table. */
const proposal = `<!doctype html><html><body>
<h1>Website relaunch proposal</h1>
<p>Prepared for <strong>Harbour Bakery</strong> by Acme Studio, 15 December 2026.</p>
<h2>Why relaunch now</h2>
<p>The current site was built in 2019. Half of all visits now come from a phone, yet the menu and the order form are hard to use on a small screen. Online orders grew by <em>38% last year</em> even so, which shows how much room there is.</p>
<h2>Goals</h2>
<ul>
<li>A site that works as well on a phone as on a laptop</li>
<li>Ordering for pick-up in three steps or fewer</li>
<li>Pages that load in under two seconds</li>
</ul>
<h2>Timeline and budget</h2>
<table>
<tr><th>Phase</th><th>Weeks</th><th>Cost</th></tr>
<tr><td>Discovery and design</td><td>3</td><td>€ 6,400</td></tr>
<tr><td>Build and content</td><td>5</td><td>€ 11,200</td></tr>
<tr><td>Testing and launch</td><td>2</td><td>€ 2,900</td></tr>
</table>
<h2>Next steps</h2>
<ol>
<li>Agree on the scope in the kick-off on 7 January</li>
<li>Share the brand assets and current menu</li>
</ol>
<p>Questions about this proposal? Write to Alex Morgan at alex@acme.example.</p>
</body></html>`

export default [
  moduleShot('welddocs-home.png', '/welddocs', home, {
    selector: FRAME,
    steps: async (page) => {
      await seedLocalFiles(page, 'welddocs:preview', 'doc', docs)
      await hidePreviewNote(page, NOTE)
      await page.mouse.move(1300, 900)
    },
  }),
  moduleShot('welddocs-editor.png', '/welddocs', home, {
    selector: FRAME,
    steps: async (page) => {
      await page.locator('input[type="file"]').first().setInputFiles({
        name: 'Website relaunch proposal.html',
        mimeType: 'text/html',
        buffer: Buffer.from(proposal),
      })
      await page.waitForURL(/\/preview\/welddocs\/(?!$)/, { timeout: 60_000 })
      await page.waitForSelector('text=Timeline and budget', { timeout: 60_000 })
      // Let the import's toast go.
      await page.waitForTimeout(6000)
    },
  }),
]

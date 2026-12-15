// WeldData: search results in Find Leads (welddata/index.md) and saving the
// ticked leads to a list (welddata/find-leads.md). The fixtures come from the
// support video (`../videos/welddata-find-leads.mjs`).
import leadsVideo from '../videos/welddata-find-leads.mjs'
import { moduleShot } from './shot.mjs'

/** Opens People, searches for heads of sales and waits for the results. */
async function search(page) {
  await page.getByRole('tab', { name: 'People' }).click()
  await page.getByLabel('Current job title').fill('Head of Sales')
  await page.getByLabel('Seniority', { exact: true }).click()
  await page.getByRole('option', { name: 'Department Leadership' }).click()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByText('Marta Lindqvist').first().waitFor({ state: 'visible' })
}

export default [
  moduleShot('welddata-search.png', '/welddata', 'text=Current job title', {
    selector: '[data-video-frame]',
    mockRoutes: leadsVideo.mockRoutes,
    steps: async (page) => {
      await search(page)
      await page.mouse.move(160, 900)
    },
  }),
  moduleShot('welddata-add-to-list.png', '/welddata', 'text=Current job title', {
    selector: '[data-video-frame]',
    mockRoutes: leadsVideo.mockRoutes,
    steps: async (page) => {
      await search(page)
      for (const name of ['Tobias Reinhardt', 'Chloe Fontaine', 'Ravi Menon']) {
        await page.getByRole('row', { name: new RegExp(name) }).getByRole('checkbox').click()
      }
      await page.getByText('Add to list', { exact: true }).click()
      await page.getByText('Q4 outreach', { exact: true }).last().waitFor({ state: 'visible' })
    },
  }),
]

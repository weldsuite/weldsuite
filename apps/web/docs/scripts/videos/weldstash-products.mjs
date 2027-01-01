/**
 * Support video: "How to add a product" (WeldStash).
 * Embedded in src/content/weldstash/products.md.
 */
import { mockApi } from '../mock-api.mjs'
import { products } from '../screenshots/weldstash.mjs'
import { productRoutes } from './weldstash-fixtures.mjs'

const PRODUCT = { name: 'Stoneware mug, moss', sku: 'MUG-MOS-350', barcode: '8712345000114', price: '18.50', costPrice: '8.25', lowStockAt: '40' }

/** Types over what a number field starts with. */
async function replace(d, page, field, value) {
  await d.click(field)
  await page.keyboard.press('ControlOrMeta+a')
  await d.write(value)
}

async function run(d, page) {
  await d.caption('Click **New product**')
  await d.click(page.getByRole('button', { name: 'New product' }).first())

  const dialog = page.getByRole('dialog')
  await d.caption('Enter the **Name**. The other fields are optional')
  await d.type(dialog.getByLabel('Name', { exact: true }), PRODUCT.name)
  await d.caption('Add your own article code and the barcode')
  await d.type(dialog.getByLabel('SKU'), PRODUCT.sku)
  await d.type(dialog.getByLabel('Barcode'), PRODUCT.barcode)
  await d.caption('Enter what you sell it for and what it costs you')
  await replace(d, page, dialog.getByLabel('Price', { exact: true }), PRODUCT.price)
  await replace(d, page, dialog.getByLabel('Cost price'), PRODUCT.costPrice)
  await d.caption('Set **Low stock at** to the quantity that is too low for you')
  await replace(d, page, dialog.getByLabel('Low stock at'), PRODUCT.lowStockAt)

  await d.caption('Click **Create**')
  await d.click(dialog.getByRole('button', { name: 'Create' }))
  const row = page.getByText(PRODUCT.name).first()
  await row.waitFor({ state: 'visible' })

  await d.caption('Your new product is in the list. Its stock starts at 0')
  await d.moveTo(row)
  await d.pause(800)
}

export default {
  name: 'weldstash-products',
  app: 'weldstash',
  url: (env) => `${env.platformBase}/preview/weldstash/products`,
  readySelector: 'text=Stoneware mug, sand',
  intro: { title: 'How to add a product', subtitle: 'Create a product in WeldStash' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes: (page, env) => mockApi(page, new URL(env.platformBase).origin, productRoutes(products)),
  run,
}

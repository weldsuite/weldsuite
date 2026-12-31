/**
 * Support video: "How to add a product to sell" (WeldCommerce).
 * Embedded in src/content/weldcommerce/products-and-categories.md.
 */
import { mockApi } from '../mock-api.mjs'
import { products } from '../screenshots/weldcommerce.mjs'
import { productRoutes } from './weldstash-fixtures.mjs'

const PRODUCT = { name: 'Loose leaf green tea, 100 g', sku: 'TEA-GRN-100', price: '9.95' }

async function run(d, page) {
  await d.caption('Click **New product**')
  await d.click(page.getByRole('button', { name: 'New product' }).first())

  const dialog = page.getByRole('dialog')
  await d.caption('Enter the **Name** and your own article code')
  await d.type(dialog.getByLabel('Name', { exact: true }), PRODUCT.name)
  await d.type(dialog.getByLabel('SKU'), PRODUCT.sku)

  await d.caption('Enter the **Price**')
  await d.click(dialog.getByLabel('Price', { exact: true }))
  await page.keyboard.press('ControlOrMeta+a')
  await d.write(PRODUCT.price)

  await d.caption('Choose the **VAT category**. Each country has its own rate for it')
  await d.click(dialog.getByLabel('VAT category'))
  await d.click(page.getByRole('option', { name: 'Reduced rate', exact: true }))

  await d.caption('Click **Create**')
  await d.click(dialog.getByRole('button', { name: 'Create' }))
  const row = page.getByText(PRODUCT.name).first()
  await row.waitFor({ state: 'visible' })

  await d.caption('Your new product is in the list. Click it to open it')
  await d.click(row, { spot: true })
  const variants = page.getByRole('tab', { name: 'Variants' })
  await variants.waitFor({ state: 'visible' })
  await d.caption('Here you can add variants, other prices and categories')
  await d.moveTo(variants)
  await d.pause(600)
}

export default {
  name: 'weldcommerce-products-and-categories',
  app: 'weldcommerce',
  url: (env) => `${env.platformBase}/preview/weldcommerce/products?view=table`,
  readySelector: 'text=Stoneware mug, sand',
  intro: { title: 'How to add a product to sell', subtitle: 'Set the price and VAT category in WeldCommerce' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes: (page, env) => mockApi(page, new URL(env.platformBase).origin, productRoutes(products)),
  run,
}

// WeldStash: the product catalogue (weldstash/index.md, weldstash/products.md).
import { daysAgo, fixtures, legalEntitiesHandler, list, moduleShot } from './shot.mjs'

const product = (n, name, sku, price, qty, low, status = 'active') => ({
  id: `prod_${n}`,
  name,
  sku,
  barcode: `87123450${String(n).padStart(4, '0')}`,
  price,
  costPrice: Math.round(price * 0.45 * 100) / 100,
  currency: 'EUR',
  trackInventory: true,
  lowStockThreshold: low,
  inventoryQuantity: qty,
  status,
  createdAt: daysAgo(60 - n),
  updatedAt: daysAgo(n),
})

export const products = [
  product(1, 'Stoneware mug, sand', 'MUG-SND-350', 18.5, 142, 40),
  product(2, 'Stoneware mug, slate', 'MUG-SLT-350', 18.5, 23, 40),
  product(3, 'Linen tea towel, olive', 'TWL-OLV-01', 14.95, 88, 25),
  product(4, 'Oak serving board, large', 'BRD-OAK-L', 49, 12, 10),
  product(5, 'Oak serving board, small', 'BRD-OAK-S', 32, 31, 10),
  product(6, 'Glass carafe, 1 litre', 'CRF-GLS-1L', 27.5, 0, 15),
  product(7, 'Cotton apron, charcoal', 'APR-CHR-01', 39, 54, 20),
  product(8, 'Ceramic bowl set (4)', 'BWL-SET-4', 64, 19, 8),
  product(9, 'Beeswax food wraps (3)', 'WRP-BEE-3', 16.5, 206, 50),
  product(10, 'Enamel coffee pot', 'POT-ENM-01', 45, 7, 10, 'draft'),
]

const mockRoutes = fixtures([[/^GET \/api\/products$/, () => list(products)], legalEntitiesHandler])

export default [
  moduleShot('weldstash-products.png', '/weldstash/products', 'text=Stoneware mug, sand', { mockRoutes }),
  moduleShot('weldstash-new-product.png', '/weldstash/products', 'text=Stoneware mug, sand', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New product' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await dialog.getByLabel('Name').first().fill('Stoneware mug, moss')
      await dialog.getByLabel('SKU').first().fill('MUG-MOS-350').catch(() => {})
      await page.waitForTimeout(500)
    },
  }),
]

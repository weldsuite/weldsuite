// WeldStash: the product catalogue (weldstash/index.md, weldstash/products.md).
import { change, count, dayPoints, duration, metric, money, overview, row, sum } from './analytics-fixture.mjs'
import { daysAgo, fixtures, legalEntitiesHandler, list, moduleShot } from './shot.mjs'
import { stashAssistantRoutes } from './weldstash-assistant.mjs'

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

const mockRoutes = fixtures([[/^GET \/api\/products$/, () => list(products)], legalEntitiesHandler, ...stashAssistantRoutes])


// The Analytics overview (weldstash/analytics.md), in the shape of
// `GET /api/stash-analytics/overview`.
const unitsInByDay = [64, 0, 120, 48, 52, 0, 0, 70, 55, 0, 96, 40, 62, 0, 0, 58, 44, 80, 0, 66, 72, 0, 0, 50, 90, 0, 54, 60, 0, 46]
const unitsInBefore = [50, 0, 100, 40, 48, 0, 0, 60, 45, 0, 80, 35, 55, 0, 0, 52, 40, 70, 0, 58, 60, 0, 0, 44, 76, 0, 50, 52, 0, 40]
const unitsOutByDay = [38, 41, 36, 44, 40, 12, 9, 43, 46, 39, 42, 37, 11, 8, 45, 41, 38, 47, 40, 10, 7, 44, 42, 39, 46, 41, 9, 8, 43, 45]
const unitsOutBefore = [34, 37, 33, 40, 36, 10, 8, 39, 41, 35, 38, 33, 9, 7, 40, 37, 34, 42, 36, 9, 6, 40, 38, 35, 41, 37, 8, 7, 39, 40]
const stashDims = (extra) => ({ dimensions: ['warehouse', 'type'], filters: ['warehouseId'], ...extra })
const stashOverview = overview('weldstash', {
  metrics: [
    metric('weldstash', 'stash.units_in', 'stash.unitsIn', 'count', stashDims()),
    metric('weldstash', 'stash.units_out', 'stash.unitsOut', 'count', stashDims()),
    metric('weldstash', 'stash.stock_adjustments', 'stash.stockAdjustments', 'count', stashDims()),
    metric('weldstash', 'stash.pick_lists_completed', 'stash.pickListsCompleted', 'count', stashDims({ dimensions: ['warehouse', 'picker'] })),
    metric('weldstash', 'stash.pick_time', 'stash.pickTime', 'duration', stashDims({ polarity: 'lower_is_better', dimensions: ['warehouse', 'picker'], buckets: ['day', 'week', 'month'] })),
    metric('weldstash', 'stash.stock_value', 'stash.stockValue', 'money', stashDims({ buckets: [], compare: false, headline: false })),
    metric('weldstash', 'stash.low_stock_items', 'stash.lowStockItems', 'count', stashDims({ polarity: 'lower_is_better', buckets: [], compare: false, headline: false })),
    metric('weldstash', 'stash.out_of_stock_items', 'stash.outOfStockItems', 'count', stashDims({ polarity: 'lower_is_better', buckets: [], compare: false, headline: false })),
  ],
  kpis: [
    { metric: 'stash.units_in', value: count(sum(unitsInByDay)), previous: count(sum(unitsInBefore)), change: change('up', 11.2, null) },
    { metric: 'stash.units_out', value: count(sum(unitsOutByDay)), previous: count(sum(unitsOutBefore)), change: change('up', 9.6, null) },
    { metric: 'stash.stock_adjustments', value: count(23), previous: count(31), change: change('down', -25.8, null) },
    { metric: 'stash.pick_lists_completed', value: count(188), previous: count(171), change: change('up', 9.9, null) },
    { metric: 'stash.pick_time', value: duration(11, 14, 188), previous: duration(13, 16, 171), change: change('down', -15.4, true) },
    { metric: 'stash.stock_value', value: money(8421550), previous: null, change: null },
    { metric: 'stash.low_stock_items', value: count(14), previous: null, change: null },
    { metric: 'stash.out_of_stock_items', value: count(3), previous: null, change: null },
  ],
  series: [
    { metric: 'stash.units_in', bucket: 'day', points: dayPoints(unitsInByDay), previous: dayPoints(unitsInBefore, 59) },
    { metric: 'stash.units_out', bucket: 'day', points: dayPoints(unitsOutByDay), previous: dayPoints(unitsOutBefore, 59) },
  ],
  breakdowns: [
    { metric: 'stash.units_out', dimension: 'warehouse', rows: [row('wh_1', 'Amsterdam', count(802)), row('wh_2', 'Rotterdam', count(311))], other: null },
    {
      metric: 'stash.stock_adjustments',
      dimension: 'type',
      rows: [row('cycle_count', 'cycle_count', count(9)), row('damage', 'damage', count(6)), row('correction', 'correction', count(5)), row('increase', 'increase', count(3))],
      other: null,
    },
    { metric: 'stash.pick_lists_completed', dimension: 'picker', rows: [row('u_1', 'Sam de Vries', count(74)), row('u_2', 'Noor Jansen', count(63)), row('u_3', 'Ravi Patel', count(51))], other: null },
  ],
})
const stashAnalytics = fixtures([['GET /api/stash-analytics/overview', () => ({ data: stashOverview })]])

/** A phone, as the picking, counting and receiving screens are used. */
const PHONE = { viewport: { width: 390, height: 844 } }

export default [
  moduleShot('weldstash-today.png', '/weldstash', 'text=Ready for you', { mockRoutes }),
  moduleShot('weldstash-questions.png', '/weldstash/questions', 'text=Linen tea towel, olive', { mockRoutes }),
  moduleShot('weldstash-buying.png', '/weldstash/buying', 'text=Kleiwerk Pottery', { mockRoutes }),
  moduleShot('weldstash-stock.png', '/weldstash/stock', 'text=Ceramic bowl set (4)', {
    mockRoutes,
    steps: async (page) => {
      await page.getByText('Ceramic bowl set (4)').first().click()
      await page.waitForTimeout(700)
    },
  }),
  moduleShot('weldstash-shipping.png', '/weldstash/shipping', 'text=Lena Hoffmann', { mockRoutes }),
  moduleShot('weldstash-packing.png', '/weldstash/packing', 'text=Lena Hoffmann', { mockRoutes }),
  moduleShot('weldstash-warehouse.png', '/weldstash/warehouse', 'text=Picks yesterday', { mockRoutes }),
  moduleShot('weldstash-done.png', '/weldstash/done', 'text=Cotton apron, charcoal', { mockRoutes }),
  moduleShot('weldstash-answer.png', '/weldstash/analytics', 'text=Why do we keep running out?', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'Why do we keep running out?' }).first().click()
      await page.getByText('Glas & Co').first().waitFor()
    },
  }),
  moduleShot('weldstash-round.png', '/weldstash/rounds/rnd_12', 'text=Linen tea towel, olive', { mockRoutes, ...PHONE }),
  moduleShot('weldstash-count.png', '/weldstash/counts?count=cc_1', 'text=Linen tea towel, olive', { mockRoutes, ...PHONE }),
  moduleShot('weldstash-receive.png', '/weldstash/receive?order=po_1', 'text=Count them myself', {
    mockRoutes,
    ...PHONE,
    steps: async (page) => {
      await page.getByText('Count them myself').click()
      await page.getByText('Ceramic bowl set (4)').waitFor()
    },
  }),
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
  moduleShot('weldstash-analytics.png', '/weldstash/analytics?view=figures', 'text=Out of stock items', {
    selector: '[data-video-frame]',
    mockRoutes: stashAnalytics,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
]

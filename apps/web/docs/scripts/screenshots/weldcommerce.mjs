// WeldCommerce: the overview and a product's variants (weldcommerce/index.md,
// weldcommerce/products-and-categories.md). The catalogue is WeldStash's, so the
// products are the ones in ./weldstash.mjs. Nothing here shows shipping, parcels
// or the B2B portal, which the rebuilt module does not have.
import { change, count, dayPoints, metric, money, overview as analyticsOverview, ratio, row, sum } from './analytics-fixture.mjs'
import { daysAgo, fixtures, hoursAgo, list, minutesAgo, moduleShot } from './shot.mjs'
import { EMAIL, assistantRoutes, batch } from './weldcommerce-assistant.mjs'
import { products as stashProducts } from './weldstash.mjs'

const APRON = 'prod_7'
const SIZES = ['S', 'M', 'L', 'XL']

const brands = { prod_6: 'Glashuis', prod_9: 'Bijenwas & Co' }
export const products = stashProducts.map((p) => ({
  ...p,
  brand: brands[p.id] ?? 'Acme Studio',
  vendor: null,
  vatCategory: 'standard',
  hasVariants: p.id === APRON,
  variantCount: p.id === APRON ? SIZES.length : 0,
  options: p.id === APRON ? [{ name: 'Size', values: SIZES }] : [],
  images: [],
  featuredImageUrl: null,
  description: null,
}))

const apron = products.find((p) => p.id === APRON)
const apronStock = [12, 18, 15, 9]
const variants = SIZES.map((size, i) => ({
  id: `pvar_${i + 1}`,
  productId: APRON,
  name: size,
  sku: `APR-CHR-${size}`,
  barcode: `871234500${70 + i}`,
  optionValues: { Size: size },
  price: size === 'XL' ? '42.00' : null,
  currency: 'EUR',
  vatCategory: null,
  status: 'active',
  position: i,
  inventoryQuantity: apronStock[i],
  createdAt: daysAgo(40),
  updatedAt: daysAgo(3),
}))

const order = (n, customerName, status, paymentStatus, fulfillmentStatus, total, createdAt, source = 'storefront') => ({
  id: `ord_${n}`,
  orderNumber: `WC-${1040 + n}`,
  source,
  status,
  paymentStatus,
  fulfillmentStatus,
  currency: 'EUR',
  total,
  customerName,
  createdAt,
})

const overview = {
  products: { total: products.length, active: products.filter((p) => p.status === 'active').length, draft: 1 },
  orders: { total: 186, open: 7, awaitingFulfilment: 5, unpaid: 2 },
  revenueLast30Days: [{ currency: 'EUR', orders: 64, revenue: '4812.40' }],
  recentOrders: [
    order(8, 'Lena Hoffmann', 'confirmed', 'paid', 'unfulfilled', '86.50', minutesAgo(25)),
    order(7, 'Tom de Vries', 'confirmed', 'paid', 'unfulfilled', '49.00', hoursAgo(2)),
    order(6, 'Studio Verde', 'pending', 'pending', 'unfulfilled', '312.00', hoursAgo(5), 'manual'),
    order(5, 'Claire Dubois', 'processing', 'paid', 'partial', '127.45', hoursAgo(9)),
    order(4, 'Marco Bellini', 'completed', 'paid', 'fulfilled', '64.00', daysAgo(1)),
    order(3, 'Sofia Marino', 'completed', 'paid', 'fulfilled', '37.00', daysAgo(1)),
    order(2, 'Daniel Okafor', 'pending', 'pending', 'unfulfilled', '18.50', daysAgo(2)),
    order(1, 'Yuki Tanaka', 'completed', 'paid', 'fulfilled', '96.45', daysAgo(3)),
  ],
}

const warehouses = [
  { id: 'wh_1', name: 'Utrecht studio' },
  { id: 'wh_2', name: 'Rotterdam warehouse' },
]

const stock = [
  { id: 'inv_1', productId: APRON, variantId: null, warehouseId: 'wh_1', warehouseName: warehouses[0].name, quantityOnHand: 22, quantityAvailable: 20, quantityReserved: 2, updatedAt: daysAgo(1) },
  { id: 'inv_2', productId: APRON, variantId: null, warehouseId: 'wh_2', warehouseName: warehouses[1].name, quantityOnHand: 32, quantityAvailable: 31, quantityReserved: 1, updatedAt: daysAgo(1) },
]

const mockRoutes = fixtures([
  ...assistantRoutes,
  ['GET /api/commerce-analytics/overview', () => ({ data: analytics })],
  ['GET /api/commerce/overview', () => ({ data: overview })],
  ['GET /api/products', () => list(products)],
  [/^GET \/api\/products\/prod_\d+$/, ({ url }) => ({ data: products.find((p) => url.pathname.endsWith(`/${p.id}`)) })],
  [`GET /api/products/${APRON}/variants`, () => ({ data: variants })],
  ['GET /api/inventory', ({ url }) => list(url.searchParams.get('productId') === APRON ? stock : [])],
  ['GET /api/inventory-movements', () => list([])],
])

// The Analytics overview (weldcommerce/analytics.md), in the shape of
// `GET /api/commerce-analytics/overview`.
const ordersByDay = [6, 8, 7, 11, 9, 14, 12, 7, 6, 9, 10, 8, 13, 15, 8, 7, 10, 9, 12, 16, 14, 9, 8, 11, 10, 13, 17, 15, 10, 12]
const ordersBefore = [5, 7, 6, 9, 8, 12, 11, 6, 5, 8, 9, 7, 11, 13, 7, 6, 8, 8, 10, 13, 12, 8, 7, 9, 9, 11, 14, 13, 9, 10]
const amounts = (days, average, offset) => dayPoints(days, offset).map((p) => ({ ...p, value: money(p.value.value * average) }))
const analytics = analyticsOverview('weldcommerce', {
  metrics: [
    metric('weldcommerce', 'commerce.revenue', 'commerce.revenue', 'money', { polarity: 'higher_is_better' }),
    metric('weldcommerce', 'commerce.orders', 'commerce.orders', 'count', { polarity: 'higher_is_better' }),
    metric('weldcommerce', 'commerce.average_order_value', 'commerce.averageOrderValue', 'money', { polarity: 'higher_is_better' }),
    metric('weldcommerce', 'commerce.units_sold', 'commerce.unitsSold', 'count', { polarity: 'higher_is_better' }),
    metric('weldcommerce', 'commerce.refunds', 'commerce.refunds', 'money', { polarity: 'lower_is_better' }),
    metric('weldcommerce', 'commerce.cancellation_rate', 'commerce.cancellationRate', 'ratio', { polarity: 'lower_is_better' }),
    metric('weldcommerce', 'commerce.awaiting_fulfilment', 'commerce.awaitingFulfilment', 'count', { polarity: 'neutral', buckets: [], compare: false, headline: false }),
    metric('weldcommerce', 'commerce.product_revenue', 'commerce.productRevenue', 'money', { polarity: 'higher_is_better' }),
  ],
  kpis: [
    { metric: 'commerce.revenue', value: money(sum(ordersByDay) * 6240), previous: money(sum(ordersBefore) * 6115), change: change('up', 19, true) },
    { metric: 'commerce.orders', value: count(sum(ordersByDay)), previous: count(sum(ordersBefore)), change: change('up', 16.6, true) },
    { metric: 'commerce.average_order_value', value: money(6240), previous: money(6115), change: change('up', 2, true) },
    { metric: 'commerce.units_sold', value: count(702), previous: count(611), change: change('up', 14.9, true) },
    { metric: 'commerce.refunds', value: money(41850), previous: money(52300), change: change('down', -20, true) },
    { metric: 'commerce.cancellation_rate', value: ratio(9, 325), previous: ratio(11, 282), change: change('down', -28.9, true) },
    { metric: 'commerce.awaiting_fulfilment', value: count(14), previous: null, change: null },
  ],
  series: [
    { metric: 'commerce.revenue', bucket: 'day', points: amounts(ordersByDay, 6240), previous: amounts(ordersBefore, 6115, 59) },
    { metric: 'commerce.orders', bucket: 'day', points: dayPoints(ordersByDay), previous: dayPoints(ordersBefore, 59) },
  ],
  breakdowns: [
    { metric: 'commerce.product_revenue', dimension: 'product', rows: [row('prod_8', 'Ceramic bowl set (4)', money(486400)), row('prod_1', 'Stoneware mug, sand', money(394050)), row('prod_4', 'Oak serving board, large', money(343000)), row('prod_7', 'Cotton apron, charcoal', money(265200))], other: null },
    { metric: 'commerce.revenue', dimension: 'channel', rows: [row('ch_1', 'Acme Studio shop', money(1421800)), row('ch_2', 'Wholesale', money(550040))], other: null },
    { metric: 'commerce.revenue', dimension: 'source', rows: [row('storefront', 'storefront', money(1238200)), row('shopify', 'shopify', money(519600)), row('manual', 'manual', money(214040))], other: null },
    { metric: 'commerce.revenue', dimension: 'country', rows: [row('NL', 'NL', money(1204600)), row('DE', 'DE', money(431240)), row('BE', 'BE', money(336000))], other: null },
  ],
})

export default [
  moduleShot('weldcommerce-today.png', '/weldcommerce', 'text=Studio Verde', { mockRoutes }),
  moduleShot('weldcommerce-orders.png', '/weldcommerce/orders', 'text=Studio Verde', { mockRoutes }),
  moduleShot('weldcommerce-order-from-email.png', '/weldcommerce/orders/from-text', 'textarea', {
    mockRoutes,
    steps: async (page) => {
      await page.locator('textarea').first().fill(EMAIL)
      await page.getByRole('button', { name: 'Read it' }).click()
      await page.getByText('Ceramic bowl set (4)').first().waitFor()
    },
  }),
  moduleShot('weldcommerce-new-products.png', `/weldcommerce/products/new-from-list/${batch.id}`, 'text=Terracotta vase, 24 cm', { mockRoutes }),
  moduleShot('weldcommerce-products.png', '/weldcommerce/products', 'text=Glass carafe, 1 litre', { mockRoutes }),
  moduleShot('weldcommerce-offers.png', '/weldcommerce/discounts', 'text=Beeswax food wraps (3)', { mockRoutes }),
  moduleShot('weldcommerce-done.png', '/weldcommerce/done', 'text=WC-1036', { mockRoutes }),
  moduleShot('weldcommerce-answer.png', '/weldcommerce/analytics?ask=last_week', 'text=last week', {
    mockRoutes,
    steps: async (page) => {
      await page.getByText('One day did most of it').waitFor()
      await page.waitForTimeout(1200)
    },
  }),
  moduleShot('weldcommerce-product-variants.png', '/weldcommerce/products?view=table', `text=${apron.name}`, {
    mockRoutes,
    steps: async (page) => {
      // The row's overlay button takes the click; aim at the product's name on it.
      await page.getByText(apron.name, { exact: true }).first().click({ force: true })
      await page.getByRole('tab', { name: 'Variants' }).click()
      await page.getByText('APR-CHR-XL').waitFor()
    },
  }),
  moduleShot('weldcommerce-analytics.png', '/weldcommerce/figures', 'text=Awaiting fulfilment', {
    selector: '[data-video-frame]',
    mockRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
      // The charts draw themselves in.
      await page.waitForTimeout(1500)
    },
  }),
]

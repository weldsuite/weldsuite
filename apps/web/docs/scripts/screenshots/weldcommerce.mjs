// WeldCommerce: the overview and a product's variants (weldcommerce/index.md,
// weldcommerce/products-and-categories.md). The catalogue is WeldStash's, so the
// products are the ones in ./weldstash.mjs. Nothing here shows shipping, parcels
// or the B2B portal, which the rebuilt module does not have.
import { daysAgo, fixtures, hoursAgo, list, minutesAgo, moduleShot } from './shot.mjs'
import { products as stashProducts } from './weldstash.mjs'

const APRON = 'prod_7'
const SIZES = ['S', 'M', 'L', 'XL']

const brands = { prod_6: 'Glashuis', prod_9: 'Bijenwas & Co' }
const products = stashProducts.map((p) => ({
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
  ['GET /api/commerce/overview', () => ({ data: overview })],
  ['GET /api/products', () => list(products)],
  [/^GET \/api\/products\/prod_\d+$/, ({ url }) => ({ data: products.find((p) => url.pathname.endsWith(`/${p.id}`)) })],
  [`GET /api/products/${APRON}/variants`, () => ({ data: variants })],
  ['GET /api/inventory', ({ url }) => list(url.searchParams.get('productId') === APRON ? stock : [])],
  ['GET /api/inventory-movements', () => list([])],
])

export default [
  moduleShot('weldcommerce-overview.png', '/weldcommerce', 'text=WC-1048', { mockRoutes }),
  moduleShot('weldcommerce-product-variants.png', '/weldcommerce/products', `text=${apron.name}`, {
    mockRoutes,
    steps: async (page) => {
      // The row's overlay button takes the click; aim at the product's name on it.
      await page.getByText(apron.name, { exact: true }).first().click({ force: true })
      await page.getByRole('tab', { name: 'Variants' }).click()
      await page.getByText('APR-CHR-XL').waitFor()
    },
  }),
]

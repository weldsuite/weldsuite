// WeldCommerce's App Store images: Velvoort's webshop. The overview with the
// latest orders, the product catalogue, and one bike's variants. Products and
// riders from `./company.mjs`; the accessories beyond those and the variants
// are added here.
import { CUSTOMERS, PRODUCTS, REFERENCES, RIDERS } from './company.mjs'
import { appShot, daysAgo, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

// ---------------------------------------------------------------------------
// Product thumbnails: a small drawing per kind of product, as an SVG data URL
// ---------------------------------------------------------------------------

const BIKE = (frame) => `
  <circle cx="18" cy="42" r="10" fill="none" stroke="#1f2937" stroke-width="3"/>
  <circle cx="46" cy="42" r="10" fill="none" stroke="#1f2937" stroke-width="3"/>
  <path d="${frame}" fill="none" stroke="#COLOR" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="M24 20h6M40 18h6" stroke="#1f2937" stroke-width="3" stroke-linecap="round"/>`
const DRAWINGS = {
  city: BIKE('M18 42 L27 22 L41 30 L46 42 M27 22 L33 42 L41 30 M41 30 L43 18'),
  trekking: BIKE('M18 42 L27 22 L43 24 L46 42 M27 22 L33 42 L43 24 M43 24 L43 18'),
  cargo: `
  <rect x="6" y="22" width="20" height="13" rx="2" fill="#COLOR"/>
  <circle cx="14" cy="44" r="7" fill="none" stroke="#1f2937" stroke-width="3"/>
  <circle cx="50" cy="42" r="9" fill="none" stroke="#1f2937" stroke-width="3"/>
  <path d="M14 44 L30 40 L40 26 L50 42 M30 40 L36 26 M40 26 L42 16" fill="none" stroke="#1f2937" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`,
  fold: `
  <circle cx="20" cy="44" r="8" fill="none" stroke="#1f2937" stroke-width="3"/>
  <circle cx="44" cy="44" r="8" fill="none" stroke="#1f2937" stroke-width="3"/>
  <path d="M20 44 L32 34 L44 44 M32 34 L38 14 M26 22h8" fill="none" stroke="#COLOR" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`,
  speed: BIKE('M18 42 L25 24 L43 22 L46 42 M25 24 L32 42 L43 22 M43 22 L42 16'),
  battery: `
  <rect x="20" y="12" width="24" height="40" rx="5" fill="#COLOR"/>
  <rect x="27" y="8" width="10" height="6" rx="1.5" fill="#1f2937"/>
  <path d="M33 22 L27 33 H33 L30 43 L38 30 H32 Z" fill="#ffffff"/>`,
  lock: `
  <path d="M22 30 V22 a10 10 0 0 1 20 0 V30" fill="none" stroke="#1f2937" stroke-width="4"/>
  <rect x="16" y="29" width="32" height="24" rx="4" fill="#COLOR"/>
  <circle cx="32" cy="40" r="3.5" fill="#ffffff"/>`,
  bag: `
  <path d="M24 18 a8 8 0 0 1 16 0" fill="none" stroke="#1f2937" stroke-width="3"/>
  <rect x="14" y="18" width="36" height="34" rx="6" fill="#COLOR"/>
  <path d="M14 30 H50" stroke="#ffffff" stroke-width="2.5"/>`,
  cover: `
  <path d="M10 44 Q12 18 32 16 Q52 18 54 44 Z" fill="#COLOR"/>
  <path d="M10 44 H54" stroke="#1f2937" stroke-width="3" stroke-linecap="round"/>`,
  seat: `
  <path d="M20 14 H42 a4 4 0 0 1 4 4 V36 H24 a4 4 0 0 1 -4 -4 Z" fill="#COLOR"/>
  <path d="M18 38 H48 V44 H18 Z" fill="#1f2937"/>
  <path d="M24 44 V52 M42 44 V52" stroke="#1f2937" stroke-width="3"/>`,
  helmet: `
  <path d="M10 40 Q10 16 34 16 Q56 16 56 38 L44 40 Z" fill="#COLOR"/>
  <path d="M10 40 H44" stroke="#1f2937" stroke-width="3" stroke-linecap="round"/>
  <path d="M24 22 L30 30 M34 20 L38 30" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round"/>`,
  service: `
  <path d="M22 44 L38 28 a8 8 0 1 1 6 -12 l-6 6 l4 4 l6 -6 a8 8 0 0 1 -12 6 L20 46 Z" fill="#COLOR"/>`,
  charger: `
  <rect x="16" y="18" width="30" height="24" rx="4" fill="#COLOR"/>
  <path d="M46 30 H52 V44 a6 6 0 0 1 -12 0" fill="none" stroke="#1f2937" stroke-width="3"/>
  <path d="M30 22 L25 31 H31 L28 38 L35 28 H29 Z" fill="#ffffff"/>`,
  mount: `
  <rect x="22" y="10" width="20" height="34" rx="4" fill="#1f2937"/>
  <rect x="25" y="14" width="14" height="24" rx="1.5" fill="#COLOR"/>
  <path d="M14 50 H50" stroke="#1f2937" stroke-width="4" stroke-linecap="round"/>
  <path d="M32 44 V50" stroke="#1f2937" stroke-width="4"/>`,
}

/** A 64×64 thumbnail of `kind` in `color` on a light tint. */
const thumbnail = (kind, color, tint) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${tint}"/>${DRAWINGS[kind].replaceAll('#COLOR', color)}</svg>`,
  )}`

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

/** How each product looks, its brand and variants, by SKU. */
const LOOK = {
  'VV-STAD-S8': ['city', '#0f766e', '#ccfbf1', 9],
  'VV-TREK-T10': ['trekking', '#1d4ed8', '#dbeafe', 6],
  'VV-CARGO-C2': ['cargo', '#b45309', '#fef3c7', 3],
  'VV-FOLD-F1': ['fold', '#be123c', '#ffe4e6', 2],
  'VV-SPEED-S45': ['speed', '#111827', '#e5e7eb', 4],
  'VV-BAT-625': ['battery', '#0f766e', '#f1f5f9', 0],
  'VV-LOCK-FR': ['lock', '#475569', '#f1f5f9', 0],
  'VV-PANNIER': ['bag', '#15803d', '#ecfdf5', 2],
  'VV-CARGO-RAIN': ['cover', '#0369a1', '#e0f2fe', 0],
  'VV-SEAT-KID': ['seat', '#c2410c', '#ffedd5', 0],
  'VV-HELMET-AERO': ['helmet', '#7c3aed', '#ede9fe', 3],
  'VV-SERVICE-PLUS': ['service', '#0f766e', '#f0fdfa', 0],
  'VV-CHARGER-6A': ['charger', '#334155', '#f1f5f9', 0],
  'VV-MOUNT-PHONE': ['mount', '#0ea5e9', '#f0f9ff', 0],
  'VV-CARGO-C2-FAM': ['cargo', '#15803d', '#dcfce7', 2],
}

const EXTRA = [
  { sku: 'VV-CHARGER-6A', name: 'Fast charger, 6 A', kind: 'Accessory', price: 159, stock: 64, category: 'Batteries & chargers' },
  { sku: 'VV-MOUNT-PHONE', name: 'Phone mount for the stem', kind: 'Accessory', price: 39, stock: 211, category: 'Accessories' },
  { sku: 'VV-CARGO-C2-FAM', name: 'Velvoort Cargo C2 Family', kind: 'Cargo e-bike', price: 5390, stock: 0, category: 'Cargo', status: 'draft' },
]

const LOW_STOCK = { 'VV-CARGO-C2': 40, 'VV-SPEED-S45': 15 }

export const products = [...PRODUCTS, ...EXTRA].map((p, i) => {
  const [kind, color, tint, variantCount] = LOOK[p.sku]
  return {
    id: `prod_${i + 1}`,
    name: p.name,
    sku: p.sku,
    barcode: `87194021${String(i + 1).padStart(5, '0')}`,
    price: p.price,
    costPrice: Math.round(p.price * 0.52 * 100) / 100,
    currency: 'EUR',
    trackInventory: p.kind !== 'Service plan',
    lowStockThreshold: LOW_STOCK[p.sku] ?? 20,
    inventoryQuantity: p.stock ?? 0,
    status: p.status ?? 'active',
    brand: 'Velvoort',
    vendor: null,
    vatCategory: 'standard',
    hasVariants: variantCount > 0,
    variantCount,
    options: [],
    images: [],
    featuredImageUrl: thumbnail(kind, color, tint),
    description: null,
    createdAt: daysAgo(300 - i * 9),
    updatedAt: daysAgo(1 + (i % 9)),
  }
})

// The city bike: three frame sizes in three colours.
const STAD = products.find((p) => p.sku === 'VV-STAD-S8')
const SIZES = ['S', 'M', 'L']
const COLOURS = [
  ['Moss green', 'GRN'],
  ['Night blue', 'BLU'],
  ['Chalk white', 'WHT'],
]
const STAD_STOCK = [12, 21, 9, 18, 26, 14, 7, 15, 20]
STAD.options = [
  { name: 'Frame size', values: SIZES },
  { name: 'Colour', values: COLOURS.map(([c]) => c) },
]
STAD.inventoryQuantity = STAD_STOCK.reduce((a, b) => a + b, 0)
const variants = SIZES.flatMap((size, si) =>
  COLOURS.map(([colour, code], ci) => {
    const i = si * COLOURS.length + ci
    return {
      id: `pvar_${i + 1}`,
      productId: STAD.id,
      name: `${size} / ${colour}`,
      sku: `VV-STAD-S8-${size}-${code}`,
      barcode: `871940218${String(40 + i).padStart(3, '0')}`,
      optionValues: { 'Frame size': size, Colour: colour },
      price: size === 'L' ? '2549.00' : null,
      currency: 'EUR',
      vatCategory: null,
      status: 'active',
      position: i,
      inventoryQuantity: STAD_STOCK[i],
      createdAt: daysAgo(200),
      updatedAt: daysAgo(2),
    }
  }),
)

const warehouses = [
  { id: 'wh_utrecht', name: 'Utrecht, Kanaalweg' },
  { id: 'wh_venlo', name: 'Venlo fulfilment centre' },
]
const stadStock = [
  { id: 'inv_1', productId: STAD.id, variantId: null, warehouseId: 'wh_utrecht', warehouseName: warehouses[0].name, quantityOnHand: 58, quantityAvailable: 52, quantityReserved: 6, updatedAt: hoursAgo(5) },
  { id: 'inv_2', productId: STAD.id, variantId: null, warehouseId: 'wh_venlo', warehouseName: warehouses[1].name, quantityOnHand: 84, quantityAvailable: 79, quantityReserved: 5, updatedAt: hoursAgo(5) },
]

// ---------------------------------------------------------------------------
// Orders: riders from the webshop, and dealers and fleets ordered by hand
// ---------------------------------------------------------------------------

const orderNo = (n) => `${REFERENCES.orderPrefix}${REFERENCES.firstOrder + n}`
const dealer = (id) => CUSTOMERS.find((c) => c.id === id).name
const rider = (i) => RIDERS[i].name

const order = (n, customerName, status, paymentStatus, fulfillmentStatus, total, createdAt, source = 'storefront') => ({
  id: `ord_${n}`,
  orderNumber: orderNo(n),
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
  orders: { total: 2846, open: 23, awaitingFulfilment: 14, unpaid: 4 },
  revenueLast30Days: [{ currency: 'EUR', orders: 212, revenue: '418736.50' }],
  recentOrders: [
    order(19, rider(0), 'confirmed', 'paid', 'unfulfilled', '2628.00', minutesAgo(18)),
    order(18, dealer('cus_velolumiere'), 'pending', 'pending', 'unfulfilled', '18436.80', hoursAgo(1), 'manual'),
    order(17, rider(1), 'confirmed', 'paid', 'unfulfilled', '3437.00', hoursAgo(3)),
    order(16, rider(6), 'processing', 'paid', 'partial', '5129.00', hoursAgo(6)),
    order(15, rider(2), 'completed', 'paid', 'fulfilled', '208.00', hoursAgo(9)),
    order(14, dealer('cus_bloom'), 'processing', 'paid', 'partial', '19549.97', daysAgo(1), 'manual'),
    order(13, rider(3), 'completed', 'paid', 'fulfilled', '2499.00', daysAgo(1)),
    order(12, rider(4), 'completed', 'paid', 'fulfilled', '1999.00', daysAgo(2)),
  ],
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

const category = (id, name, parentId, depth, extra = {}) => ({
  id,
  name,
  slug: name.toLowerCase().replaceAll('&', 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  description: null,
  parentId,
  path: null,
  depth,
  type: 'manual',
  rules: null,
  rulesMatch: null,
  isActive: true,
  sortOrder: 'manual',
  publishedAt: daysAgo(200),
  createdAt: daysAgo(260),
  updatedAt: daysAgo(12),
  children: [],
  ...extra,
})
const node = (cat, children = []) => ({ ...cat, children })
const categoryTree = [
  node(category('cat_ebikes', 'E-bikes', null, 0), [
    node(category('cat_city', 'City', 'cat_ebikes', 1)),
    node(category('cat_trekking', 'Trekking', 'cat_ebikes', 1)),
    node(category('cat_cargo', 'Cargo', 'cat_ebikes', 1)),
    node(category('cat_folding', 'Folding', 'cat_ebikes', 1)),
    node(category('cat_speed', 'Speed pedelecs', 'cat_ebikes', 1)),
  ]),
  node(category('cat_acc', 'Accessories', null, 0), [
    node(category('cat_batteries', 'Batteries & chargers', 'cat_acc', 1)),
    node(category('cat_locks', 'Locks', 'cat_acc', 1)),
    node(category('cat_bags', 'Bags & panniers', 'cat_acc', 1)),
    node(category('cat_kids', 'Child seats', 'cat_acc', 1)),
    node(category('cat_helmets', 'Helmets', 'cat_acc', 1)),
  ]),
  node(category('cat_service', 'Service plans', null, 0)),
  node(
    category('cat_new', 'New for 2027', null, 0, {
      type: 'automated',
      rules: [{ column: 'tag', relation: 'equals', condition: '2027' }],
      rulesMatch: 'all',
    }),
  ),
  node(category('cat_winter', 'Winter sale', null, 0, { isActive: false, publishedAt: null })),
]

const handlers = [
  ['GET /api/commerce/overview', () => ({ data: overview })],
  ['GET /api/products', () => list(products)],
  [/^GET \/api\/products\/prod_\d+$/, ({ url }) => ({ data: products.find((p) => url.pathname.endsWith(`/${p.id}`)) })],
  [`GET /api/products/${STAD.id}/variants`, () => ({ data: variants })],
  [/^GET \/api\/products\/prod_\d+\/variants$/, () => ({ data: [] })],
  ['GET /api/inventory', ({ url }) => list(url.searchParams.get('productId') === STAD.id ? stadStock : [])],
  ['GET /api/inventory-movements', () => list([])],
  ['GET /api/categories/tree', () => ({ data: categoryTree })],
]

/** Parks the mouse on the empty part of the top bar, so no row shows its hover state. */
const restMouse = async (page) => page.mouse.move(700, 30)

export default [
  appShot('weldcommerce', 1, 'The webshop overview: revenue over 30 days, open orders and the latest orders from riders and dealers', '/weldcommerce', `text=${orderNo(19)}`, {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldcommerce', 2, 'The product catalogue: e-bikes and accessories with price, variants and stock', '/weldcommerce/products', `text=${STAD.name}`, {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldcommerce', 3, 'The Stad S8 city bike with its nine variants by frame size and colour, each with its own stock', '/weldcommerce/products', `text=${STAD.name}`, {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.locator('span.truncate.font-medium', { hasText: new RegExp(`^${STAD.name}$`) }).first().click({ force: true })
      await page.getByRole('tab', { name: 'Variants' }).click()
      await page.getByText('VV-STAD-S8-L-WHT').waitFor()
      await page.waitForTimeout(500)
      await restMouse(page)
    },
  }),
  appShot('weldcommerce', 4, 'Categories for the webshop: e-bikes, accessories and service plans, and one filled automatically', '/weldcommerce/categories', 'text=Speed pedelecs', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
]

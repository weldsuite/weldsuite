// WeldCommerce's own screens for its assistant: Today, orders and what happens
// to them, an order read from an email, new products from a price list, offers,
// questions about sales and what was done for you (`/api/commerce-assistant`).
import { daysAgo, hoursAgo, list, minutesAgo } from './shot.mjs'

const item = (id, name, sku) => ({ productId: id, variantId: null, name, sku, imageUrl: null })
const MUG = item('prod_1', 'Stoneware mug, sand', 'MUG-SND-350')
const BOWLS = item('prod_8', 'Ceramic bowl set (4)', 'BWL-SET-4')
const BOARD = item('prod_4', 'Oak serving board, large', 'BRD-OAK-L')
const CARAFE = item('prod_6', 'Glass carafe, 1 litre', 'CRF-GLS-1L')
const POT = item('prod_10', 'Enamel coffee pot', 'POT-ENM-01')
const WRAPS = item('prod_9', 'Beeswax food wraps (3)', 'WRP-BEE-3')
const APRON = item('prod_7', 'Cotton apron, charcoal', 'APR-CHR-01')

/** An ISO date `d` days from today. */
const day = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)

const question = (n, customerName, total, rest) => ({
  orderId: `ord_${n}`,
  orderNumber: `WC-${1040 + n}`,
  customerName,
  customerEmail: null,
  total,
  currency: 'EUR',
  since: hoursAgo(20 - n),
  mine: true,
  ...rest,
})
export const questions = [
  question(8, 'Studio Verde', 1240, {
    id: 'approval:ord_8',
    kind: 'approval',
    customerEmail: 'orders@studioverde.example',
    companyId: 'co_1',
    companyName: 'Studio Verde',
    reason: 'company_threshold',
    limit: 1000,
    open: 460,
    creditLimit: 5000,
    invoicesPaid: 14,
    paidEarlyDays: 3,
  }),
  question(7, 'Tom de Vries', 49, {
    id: 'address:ord_7',
    kind: 'address',
    customerEmail: 'tom@example.com',
    address: { address1: 'Lijnbaan', address2: null, city: 'Rotterdam', postalCode: '3012 EJ', country: 'NL' },
    problem: 'no_house_number',
  }),
  question(2, 'Daniel Okafor', 18.5, { id: 'payment:ord_2', kind: 'payment_failed', customerEmail: 'daniel@example.com', failedAt: hoursAgo(30), linkSentAt: null }),
]

const row = (n, customerName, city, total, now, extra = {}) => ({
  id: `ord_${n}`,
  orderNumber: `WC-${1040 + n}`,
  customerName,
  city,
  business: false,
  channelName: 'Acme Studio shop',
  source: 'storefront',
  total,
  currency: 'EUR',
  createdAt: hoursAgo((9 - n) * 5),
  now,
  waits: false,
  ...extra,
})
const orders = [
  row(8, 'Studio Verde', 'Utrecht', 1240, { code: 'waits_approval' }, { waits: true, business: true, channelName: 'Wholesale' }),
  row(7, 'Tom de Vries', 'Rotterdam', 49, { code: 'waits_address' }, { waits: true }),
  row(6, 'Lena Hoffmann', 'Berlin', 86.5, { code: 'picking', round: 12 }),
  row(5, 'Claire Dubois', 'Lyon', 127.45, { code: 'ready_to_pick' }),
  row(4, 'Marco Bellini', 'Milan', 64, { code: 'shipped', carrier: 'PostNL', trackingUrl: null, at: hoursAgo(6) }),
  row(3, 'Sofia Marino', 'Rome', 27.5, { code: 'waits_stock', itemName: CARAFE.name, expectedOn: day(4) }),
  row(2, 'Daniel Okafor', 'Amsterdam', 18.5, { code: 'payment_failed', linkSentAt: null }, { waits: true }),
  row(1, 'Yuki Tanaka', 'Ghent', 96.45, { code: 'delivered', at: daysAgo(1) }),
]

const done = [
  { id: 'd1', what: 'sent_payment_link', why: 'payment_failed', params: { orderNumber: 'WC-1038', customer: 'Noor Jansen' }, entityType: 'order', entityId: 'ord_x', at: minutesAgo(95), canUndo: false, undone: false },
  { id: 'd2', what: 'approved_order', why: 'good_customer', params: { orderNumber: 'WC-1036', company: 'Hotel Aurora', total: 1080, limit: 1000, currency: 'EUR' }, entityType: 'order', entityId: 'ord_y', at: hoursAgo(20), canUndo: false, undone: false },
  { id: 'd3', what: 'started_offer', why: 'you_said', params: { product: WRAPS.name, percent: 15, until: day(20) }, entityType: 'discount', entityId: 'disc_1', at: daysAgo(2), canUndo: true, undone: false },
]

const offerRow = (id, it, reason, units, leftOver, until) => ({ id, item: it, reason, units, leftOver, until })
const offers = [
  offerRow('expires:prod_9', WRAPS, 'expires', 206, 88, day(45)),
  offerRow('stands_still:prod_4', BOARD, 'stands_still', 12, 9, day(60)),
]
const offer = {
  ...offers[0],
  currency: 'EUR',
  price: 16.5,
  cost: 7.4,
  perDay: 2.6,
  neededPerDay: 4.6,
  earlier: { percent: 15, times: 1.8, name: 'Spring sale' },
  options: [
    { code: 'nothing', percent: 0, sold: 118, leftOver: 88, unitPrice: 16.5, earned: 84.69, best: false },
    { code: 'discount', percent: 15, sold: 206, leftOver: 0, unitPrice: 14.03, earned: 863.6, best: true },
    { code: 'discount', percent: 25, sold: 206, leftOver: 0, unitPrice: 12.38, earned: 583.3, best: false },
  ],
}

const productRow = (it, categoryName, price, margin, free, sold30, help, status = 'active') => ({
  item: it,
  categoryName,
  status,
  price,
  currency: 'EUR',
  margin,
  free,
  sold30,
  channels: ['Acme Studio shop'],
  help,
})
const productRows = [
  productRow(CARAFE, 'Tableware', 27.5, 46, 0, 31, 'on_its_way'),
  productRow(BOARD, 'Kitchen', 49, 38, 12, 1, 'offer'),
  productRow(APRON, 'Kitchen', 39, 52, 54, 18, 'short_text'),
  productRow(BOWLS, 'Tableware', 64, 12, 19, 22, 'low_margin'),
  productRow(MUG, 'Tableware', 18.5, 55, 142, 96, 'none'),
  productRow(POT, 'Kitchen', 45, 50, 7, 0, 'ready_draft', 'draft'),
]

export const batch = {
  id: 'batch_1',
  source: 'price list spring.pdf',
  at: hoursAgo(3),
  products: [
    {
      id: 'prod_21',
      name: 'Terracotta vase, 24 cm',
      sku: 'VAS-TER-24',
      barcode: '8712345000219',
      description: 'A hand-thrown terracotta vase with a matt outside and a glazed inside, so it holds water. 24 cm high.',
      price: 34.5,
      costPrice: 13.8,
      currency: 'EUR',
      margin: 52,
      usualMargin: 51,
      categoryId: 'cat_1',
      categoryName: 'Tableware',
      vatCategory: 'standard',
      hsCode: '6913.90',
      imageUrl: null,
      sources: { name: 'list', sku: 'list', barcode: 'list', costPrice: 'list', price: 'like_others', description: 'written', category: 'like_others', vatCategory: 'rule', hsCode: 'guess' },
      check: ['hsCode', 'image'],
    },
    {
      id: 'prod_22',
      name: 'Terracotta vase, 32 cm',
      sku: 'VAS-TER-32',
      barcode: '8712345000226',
      description: 'The tall one of the pair. 32 cm high, glazed inside.',
      price: 46,
      costPrice: 18.9,
      currency: 'EUR',
      margin: 50,
      usualMargin: 51,
      categoryId: 'cat_1',
      categoryName: 'Tableware',
      vatCategory: 'standard',
      hsCode: '6913.90',
      imageUrl: null,
      sources: { name: 'list', sku: 'list', barcode: 'list', costPrice: 'list', price: 'like_others', description: 'written', category: 'like_others', vatCategory: 'rule', hsCode: 'guess' },
      check: ['hsCode', 'image'],
    },
  ],
  known: [{ productId: 'prod_8', name: BOWLS.name }],
  repeated: 0,
}

export const EMAIL = `Hi,

Could you send us 12 of the sand mugs and 4 bowl sets? And two of the oak boards.
We need them before the 14th. Please send an invoice as usual, our reference is KV-228.

Kind regards,
Mila Verhoeven
Studio Verde`
const orderIdea = {
  sourceText: EMAIL,
  customer: { kind: 'company', id: 'co_1', name: 'Studio Verde', email: 'mila@studioverde.example', paymentTermsDays: 30, open: 460, creditLimit: 5000 },
  customerCandidates: [],
  sender: { name: 'Mila Verhoeven', email: 'mila@studioverde.example' },
  lines: [
    { quote: '12 of the sand mugs', item: MUG, candidates: [], sure: true, because: 'name', quantity: 12, unitPrice: 13.76, free: 142 },
    { quote: '4 bowl sets', item: BOWLS, candidates: [], sure: true, because: 'bought_before', quantity: 4, unitPrice: 47.6, free: 19 },
    { quote: 'two of the oak boards', item: BOARD, candidates: [BOARD, item('prod_5', 'Oak serving board, small', 'BRD-OAK-S')], sure: false, because: null, quantity: 2, unitPrice: 36.45, free: 12 },
  ],
  wantedBy: { date: day(9), quote: 'before the 14th' },
  onInvoice: true,
  reference: 'KV-228',
  note: null,
  currency: 'EUR',
}

const answer = {
  analysis: 'last_week',
  finding: 'higher',
  params: { difference: 412.5, currency: 'EUR' },
  chart: {
    kind: 'bar',
    unit: 'money',
    currency: 'EUR',
    points: [980, 1040, 905, 1120, 1010, 1085, 1090, 1480].map((value, i) => ({ label: day(-7 * (8 - i)), value, marked: i === 7 })),
  },
  figures: [],
  rows: [[4, 176], [5, 212.5], [9, 398], [6, 241], [4, 158.5], [5, 187], [3, 107]].map((values, i) => ({ id: day(i - 7), name: day(i - 7), detail: null, values, marked: i === 2 })),
  explanation: 'One day did most of it: nine orders, against four on a usual day. The other days sold as they always do.',
  next: ['per_channel', 'margins', 'sells_together'],
}

const settings = { tasks: { paymentLinks: 'auto', goodCustomers: 'ask', shopAssistant: 'ask' }, limits: { overLimit: 10 }, people: { orders: [], products: [], shop: [] }, fallbackDays: 1 }

export const assistantRoutes = [
  [
    'GET /api/commerce-assistant/today',
    () => ({
      data: {
        yesterday: { revenue: 1184.2, orders: 14, currency: 'EUR', usual: 'higher' },
        lastWeek: 'higher',
        orders: { waiting: questions.length, goingOut: 9, first: questions[0] },
        newProducts: { count: batch.products.length, source: batch.source, batchId: batch.id },
        offer: { count: offers.length, first: offers[0] },
        products: { couldDoBetter: 4 },
        done: { count: 2, latest: done.slice(0, 2) },
        empty: false,
      },
    }),
  ],
  ['GET /api/commerce-assistant/settings', () => ({ data: settings })],
  ['GET /api/commerce-assistant/questions', () => ({ data: questions })],
  ['GET /api/commerce-assistant/orders', ({ url }) => list(url.searchParams.get('view') === 'waiting' ? orders.filter((o) => o.waits) : orders.filter((o) => o.now.code !== 'delivered'))],
  ['GET /api/commerce-assistant/orders/counts', () => ({ data: { open: 7, waiting: 3 } })],
  ['GET /api/commerce-assistant/done', () => ({ data: { items: done, hasMore: false, sinceYesterday: 2 } })],
  ['GET /api/commerce-assistant/offers', () => ({ data: offers })],
  [/^GET \/api\/commerce-assistant\/offers\/.+$/, () => ({ data: offer })],
  ['GET /api/commerce-assistant/products', () => list(productRows)],
  ['GET /api/commerce-assistant/products/summary', () => ({ data: { all: 48, better: 4, draft: 1, help: { offer: 1, short_text: 1, low_margin: 1, ready_draft: 1 } } })],
  ['GET /api/commerce-assistant/new-products', () => ({ data: [{ id: batch.id, source: batch.source, at: batch.at, count: batch.products.length }] })],
  [/^GET \/api\/commerce-assistant\/new-products\/.+$/, () => ({ data: batch })],
  ['POST /api/commerce-assistant/order-ideas', () => ({ data: orderIdea })],
  ['POST /api/commerce-assistant/ask', () => ({ data: answer })],
]

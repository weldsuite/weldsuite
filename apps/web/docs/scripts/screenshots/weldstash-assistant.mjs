// WeldStash's own screens for its assistant: Today, questions, buying, stock and
// what happens next, picking rounds, packing, counting, receiving, the warehouse
// map, questions about the stock and what was done (`/api/stash-assistant`).
import { daysAgo, hoursAgo, list } from './shot.mjs'

const item = (n, name, sku) => ({ productId: `prod_${n}`, variantId: null, name, sku, imageUrl: null })
const MUG = item(1, 'Stoneware mug, sand', 'MUG-SND-350')
const SLATE = item(2, 'Stoneware mug, slate', 'MUG-SLT-350')
const TOWEL = item(3, 'Linen tea towel, olive', 'TWL-OLV-01')
const BOARD = item(4, 'Oak serving board, large', 'BRD-OAK-L')
const CARAFE = item(6, 'Glass carafe, 1 litre', 'CRF-GLS-1L')
const APRON = item(7, 'Cotton apron, charcoal', 'APR-CHR-01')
const BOWLS = item(8, 'Ceramic bowl set (4)', 'BWL-SET-4')
const WRAPS = item(9, 'Beeswax food wraps (3)', 'WRP-BEE-3')
const barcode = (it) => ({ ...it, barcode: `87123450${it.productId.slice(5).padStart(4, '0')}` })

/** An ISO date `d` days from today. */
const day = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)

const settings = {
  tasks: { smallCounts: 'auto', oldestFirst: 'ask' },
  limits: { countValue: 10 },
  people: { stock: [], buying: [], shipping: [] },
  fallbackDays: 2,
  currency: 'EUR',
}

export const questions = [
  {
    id: 'count:cci_1',
    kind: 'count_difference',
    area: 'stock',
    item: TOWEL,
    since: hoursAgo(3),
    mine: true,
    locationCode: 'A-02-3',
    expected: 88,
    counted: 82,
    difference: -6,
    value: 40.38,
    currency: 'EUR',
    countedAt: hoursAgo(3),
    countedByName: 'Sam de Vries',
    movedSince: { date: day(-24), picked: 41, received: 60 },
  },
  {
    id: 'expiry:prod_9',
    kind: 'expires_first',
    area: 'stock',
    item: WRAPS,
    since: daysAgo(1),
    mine: true,
    inStock: 206,
    expiring: 120,
    expiresOn: day(45),
    expiringLocationCode: 'C-01-1',
    otherLocationCode: 'B-03-2',
  },
  {
    id: 'parcel:par_1',
    kind: 'parcel_still',
    area: 'shipping',
    item: null,
    since: daysAgo(1),
    mine: true,
    parcelId: 'par_1',
    orderId: 'ord_31',
    orderNumber: 'WC-1031',
    customerName: 'Lena Hoffmann',
    customerEmail: 'lena@example.com',
    city: 'Berlin',
    carrier: 'PostNL',
    trackingNumber: '3SABCD1234567',
    trackingUrl: 'https://example.com/track',
    lastScanAt: daysAgo(4),
    expectedOn: day(-2),
    daysStill: 4,
  },
]

const soonest = [
  { ...CARAFE, daysLeft: 0 },
  { ...SLATE, daysLeft: 4 },
  { ...BOWLS, daysLeft: 9 },
  { ...BOARD, daysLeft: 12 },
]

const done = [
  { id: 'd_1', what: 'booked_count', why: 'small_difference', params: { product: 'Cotton apron, charcoal', location: 'B-01-2', expected: 55, counted: 54, value: 17.55 }, entityType: null, entityId: null, at: hoursAgo(2), canUndo: true, undone: false },
  { id: 'd_2', what: 'oldest_first', why: 'expiry_rule', params: { count: 3, product: 'Beeswax food wraps (3)' }, entityType: null, entityId: null, at: hoursAgo(20), canUndo: false, undone: false },
  { id: 'd_3', what: 'answered_count', why: 'you_said', params: { product: 'Stoneware mug, sand', location: 'A-01-1', expected: 144, counted: 142, value: 16.65 }, entityType: null, entityId: null, at: daysAgo(2), canUndo: true, undone: false },
]

const line = (n, it, onHand, perDay, runsOut, quantity, cost, gap, extra = {}) => ({
  planId: `rpl_${n}`,
  item: it,
  onHand,
  perDay,
  runsOutOn: runsOut === null ? null : day(runsOut),
  quantity,
  minOrderQty: 24,
  orderMultiple: 12,
  unitCost: cost,
  enoughForDays: 45,
  arrivesOn: day(10),
  gapDays: gap,
  ...extra,
})
const buying = {
  suppliers: [
    {
      supplierId: 'sup_1',
      name: 'Kleiwerk Pottery',
      currency: 'EUR',
      promisedDays: 7,
      actualDays: 10,
      minimumOrderValue: 250,
      lines: [line(1, SLATE, 23, 5.6, 4, 252, 8.33, 6), line(2, BOWLS, 19, 2.1, 9, 96, 28.8, 1)],
    },
    { supplierId: 'sup_2', name: 'Glas & Co', currency: 'EUR', promisedDays: 5, actualDays: null, minimumOrderValue: null, lines: [line(3, CARAFE, 0, 1.4, 0, 72, 12.4, 5, { arrivesOn: day(5) })] },
  ],
  withoutSupplier: [line(4, APRON, 54, 2.2, 24, 60, null, null, { arrivesOn: day(14) })],
  choice: {
    planId: 'rpl_3',
    item: CARAFE,
    current: { productSupplierId: 'ps_1', supplierId: 'sup_2', supplierName: 'Glas & Co', unitCost: 12.4, currency: 'EUR', days: 5, minOrderQty: 24, soldOutDays: 5 },
    other: { productSupplierId: 'ps_2', supplierId: 'sup_3', supplierName: 'Van Loon Glass', unitCost: 13.1, currency: 'EUR', days: 2, minOrderQty: 12, soldOutDays: 2 },
    reason: 'sooner',
  },
  canWait: { count: 31, soonest: [{ item: BOARD, onHand: 12, perDay: 0.4, runsOutOn: day(30), orderAround: day(18) }, { item: MUG, onHand: 142, perDay: 3.2, runsOutOn: day(44), orderAround: day(33) }] },
  plannedAt: hoursAgo(6),
  enabled: true,
}

const stock = (it, codes, free, daysLeft, state, quantity = null, date = null) => ({ item: it, locationCodes: codes, free, daysLeft, state, quantity, date })
const stockRows = [
  stock(CARAFE, ['A-03-1'], 0, 0, 'sold_out', 72, null),
  stock(SLATE, ['A-01-2'], 23, 4, 'order_now', 252, null),
  stock(WRAPS, ['B-03-2', 'C-01-1'], 206, 79, 'expires', 120, day(45)),
  stock(BOWLS, ['A-02-1'], 19, 9, 'on_its_way', 96, day(6)),
  stock(BOARD, ['B-02-1'], 12, 30, 'watch', null, day(30)),
  stock(APRON, ['B-01-2'], 54, 24, 'fine'),
]
const ahead = Array.from({ length: 31 }, (_, d) => {
  const without = Math.max(0, Math.round(19 - d * 2.1))
  return { date: day(d), without, expected: Math.max(0, Math.round(d >= 6 ? Math.max(0, 19 - 6 * 2.1) + 96 - (d - 6) * 2.1 : 19 - d * 2.1)) }
})
const stockAhead = {
  ...stockRows[3],
  onShelf: 23,
  forOrders: 4,
  onItsWay: 96,
  perDay: 2.1,
  ahead,
  arrivals: [{ date: day(6), quantity: 96, kind: 'ordered', purchaseOrderId: 'po_1', supplierName: 'Kleiwerk Pottery' }],
  runsOutOn: null,
  runsOutWithout: day(9),
  history: [
    { id: 'h_1', at: hoursAgo(5), kind: 'picked', quantity: -2, note: null, userName: 'Noor Jansen', reference: 'WC-1039' },
    { id: 'h_2', at: daysAgo(1), kind: 'counted', quantity: -1, note: 'One was broken', userName: 'Sam de Vries', reference: 'CC-0012' },
    { id: 'h_3', at: daysAgo(12), kind: 'received', quantity: 48, note: null, userName: 'Ravi Patel', reference: 'PO-0029' },
  ],
}

const order = (n, customerName, city, items, boxName) => ({ orderId: `ord_${n}`, orderNumber: `WC-${1000 + n}`, customerName, city, items, carrier: 'PostNL', boxName })
const roundOrders = [
  order(46, 'Lena Hoffmann', 'Berlin', [{ name: MUG.name, quantity: 2 }, { name: TOWEL.name, quantity: 1 }], 'Small box'),
  order(45, 'Claire Dubois', 'Lyon', [{ name: APRON.name, quantity: 1 }], 'Mailer'),
  order(43, 'Sofia Marino', 'Rome', [{ name: WRAPS.name, quantity: 3 }], 'Mailer'),
]
const rounds = {
  warehouse: { id: 'wh_1', name: 'Amsterdam' },
  rounds: [
    { id: 'proposed:1', number: 12, status: 'proposed', kind: 'small', orders: roundOrders, stops: 5, minutes: 9, assignedToName: null },
    { id: 'proposed:2', number: 13, status: 'proposed', kind: 'fragile', orders: [order(44, 'Marco Bellini', 'Milan', [{ name: BOWLS.name, quantity: 1 }], 'Large box')], stops: 1, minutes: 3, assignedToName: null },
    { id: 'rnd_11', number: 11, status: 'picking', kind: 'mixed', orders: [order(40, 'Hotel Aurora', 'Antwerp', [{ name: MUG.name, quantity: 24 }], 'Large box')], stops: 1, minutes: 4, assignedToName: 'Noor Jansen' },
  ],
  leftOut: [
    { orderId: 'ord_48', orderNumber: 'WC-1048', customerName: 'Studio Verde', reason: 'approval', itemName: null, expectedOn: null },
    { orderId: 'ord_42', orderNumber: 'WC-1042', customerName: 'Daniel Okafor', reason: 'unpaid', itemName: null, expectedOn: null },
    { orderId: 'ord_41', orderNumber: 'WC-1041', customerName: 'Yuki Tanaka', reason: 'no_stock', itemName: CARAFE.name, expectedOn: day(5) },
  ],
  toPack: 4,
  sentToday: 11,
}
const box = (number, n, customerName) => ({ number, pickListId: `pl_${number}`, orderId: `ord_${n}`, orderNumber: `WC-${1000 + n}`, customerName })
const walk = {
  id: 'rnd_12',
  number: 12,
  boxes: [box(1, 46, 'Lena Hoffmann'), box(2, 45, 'Claire Dubois'), box(3, 43, 'Sofia Marino')],
  stops: [
    { id: 'pli_1', locationCode: 'A-01-1', item: barcode(MUG), lotNumber: null, expiresOn: null, quantity: 2, done: true, lines: [{ box: 1, pickListId: 'pl_1', itemId: 'pli_1', quantity: 2, picked: 2, short: 0, done: true }] },
    { id: 'pli_2', locationCode: 'A-02-3', item: barcode(TOWEL), lotNumber: null, expiresOn: null, quantity: 3, done: false, lines: [{ box: 1, pickListId: 'pl_1', itemId: 'pli_2', quantity: 1, picked: 0, short: 0, done: false }, { box: 2, pickListId: 'pl_2', itemId: 'pli_4', quantity: 2, picked: 0, short: 0, done: false }] },
    { id: 'pli_3', locationCode: 'C-01-1', item: barcode(WRAPS), lotNumber: 'L-2207', expiresOn: day(45), quantity: 3, done: false, lines: [{ box: 3, pickListId: 'pl_3', itemId: 'pli_3', quantity: 3, picked: 0, short: 0, done: false }] },
  ],
}

const boxes = [
  { id: 'box_1', name: 'Small box', length: 25, width: 20, height: 15, unit: 'cm' },
  { id: 'box_2', name: 'Large box', length: 40, width: 30, height: 30, unit: 'cm' },
]
const packingQueue = [
  { pickListId: 'pl_1', orderId: 'ord_46', orderNumber: 'WC-1046', customerName: 'Lena Hoffmann', boxNumber: 1, roundNumber: 12, items: 3 },
  { pickListId: 'pl_2', orderId: 'ord_45', orderNumber: 'WC-1045', customerName: 'Claire Dubois', boxNumber: 2, roundNumber: 12, items: 2 },
  { pickListId: 'pl_3', orderId: 'ord_43', orderNumber: 'WC-1043', customerName: 'Sofia Marino', boxNumber: 3, roundNumber: 12, items: 3 },
]
const packing = {
  pickListId: 'pl_1',
  orderNumber: 'WC-1046',
  customerName: 'Lena Hoffmann',
  address: { lines: ['Torstraße 140', '10119 Berlin'], country: 'DE' },
  items: [
    { itemId: 'pli_1', item: barcode(MUG), quantity: 2, fragile: true },
    { itemId: 'pli_2', item: barcode(TOWEL), quantity: 1, fragile: false },
  ],
  box: boxes[0],
  boxReason: 'fits',
  otherBoxes: [boxes[1]],
  weight: 1.1,
  weightUnit: 'kg',
}

const PICKS = [96, 74, 41, 18, 6, 3, 52, 33, 12, 9, 2, 0, 64, 21, 8, 5, 1, 0]
const HOLDS = [MUG, SLATE, CARAFE, BOWLS, null, TOWEL, null, APRON, null, BOARD, null, WRAPS, WRAPS, null, null, null, null, null]
const bins = ['A', 'B', 'C'].flatMap((aisle, a) =>
  ['01', '02', '03'].flatMap((rack, r) =>
    ['1', '2'].map((shelf, s) => {
      const n = a * 6 + r * 2 + s
      const holds = HOLDS[n]
      return { id: `loc_${n}`, code: `${aisle}-${rack}-${shelf}`, aisle, rack, shelf, bin: null, sequence: n, units: holds ? 20 + n * 7 : 0, items: holds ? [holds] : [], picks: PICKS[n], lastCountedOn: day(-(n * 9 + 3)) }
    }),
  ),
)
const warehouse = {
  warehouse: { id: 'wh_1', name: 'Amsterdam' },
  warehouses: [{ id: 'wh_1', name: 'Amsterdam' }],
  bins,
  binsInUse: 10,
  picksYesterday: 38,
  lastCountedAll: day(-74),
  walk: ['loc_0', 'loc_3', 'loc_12'],
  moves: [{ id: 'mv_1', item: WRAPS, from: { id: 'loc_12', code: 'C-01-1' }, to: { id: 'loc_4', code: 'A-03-1' }, quantity: 120, picks: 64 }],
}

const countRound = {
  id: 'cc_1',
  countNumber: 'CC-0014',
  warehouseName: 'Amsterdam',
  lines: [
    { id: 'cci_1', locationCode: 'A-01-1', item: barcode(MUG), lotNumber: null, counted: 142 },
    { id: 'cci_2', locationCode: 'A-02-3', item: barcode(TOWEL), lotNumber: null, counted: null },
    { id: 'cci_3', locationCode: 'C-01-1', item: barcode(WRAPS), lotNumber: 'L-2207', counted: null },
  ],
}

const answer = {
  analysis: 'ran_out',
  finding: 'late_supplier',
  params: { product: CARAFE.name, supplier: 'Glas & Co', promised: 5, actual: 11, times: 3 },
  chart: { kind: 'bar', unit: 'days', currency: null, points: [{ label: 'Glas & Co', value: 11, marked: true }, { label: 'Kleiwerk Pottery', value: 10, marked: false }, { label: 'Van Loon Glass', value: 3, marked: false }] },
  figures: [
    { code: 'times', value: 5, unit: 'pieces' },
    { code: 'products', value: 3, unit: 'pieces' },
  ],
  rows: [
    { id: 'prod_6', name: CARAFE.name, detail: 'late_supplier', values: [3, day(-6)], marked: true },
    { id: 'prod_2', name: SLATE.name, detail: 'sold_faster', values: [1, day(-20)] },
    { id: 'prod_8', name: BOWLS.name, detail: 'not_ordered', values: [1, day(-31)] },
  ],
  explanation: 'The carafe ran out because the supplier took much longer than promised. Ordering earlier, or buying it elsewhere, would prevent this.',
  next: ['late_suppliers', 'standing_still', 'stock_value'],
}

/** A purchase order that is expected today, for Receive. */
const purchaseOrder = {
  id: 'po_1',
  poNumber: 'PO-0031',
  supplierId: 'sup_1',
  supplierName: 'Kleiwerk Pottery',
  status: 'sent',
  currency: 'EUR',
  orderDate: daysAgo(10),
  expectedDeliveryDate: day(0),
  subtotal: 2764.8,
  total: 2764.8,
  items: [
    { id: 'poi_1', productId: 'prod_8', productVariantId: null, name: BOWLS.name, sku: BOWLS.sku, quantityOrdered: 96, quantityReceived: 0, quantityRejected: 0, unitCost: 28.8, lineTotal: 2764.8 },
    { id: 'poi_2', productId: 'prod_2', productVariantId: null, name: SLATE.name, sku: SLATE.sku, quantityOrdered: 48, quantityReceived: 0, quantityRejected: 0, unitCost: 8.33, lineTotal: 399.84 },
  ],
}

const today = {
  shipping: { toPick: 14, toPack: 4, rounds: 2, minutes: 34 },
  buying: { products: 4, suppliers: 3, total: 5756.76, currency: 'EUR', soonest },
  questions: { count: questions.length, first: questions[0] },
  deliveries: [{ id: 'po_1', poNumber: 'PO-0031', supplierName: 'Kleiwerk Pottery', expectedDate: day(0), units: 144, lines: [{ name: BOWLS.name, quantity: 96 }, { name: SLATE.name, quantity: 48 }] }],
  done: { count: 2, latest: done.slice(0, 2) },
  empty: false,
}

const API = '/api/stash-assistant'
export const stashAssistantRoutes = [
  [`GET ${API}/today`, () => ({ data: today })],
  [`GET ${API}/settings`, () => ({ data: settings })],
  [`GET ${API}/questions`, () => ({ data: questions })],
  [`GET ${API}/done`, () => ({ data: { items: done, hasMore: false, sinceYesterday: 2 } })],
  [`GET ${API}/buying`, () => ({ data: buying })],
  [`GET ${API}/stock`, () => list(stockRows)],
  [/^GET \/api\/stash-assistant\/stock\/.+$/, () => ({ data: stockAhead })],
  [`GET ${API}/rounds`, () => ({ data: rounds })],
  [/^GET \/api\/stash-assistant\/rounds\/.+$/, () => ({ data: walk })],
  [`GET ${API}/packing`, () => ({ data: packingQueue })],
  [/^GET \/api\/stash-assistant\/packing\/.+$/, () => ({ data: packing })],
  [`GET ${API}/warehouse`, () => ({ data: warehouse })],
  [`GET ${API}/counts`, () => ({ data: { open: [{ id: 'cc_1', countNumber: 'CC-0014', lines: 3, counted: 1 }], bins: [{ locationId: 'loc_0', code: 'A-01-1', products: 1, lastCountedOn: day(-40) }, { locationId: 'loc_12', code: 'C-01-1', products: 1, lastCountedOn: null }] } })],
  [/^GET \/api\/stash-assistant\/counts\/.+$/, () => ({ data: countRound })],
  [`POST ${API}/ask`, () => ({ data: answer })],
  ['GET /api/purchase-orders', () => list([purchaseOrder])],
  [/^GET \/api\/purchase-orders\/[^/]+\/(items|lines)$/, () => ({ data: purchaseOrder.items })],
  [/^GET \/api\/purchase-orders\/.+$/, () => ({ data: purchaseOrder })],
]

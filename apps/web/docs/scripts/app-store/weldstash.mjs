// WeldStash's App Store images: Velvoort's two warehouses. Stock per product,
// what to reorder from which supplier, the purchase orders, and an order being
// picked. Products and staff from `./company.mjs`; warehouses, suppliers and
// the parts they sell are added here.
import { PRODUCTS, member } from './company.mjs'
import { appShot, daysAgo, daysFromNow, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

const dateOnly = (iso) => iso.slice(0, 10)

const warehouse = (id, name, code, city, isDefault = false) => ({
  id,
  name,
  code,
  city,
  country: 'NL',
  isDefault,
  isActive: true,
  managedByConnectionId: null,
  createdAt: daysAgo(700),
  updatedAt: daysAgo(20),
})
const UTRECHT = warehouse('wh_utrecht', 'Utrecht', 'UTR', 'Utrecht', true)
const VENLO = warehouse('wh_venlo', 'Venlo', 'VNL', 'Venlo')
const warehouses = [UTRECHT, VENLO]

const supplier = (id, companyName, currency, paymentTerms) => ({
  id,
  companyName,
  tradingName: null,
  currency,
  paymentTerms,
  minimumOrderValue: null,
  status: 'active',
  role: 'supplier',
  type: 'company',
  createdAt: daysAgo(600),
  updatedAt: daysAgo(12),
})
const CELLS = supplier('sup_cells', 'Nordzell Batterien', 'EUR', 'Net 30')
const PARTS = supplier('sup_parts', 'Van Rijswijk Fietsdelen', 'EUR', 'Net 14')
const BAGS = supplier('sup_bags', 'Tessuti Vedano', 'EUR', 'Net 30')
const suppliers = [CELLS, PARTS, BAGS]

const productId = (sku) => `prod_${sku}`
const productName = (sku) => PRODUCTS.find((p) => p.sku === sku).name

// ---------------------------------------------------------------------------
// Stock: on hand and allocated per product and warehouse
// ---------------------------------------------------------------------------

const stock = [
  ['VV-STAD-S8', UTRECHT, 96, 14],
  ['VV-STAD-S8', VENLO, 46, 3],
  ['VV-TREK-T10', UTRECHT, 61, 9],
  ['VV-TREK-T10', VENLO, 27, 2],
  ['VV-CARGO-C2', UTRECHT, 37, 11],
  ['VV-FOLD-F1', UTRECHT, 64, 6],
  ['VV-SPEED-S45', UTRECHT, 21, 4],
  ['VV-BAT-625', UTRECHT, 38, 12],
  ['VV-BAT-625', VENLO, 192, 0],
  ['VV-LOCK-FR', UTRECHT, 410, 25],
  ['VV-PANNIER', UTRECHT, 24, 8],
  ['VV-CARGO-RAIN', UTRECHT, 9, 6],
  ['VV-SEAT-KID', UTRECHT, 96, 7],
  ['VV-HELMET-AERO', UTRECHT, 320, 18],
].map(([sku, wh, onHand, allocated], i) => ({
  id: `inv_${i + 1}`,
  productId: productId(sku),
  productName: productName(sku),
  productSku: sku,
  warehouseId: wh.id,
  warehouseName: wh.name,
  locationId: null,
  locationCode: null,
  quantityOnHand: onHand,
  quantityAllocated: allocated,
  quantityAvailable: onHand - allocated,
  quantityIncoming: 0,
  quantityOutgoing: 0,
  status: 'available',
  updatedAt: hoursAgo(i + 1),
}))

// ---------------------------------------------------------------------------
// Replenishment: what to order, by supplier
// ---------------------------------------------------------------------------

/** `perDay` sold on average, so the days of cover and the date it runs out follow from the stock. */
const plan = (n, sku, sup, { onHand, allocated, incoming = 0, perDay, lead, order, cost, multiple = null }) => {
  const available = onHand - allocated
  const cover = Math.floor(available / perDay)
  return {
    id: `plan_${n}`,
    itemKey: `${productId(sku)}::${UTRECHT.id}`,
    productId: productId(sku),
    variantId: null,
    warehouseId: UTRECHT.id,
    runId: 'run_1',
    computedAt: hoursAgo(6),
    method: 'seasonal',
    confidence: 'ok',
    historyDays: 365,
    nonzeroDays: 290,
    avgDailyDemand: String(perDay),
    demandStdDev: '1.4',
    seasonality: null,
    forecast30d: String(perDay * 30),
    forecast90d: String(perDay * 90),
    leadTimeDays: lead,
    reviewPeriodDays: 14,
    serviceLevel: '0.950',
    productSupplierId: `ps_${n}`,
    supplierId: sup.id,
    safetyStock: Math.ceil(perDay * 4),
    reorderPoint: Math.ceil(perDay * (lead + 4)),
    orderUpTo: available + incoming + order,
    onHand,
    allocated,
    incoming,
    openDemand: 0,
    inventoryPosition: available + incoming,
    daysOfCover: String(cover),
    stockoutDate: dateOnly(daysFromNow(cover)),
    suggestedQty: order,
    suggestedValue: String(order * cost),
    reviewStatus: 'open',
    dismissedUntil: null,
    dismissedBy: null,
    dismissedQty: null,
    purchaseOrderId: null,
    productName: productName(sku),
    productSku: sku,
    variantName: null,
    warehouseName: UTRECHT.name,
    warehouseManagedByConnectionId: null,
    supplierName: sup.companyName,
    currency: 'EUR',
    unitCost: String(cost),
    minOrderQty: null,
    orderMultiple: multiple,
  }
}

const plans = [
  plan(1, 'VV-BAT-625', CELLS, { onHand: 38, allocated: 12, perDay: 3.1, lead: 21, order: 120, cost: 318, multiple: 20 }),
  plan(2, 'VV-PANNIER', BAGS, { onHand: 24, allocated: 8, perDay: 1.8, lead: 14, order: 60, cost: 46.5, multiple: 10 }),
  plan(3, 'VV-CARGO-RAIN', BAGS, { onHand: 9, allocated: 6, perDay: 0.7, lead: 14, order: 30, cost: 41, multiple: 10 }),
  plan(4, 'VV-SEAT-KID', PARTS, { onHand: 96, allocated: 7, perDay: 5.2, lead: 10, order: 80, cost: 62 }),
  plan(5, 'VV-LOCK-FR', PARTS, { onHand: 410, allocated: 25, perDay: 19, lead: 10, order: 300, cost: 27.4, multiple: 50 }),
  plan(6, 'VV-HELMET-AERO', PARTS, { onHand: 320, allocated: 18, perDay: 13.5, lead: 10, order: 200, cost: 24.9, multiple: 25 }),
]

const settings = {
  id: 'stash_settings',
  replenishmentEnabled: true,
  defaultServiceLevel: '0.950',
  defaultReviewPeriodDays: 14,
  lookbackDays: 365,
  defaultLeadTimeDays: 14,
  demandWarehouseId: UTRECHT.id,
  historyCutoverDate: null,
  runHourUtc: 3,
}
const run = {
  id: 'run_1',
  trigger: 'schedule',
  status: 'done',
  startedAt: hoursAgo(6),
  finishedAt: hoursAgo(6),
  itemsPlanned: 14,
  itemsToReorder: plans.length,
  error: null,
  startedBy: null,
  createdAt: hoursAgo(6),
}

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

const purchaseOrder = (n, sup, wh, status, { lines, ordered, received = 0, total, expected, created }) => ({
  id: `po_${n}`,
  poNumber: `PO-2026-0${n}`,
  supplierId: sup.id,
  supplierName: sup.companyName,
  warehouseId: wh.id,
  warehouseName: wh.name,
  status,
  orderDate: status === 'draft' ? null : daysAgo(created),
  expectedDate: expected === null ? null : daysFromNow(expected),
  receivedDate: status === 'received' ? daysAgo(2) : null,
  currency: 'EUR',
  subtotal: String(total),
  taxTotal: '0',
  shippingTotal: '0',
  discountTotal: '0',
  total: String(total),
  itemCount: lines,
  totalQuantityOrdered: ordered,
  totalQuantityReceived: received,
  paymentTerms: sup.paymentTerms,
  supplierNotes: null,
  internalNotes: null,
  approvedBy: null,
  approvedAt: null,
  createdBy: member('usr_pieter').id,
  metadata: null,
  createdAt: daysAgo(created),
  updatedAt: hoursAgo(created),
})

const purchaseOrders = [
  purchaseOrder(148, CELLS, UTRECHT, 'draft', { lines: 1, ordered: 120, total: 38160, expected: 21, created: 0.1 }),
  purchaseOrder(147, BAGS, UTRECHT, 'draft', { lines: 2, ordered: 90, total: 4020, expected: 14, created: 0.1 }),
  purchaseOrder(146, PARTS, UTRECHT, 'pending', { lines: 4, ordered: 340, total: 11286.5, expected: 10, created: 1 }),
  purchaseOrder(145, CELLS, VENLO, 'approved', { lines: 2, ordered: 160, total: 49720, expected: 18, created: 3 }),
  purchaseOrder(144, PARTS, VENLO, 'ordered', { lines: 6, ordered: 720, total: 18942, expected: 4, created: 7 }),
  purchaseOrder(143, BAGS, UTRECHT, 'partial', { lines: 3, ordered: 150, received: 90, total: 6810, expected: 1, created: 13 }),
  purchaseOrder(142, CELLS, UTRECHT, 'partial', { lines: 2, ordered: 200, received: 120, total: 61400, expected: 2, created: 19 }),
  purchaseOrder(141, PARTS, UTRECHT, 'received', { lines: 5, ordered: 610, received: 610, total: 15377.25, expected: -2, created: 14 }),
  purchaseOrder(140, CELLS, UTRECHT, 'received', { lines: 1, ordered: 100, received: 100, total: 31800, expected: -9, created: 30 }),
  purchaseOrder(139, BAGS, VENLO, 'received', { lines: 2, ordered: 80, received: 80, total: 3565, expected: -12, created: 27 }),
]

// ---------------------------------------------------------------------------
// The pick list being picked: a dealer's order for the workshop
// ---------------------------------------------------------------------------

const line = (n, sku, locationCode, required, status, picked = 0) => ({
  id: `pli_${n}`,
  pickListId: 'pl_1',
  orderId: 'ord_10496',
  orderItemId: `oi_${n}`,
  productId: productId(sku),
  variantId: null,
  sku,
  name: productName(sku),
  locationId: `loc_${n}`,
  locationCode,
  inventoryId: null,
  quantityRequired: required,
  quantityPicked: picked,
  quantityShort: 0,
  lotNumber: null,
  status,
  pickSequence: n,
  pickedAt: status === 'picked' ? minutesAgo(8 - n) : null,
})
const pickList = {
  id: 'pl_1',
  pickListNumber: 'PL-20261',
  warehouseId: UTRECHT.id,
  status: 'in_progress',
  assignedTo: member('usr_mehmet').id,
  assignedToName: member('usr_mehmet').name,
  totalItems: 4,
  pickedItems: 2,
  totalQuantity: 21,
  pickedQuantity: 14,
  orderIds: ['ord_10496'],
  orderCount: 1,
  packedAt: null,
  shippedAt: null,
  createdAt: hoursAgo(1),
  updatedAt: minutesAgo(3),
  items: [
    line(1, 'VV-HELMET-AERO', 'A-01-03', 8, 'picked', 8),
    line(2, 'VV-LOCK-FR', 'A-02-11', 6, 'picked', 6),
    line(3, 'VV-PANNIER', 'B-01-04', 4, 'pending'),
    line(4, 'VV-SEAT-KID', 'B-03-02', 3, 'pending'),
  ],
}

const mockRoutes = velvoort([
  [/^GET \/api\/warehouses$/, () => list(warehouses)],
  [/^GET \/api\/wms-suppliers$/, () => list(suppliers)],
  [/^GET \/api\/wms-suppliers\/([^/]+)$/, ({ url }) => ({ data: suppliers.find((s) => url.pathname.endsWith(s.id)) })],
  [/^GET \/api\/inventory$/, () => list(stock)],
  [/^GET \/api\/replenishment\/settings$/, () => ({ data: settings })],
  [/^GET \/api\/replenishment\/plans$/, () => list(plans)],
  [/^GET \/api\/replenishment\/runs$/, () => list([run])],
  [/^GET \/api\/purchase-orders$/, () => list(purchaseOrders)],
  [/^GET \/api\/pick-lists\/pl_1$/, () => ({ data: pickList })],
])

const stash = (n, alt, route, readySelector, options = {}) => appShot('weldstash', n, alt, route, readySelector, { mockRoutes, ...options })

export default [
  stash(1, 'Stock of every bike and accessory per warehouse: on hand, allocated to orders and available', '/weldstash/stock', 'text=Velvoort Speed S45'),
  stash(2, 'What to reorder before it runs out, grouped by supplier, with one supplier selected for a draft purchase order', '/weldstash/replenishment', 'text=Nordzell Batterien', {
    steps: async (page) => {
      await page.getByRole('checkbox', { name: /Tessuti Vedano/ }).first().click()
      await page.mouse.move(5, 5)
    },
  }),
  stash(3, 'Purchase orders with their supplier, status and total, from draft to received', '/weldstash/purchase-orders', 'text=PO-2026-0148'),
  stash(4, "A dealer's order being picked shelf by shelf, with two of four lines done", '/weldstash/pick-lists/pl_1', 'text=B-01-04'),
]

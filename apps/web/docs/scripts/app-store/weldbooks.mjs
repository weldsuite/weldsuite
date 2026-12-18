// WeldBooks' App Store images: Velvoort's books in euros. The dashboard, the
// invoices to dealers, a draft invoice next to its preview, and the Dutch VAT
// return. Data from `./company.mjs`; the legal entity (a Dutch B.V.) is built here.
import { COMPANY, CUSTOMERS, customer } from './company.mjs'
import { appShot, daysAgo, velvoort } from './shot.mjs'

const ENTITY_ID = 'le_velvoort_nl'

/** An ISO date (`2026-12-15`) `d` days from today; negative is in the past. */
const day = (d) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + d)
  return date.toISOString().slice(0, 10)
}

/** `{ data, pagination }` of a page-numbered list. */
const page = (rows) => ({ data: rows, pagination: { page: 1, pageSize: 50, totalCount: rows.length, totalPages: 1, hasMore: false } })
const cursorList = (rows) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } })

const money = (n) => n.toFixed(2)

/** Velvoort's legal entity, as `GET /api/legal-entities` returns it. */
export const VELVOORT_ENTITY = {
  id: ENTITY_ID,
  name: COMPANY.legalName,
  legalName: COMPANY.legalName,
  dba: COMPANY.name,
  entityType: 'bv',
  jurisdictionCode: 'NL',
  baseCurrency: 'EUR',
  locale: 'nl-NL',
  timezone: 'Europe/Amsterdam',
  fiscalYearStart: 1,
  fiscalYearConfig: null,
  taxClassification: null,
  isDefault: true,
  isActive: true,
  accessRestricted: false,
  enabledApps: ['weldbooks', 'weldhr'],
  address: { line1: COMPANY.address.line1, city: COMPANY.address.city, postalCode: COMPANY.address.postalCode, country: 'NL' },
  contact: { email: 'finance@velvoort.eu', phone: COMPANY.phone, website: COMPANY.website },
  branding: null,
  hasPostings: true,
  hasFiscalPeriods: true,
  baseSettingsLocked: true,
  fiscalYearLocked: true,
  createdAt: daysAgo(900),
  updatedAt: daysAgo(6),
}

/** The entity in full (`GET /api/accounting-entities/:id`): what the invoice letterhead prints. */
const entityDetail = {
  ...VELVOORT_ENTITY,
  taxIdentifiers: { vatNumber: COMPANY.vatNumber, registrationNumber: COMPANY.kvk },
  bankDetails: { iban: COMPANY.iban, bic: 'INGBNL2A', bankName: 'ING Bank' },
  branding: {
    primaryColor: '#0f766e',
    accentColor: '#0f766e',
    footerText: `${COMPANY.legalName} · ${COMPANY.address.line1}, ${COMPANY.address.postalCode} ${COMPANY.address.city} · KvK ${COMPANY.kvk}`,
    paymentInstructions: `Please pay within 30 days to ${COMPANY.iban}, quoting the invoice number.`,
  },
}

const jurisdictionNL = {
  code: 'NL',
  name: 'Netherlands',
  defaultLocale: 'nl-NL',
  defaultCurrency: 'EUR',
  features: {
    vatReturn: true,
    icp: true,
    xafExport: true,
    smallBusinessScheme: true,
    gstReturn: false,
    salesTax: false,
    form1099: false,
    brTaxReturn: false,
    fiscalDocuments: false,
    spedEcd: false,
  },
  terminology: { tax: 'vat', taxId: 'vat_number', registrationId: 'kvk', supplier: 'supplier', creditNote: 'credit_note' },
  invoiceRequiredFields: [],
}

const myAccess = { entityId: ENTITY_ID, source: 'owner', roleId: null, roleName: null, permissions: ['*'], denies: [], isOwner: true }

/** Every WeldBooks screen: the entity, its country and the to-process counts behind the sidebar badges. */
const shellHandlers = [
  ['GET /api/accounting-entities', () => ({ data: [VELVOORT_ENTITY] })],
  ['GET /api/accounting-entities/jurisdictions', () => ({ data: [jurisdictionNL] })],
  [`GET /api/accounting-entities/${ENTITY_ID}`, () => ({ data: entityDetail })],
  [/^GET \/api\/legal-entities$/, () => ({ data: [VELVOORT_ENTITY] })],
  [/^GET \/api\/legal-entities\/[^/]+\/my-access$/, () => ({ data: myAccess })],
  [
    'GET /api/accounting-todo/summary',
    () => ({
      data: {
        total: 9,
        currency: 'EUR',
        kinds: {
          bank_lines: { count: 5, amount: null },
          invoices_overdue: { count: 2, amount: '31862.40', currency: 'EUR' },
          documents: { count: 2, amount: null },
        },
      },
    }),
  ],
]

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/** 24 months of ledger figures ending this month, oldest first: spring is the busy season. */
function monthlyTrend() {
  const now = new Date()
  const revenue = [
    188400, 204100, 251700, 297300, 322800, 301600, 276900, 248200, 231500, 214800, 196300, 221700,
    209600, 228900, 284300, 331700, 358200, 342500, 309800, 281400, 262700, 241900, 226400, 254800,
  ]
  // What each month costs, as a share of its revenue: parts are bought ahead of the spring.
  const costShare = [
    0.97, 0.95, 0.91, 0.88, 0.87, 0.89, 0.9, 0.92, 0.93, 0.94, 0.96, 0.93,
    0.95, 0.93, 0.9, 0.86, 0.85, 0.87, 0.89, 0.91, 0.92, 0.93, 0.95, 0.92,
  ]
  return revenue.map((r, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 23 + i, 1)
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    const expenses = Math.round((r * costShare[i]) / 100) * 100
    return { month, revenue: money(r), expenses: money(expenses), profit: money(r - expenses) }
  })
}

const trend = monthlyTrend()
const thisYear = String(new Date().getFullYear())
const yearTotal = (key) =>
  money(trend.filter((m) => m.month.startsWith(thisYear)).reduce((sum, m) => sum + Number(m[key]), 0))
const lastMonth = trend.at(-1)

const contactId = (customerId) => `ct_${customerId.slice(4)}`

const dashboard = {
  currency: 'EUR',
  revenue: { month: lastMonth.revenue, year: yearTotal('revenue'), invoiceCount: 64 },
  expenses: { month: lastMonth.expenses, year: yearTotal('expenses') },
  profit: { month: lastMonth.profit, year: yearTotal('profit') },
  receivables: { outstanding: '186412.60', outstandingCount: 14, overdue: '31862.40', overdueCount: 2 },
  payables: { outstanding: '94318.75', outstandingCount: 11, overdue: '0.00', overdueCount: 0 },
  bankAccounts: [
    { id: 'ba_ing', name: 'ING business account', iban: 'NL42INGB0008624103', currentBalance: '412896.18', currency: 'EUR' },
    { id: 'ba_rabo', name: 'Rabobank savings', iban: 'NL18RABO0337194820', currentBalance: '250000.00', currency: 'EUR' },
  ],
  cashBalance: '662896.18',
  recentPayments: [
    { id: 'pay_1', type: 'received', amount: '42918.00', date: day(-1), paymentMethod: 'bank_transfer', reference: 'VV-2026-0412', invoiceId: 'inv_412', billId: null, contactId: contactId('cus_radtour') },
    { id: 'pay_2', type: 'received', amount: '18402.85', date: day(-1), paymentMethod: 'ideal', reference: 'Webshop payout', invoiceId: null, billId: null, contactId: null },
    { id: 'pay_3', type: 'sent', amount: '61250.00', date: day(-2), paymentMethod: 'bank_transfer', reference: 'Motor units, batch 48', invoiceId: null, billId: 'bill_motor48', contactId: 'ct_driveline' },
    { id: 'pay_4', type: 'received', amount: '22746.00', date: day(-3), paymentMethod: 'bank_transfer', reference: 'VV-2026-0409', invoiceId: 'inv_409', billId: null, contactId: contactId('cus_pedalpoint') },
    { id: 'pay_5', type: 'sent', amount: '14850.00', date: day(-6), paymentMethod: 'direct_debit', reference: 'Workshop rent, Kanaalweg', invoiceId: null, billId: 'bill_rent', contactId: 'ct_kanaal' },
    { id: 'pay_6', type: 'received', amount: '30195.60', date: day(-7), paymentMethod: 'bank_transfer', reference: 'VV-2026-0404', invoiceId: 'inv_404', billId: null, contactId: contactId('cus_stadsbezorging') },
  ],
  upcomingDue: [],
  pendingDocuments: 2,
  monthlyRevenue: trend.slice(-12).map((m) => ({ month: m.month, total: m.revenue })),
  monthlyTrend: trend,
}

const billsDue = [
  { kind: 'bills_due', objectType: 'bill', objectId: 'bill_cells', title: 'Voltcell Europe GmbH', subtitle: 'VCE-2026-3381', amount: '48620.00', currency: 'EUR', date: day(-12), dueDate: day(2), severity: 'info', hint: null },
  { kind: 'bills_due', objectType: 'bill', objectId: 'bill_frames', title: 'Alutec Frames B.V.', subtitle: 'AF-90417', amount: '36905.50', currency: 'EUR', date: day(-9), dueDate: day(5), severity: 'info', hint: null },
]

// ---------------------------------------------------------------------------
// Invoices to dealers and fleet customers
// ---------------------------------------------------------------------------

const views = (...daysBack) => daysBack.map((d) => ({ type: 'viewed', at: daysAgo(d) }))

/** One invoice row: `issued` and `due` are days from today (negative is past). */
const invoice = (n, customerId, issued, due, total, status, { balanceDue, ...extra } = {}) => {
  const c = customer(customerId)
  return {
    id: `inv_${n}`,
    type: 'invoice',
    invoiceNumber: `VV-2026-0${n}`,
    contactName: c.name,
    contactId: contactId(c.id),
    issueDate: day(issued),
    dueDate: day(due),
    total: money(total),
    totalAmount: total,
    currency: 'EUR',
    status,
    balanceDue: money(balanceDue ?? (status === 'paid' ? 0 : total)),
    ...extra,
  }
}

// Totals of 420 and 427 come from their lines (`invoiceDetail` below).
const invoices = [
  invoice(396, 'cus_turia', -49, -19, 13786.4, 'overdue', {
    reminderLevel: 2,
    emailHistory: [{ type: 'sent', at: daysAgo(49) }, ...views(47, 33), { type: 'reminder', at: daysAgo(5), level: 2 }],
  }),
  invoice(401, 'cus_ciclo', -38, -8, 18076, 'overdue', {
    reminderLevel: 1,
    emailHistory: [{ type: 'sent', at: daysAgo(38) }, ...views(37), { type: 'reminder', at: daysAgo(2), level: 1 }],
  }),
  invoice(418, 'cus_nordicride', -28, 2, 38410, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(28) }, ...views(27, 15, 3)],
  }),
  invoice(420, 'cus_amstel', -26, 4, 0, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(26) }, ...views(25, 9)],
  }),
  invoice(421, 'cus_norrebro', -24, 6, 19640, 'sent', { emailHistory: [{ type: 'sent', at: daysAgo(24) }, ...views(22)] }),
  invoice(424, 'cus_greenline', -11, 19, 46900, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(11) }, ...views(10, 10, 4)],
  }),
  invoice(415, 'cus_alpenrad', -31, -1, 25074, 'partial', {
    balanceDue: 12537,
    emailHistory: [{ type: 'sent', at: daysAgo(31) }, ...views(30)],
  }),
  invoice(427, 'cus_bloom', -1, 29, 0, 'draft'),
  invoice(428, 'cus_velolumiere', 0, 30, 21480, 'draft'),
  invoice(412, 'cus_radtour', -34, -4, 42918, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(34) }, ...views(33)] }),
  invoice(409, 'cus_pedalpoint', -36, -6, 22746, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(36) }, ...views(35)] }),
  invoice(404, 'cus_stadsbezorging', -41, -11, 30195.6, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(41) }] }),
]

// ---------------------------------------------------------------------------
// Two invoices in full: a stock order from the Amsterdam dealer (sent) and
// four cargo bikes for a Rotterdam bakery (a draft). Dutch VAT, 21%.
// ---------------------------------------------------------------------------

/** Where each customer is invoiced. */
const ADDRESSES = {
  cus_amstel: { line1: 'Ceintuurbaan 214', city: 'Amsterdam', postalCode: '1072 GC', country: 'NL' },
  cus_radtour: { line1: 'Aachener Straße 311', city: 'Köln', postalCode: '50931', country: 'DE' },
  cus_velolumiere: { line1: '18 rue Mercière', city: 'Lyon', postalCode: '69002', country: 'FR' },
  cus_norrebro: { line1: 'Nørrebrogade 62', city: 'København N', postalCode: '2200', country: 'DK' },
  cus_turia: { line1: 'Carrer de Cuba 47', city: 'Valencia', postalCode: '46006', country: 'ES' },
  cus_pedalpoint: { line1: 'Kloosterstraat 88', city: 'Antwerpen', postalCode: '2000', country: 'BE' },
  cus_alpenrad: { line1: 'Museumstraße 21', city: 'Innsbruck', postalCode: '6020', country: 'AT' },
  cus_ciclo: { line1: 'Via Paolo Sarpi 33', city: 'Milano', postalCode: '20154', country: 'IT' },
  cus_nordicride: { line1: 'Götgatan 74', city: 'Stockholm', postalCode: '118 30', country: 'SE' },
  cus_stadsbezorging: { line1: 'Cartesiusweg 90', city: 'Utrecht', postalCode: '3534 BD', country: 'NL' },
  cus_bloom: { line1: 'Nieuwe Binnenweg 140', city: 'Rotterdam', postalCode: '3015 BH', country: 'NL' },
  cus_greenline: { line1: 'Billstraße 102', city: 'Hamburg', postalCode: '20539', country: 'DE' },
}

/**
 * An invoice as `GET /api/invoices/:id` returns it; `lines` are
 * `[description, quantity, unit price excluding VAT]`. Its list row takes the same total.
 */
function invoiceDetail(id, lines, extra) {
  const row = invoices.find((inv) => inv.id === id)
  const customerId = `cus_${row.contactId.slice(3)}`
  const items = lines.map(([description, quantity, unitPrice], i) => {
    const lineTotal = quantity * unitPrice
    const taxAmount = Math.round(lineTotal * 21) / 100
    return {
      id: `ili_${id.slice(4)}_${i + 1}`,
      invoiceId: id,
      description,
      quantity: String(quantity),
      unitPrice: money(unitPrice),
      unit: null,
      discountPercent: '0',
      taxRateId: 'tr_nl_high',
      taxRate: '21',
      taxAmount: money(taxAmount),
      lineTotal: money(lineTotal),
      lineTotalWithTax: money(lineTotal + taxAmount),
      accountId: null,
      sortOrder: i,
      taxIncluded: false,
      taxOverrideAmount: null,
      taxOverrideReason: null,
    }
  })
  const subtotal = items.reduce((sum, l) => sum + Number(l.lineTotal), 0)
  const taxTotal = items.reduce((sum, l) => sum + Number(l.taxAmount), 0)
  const total = subtotal + taxTotal
  row.total = money(total)
  row.totalAmount = total
  row.balanceDue = money(row.status === 'paid' ? 0 : total)
  return {
    ...row,
    type: 'standard',
    templateId: null,
    contactEmail: customer(customerId).contact.email,
    subtotal: money(subtotal),
    taxTotal: money(taxTotal),
    amountPaid: '0.00',
    internalNotes: null,
    createdAt: `${row.issueDate}T09:12:00.000Z`,
    billingAddress: ADDRESSES[customerId],
    shippingAddress: null,
    taxEngine: 'manual',
    taxCalculatedAt: daysAgo(1),
    taxCommittedAt: null,
    taxWarnings: [],
    taxBreakdown: [{ taxRateId: 'tr_nl_high', taxRateName: 'VAT 21%', taxRate: 21, taxableAmount: subtotal, taxAmount: taxTotal }],
    items,
    payments: [],
    ...extra,
  }
}

const DRAFT = 'inv_427'

const invoiceDetails = {
  inv_420: invoiceDetail(
    'inv_420',
    [
      ['Velvoort Stad S8, city e-bike (frame M, moss green)', 6, 1449],
      ['Velvoort Cargo C2, cargo e-bike', 2, 2845],
      ['Velvoort Fold F1, folding e-bike', 3, 1159],
      ['PowerPack 625 Wh battery', 4, 405],
      ['Waterproof pannier set', 10, 74.5],
      ['Frame lock with chain', 12, 51.5],
    ],
    { reference: 'Order VV-10517', notes: 'Winter stock order, delivered to the shop on Ceintuurbaan.' },
  ),
  [DRAFT]: invoiceDetail(
    DRAFT,
    [
      ['Velvoort Cargo C2, cargo e-bike with insulated bread box', 4, 3690],
      ['Cargo C2 rain cover', 4, 98],
      ['Service Plus, 2 years', 4, 205],
      ['Delivery and set-up in Rotterdam', 1, 185],
    ],
    { reference: 'Quote VV-Q-2026-031', notes: 'Four Cargo C2 bikes for the morning delivery rounds, delivered to Nieuwe Binnenweg 140.' },
  ),
}

// The invoices falling due this week, from the list.
dashboard.upcomingDue = ['inv_418', 'inv_420', 'inv_421'].map((id) => {
  const inv = invoices.find((row) => row.id === id)
  return { id, invoiceNumber: inv.invoiceNumber, contactName: inv.contactName, dueDate: inv.dueDate, balanceDue: inv.balanceDue }
})

// ---------------------------------------------------------------------------
// What the invoice editor reads: the customers, the VAT rates, and the tax
// the form's lines come to
// ---------------------------------------------------------------------------

const accountingContacts = CUSTOMERS.map((c) => ({
  id: contactId(c.id),
  type: 'customer',
  role: 'customer',
  kind: 'company',
  name: c.name,
  companyName: c.name,
  email: c.contact.email,
  phone: c.contact.phone,
  contactPerson: {
    personId: `per_${c.id.slice(4)}`,
    name: `${c.contact.first} ${c.contact.last}`,
    firstName: c.contact.first,
    lastName: c.contact.last,
    email: c.contact.email,
    phone: c.contact.phone,
  },
  currency: 'EUR',
  billingAddress: ADDRESSES[c.id],
  shippingAddress: null,
  paymentTermsDays: 30,
  status: 'active',
  createdAt: daysAgo(500),
}))

const taxRate = (id, name, rate, category, isDefault = false) => ({
  id,
  name,
  rate,
  type: 'sales',
  jurisdictionCode: 'NL',
  taxCategoryCode: category,
  jurisdictionMetadata: null,
  isDefault,
  isActive: true,
  description: null,
  ledgerAccountId: null,
})
const taxRates = [
  taxRate('tr_nl_high', 'VAT 21%', '21.0000', 'standard', true),
  taxRate('tr_nl_low', 'VAT 9%', '9.0000', 'reduced'),
  taxRate('tr_nl_zero', 'VAT 0%', '0.0000', 'zero'),
  taxRate('tr_nl_eu', 'EU reverse charge', '0.0000', 'reverse_charge'),
]

/** `POST /api/sales-tax/calculate`: Dutch VAT per line, from the line's rate. */
function calculateTax({ json }) {
  const rateOf = (id) => taxRates.find((r) => r.id === id) ?? taxRates[0]
  const lines = (json?.items ?? []).map((item, index) => {
    const net = Number(item.quantity ?? 1) * Number(item.unitPrice ?? 0) * (1 - Number(item.discountPercent ?? 0) / 100)
    const rate = rateOf(item.taxRateId ?? 'tr_nl_high')
    const tax = Math.round(net * Number(rate.rate)) / 100
    return { index, net, tax, rate }
  })
  const sum = (rows, key) => rows.reduce((s, l) => s + l[key], 0)
  const breakdown = [...new Set(lines.map((l) => l.rate))].map((rate) => {
    const rows = lines.filter((l) => l.rate === rate)
    return { taxRateId: rate.id, taxRateName: rate.name, taxRate: Number(rate.rate), taxableAmount: sum(rows, 'net'), taxAmount: sum(rows, 'tax') }
  })
  return {
    data: {
      engine: null,
      engineRef: null,
      calculatedAt: new Date().toISOString(),
      warnings: [],
      shipToState: null,
      shipToPostalCode: null,
      addressIncomplete: false,
      subtotal: money(sum(lines, 'net')),
      discountTotal: '0.00',
      taxTotal: money(sum(lines, 'tax')),
      total: money(sum(lines, 'net') + sum(lines, 'tax')),
      lines: lines.map((l) => ({
        index: l.index,
        id: `line_${l.index}`,
        lineTotal: money(l.net),
        taxAmount: money(l.tax),
        lineTotalWithTax: money(l.net + l.tax),
        taxRate: l.rate.rate,
        taxRateId: l.rate.id,
        taxCode: null,
      })),
      jurisdictions: [],
      taxBreakdown: breakdown,
    },
  }
}

// ---------------------------------------------------------------------------
// VAT returns (aangifte omzetbelasting), quarterly. Q3 is calculated and
// waits to be filed; the quarters before it are filed.
// ---------------------------------------------------------------------------

/** The boxes of a quarter: Dutch sales at 21%, supplies to EU dealers, parts bought in the EU and outside it. */
function rubrieken({ r1a, r3b, r4a, r4b, domesticInput }) {
  const r1aBtw = Math.round(r1a * 21) / 100
  const r4aBtw = Math.round(r4a * 21) / 100
  const r4bBtw = Math.round(r4b * 21) / 100
  const r5a = r1aBtw + r4aBtw + r4bBtw
  const r5b = Math.round(domesticInput * 21) / 100 + r4aBtw + r4bBtw
  return {
    r1a, r1aBtw, r1b: 0, r1bBtw: 0, r1c: 0, r1cBtw: 0, r1d: 0, r1dBtw: 0, r1e: 0,
    r2a: 0, r2aBtw: 0, r3a: 0, r3b, r3c: 0, r4a, r4aBtw, r4b, r4bBtw,
    r5a, r5b, r5c: r5a - r5b, r5d: 0, r5e: 0, r5f: 0, r5g: r5a - r5b,
  }
}

const year = new Date().getFullYear()
const quarter = (q, y, status, boxes) => {
  const startMonth = (q - 1) * 3
  return {
    id: `vr_${y}_q${q}`,
    periodType: 'quarterly',
    periodStart: `${y}-${String(startMonth + 1).padStart(2, '0')}-01`,
    periodEnd: new Date(Date.UTC(y, startMonth + 3, 0)).toISOString().slice(0, 10),
    periodLabel: `Q${q} ${y}`,
    status,
    rubrieken: rubrieken(boxes),
    suppletieDeadline: null,
    filingReference: status === 'filed' ? `OB-${y}-Q${q}-${COMPANY.kvk}` : null,
    filedAt: status === 'filed' ? new Date(Date.UTC(y, startMonth + 3, 24, 10)).toISOString() : null,
    filedBy: status === 'filed' ? 'Femke Jansen' : null,
    notes: null,
  }
}

const vatReturns = [
  quarter(3, year, 'calculated', { r1a: 404300, r3b: 449600, r4a: 52400, r4b: 386200, domesticInput: 186000 }),
  quarter(2, year, 'filed', { r1a: 486900, r3b: 545500, r4a: 61800, r4b: 452700, domesticInput: 214600 }),
  quarter(1, year, 'filed', { r1a: 329700, r3b: 393100, r4a: 47200, r4b: 341900, domesticInput: 163800 }),
  quarter(4, year - 1, 'filed', { r1a: 291600, r3b: 341200, r4a: 39900, r4b: 287300, domesticInput: 151200 }),
  quarter(3, year - 1, 'filed', { r1a: 371400, r3b: 385600, r4a: 44100, r4b: 339800, domesticInput: 172500 }),
]

/** "Check before you file": the bank lines and receipts of Q3 that still wait. */
const vatCheck = (count, amount = null) => ({ count, sampleIds: [], amount, currency: amount ? 'EUR' : null })
const vatChecks = {
  unprocessed_bank_lines: vatCheck(3, '1284.60'),
  unbooked_documents: vatCheck(1, '426.80'),
  missing_receipts: vatCheck(0),
  possible_duplicates: vatCheck(0),
  draft_invoices_in_period: vatCheck(0),
  open_transfers: vatCheck(0),
}

const handlers = [
  ...shellHandlers,
  ['GET /api/invoice-templates', () => ({ data: [] })],
  ['GET /api/accounting-dimensions', () => ({ data: [] })],
  ['GET /api/tax-rates', () => ({ data: taxRates })],
  ['GET /api/accounting-contacts', () => page(accountingContacts)],
  [/^GET \/api\/accounting-contacts\/[^/]+$/, ({ url }) => ({ data: accountingContacts.find((c) => url.pathname.endsWith(`/${c.id}`)) })],
  ['POST /api/sales-tax/calculate', calculateTax],
  [/^GET \/api\/invoices\/inv_\d+$/, ({ url }) => ({ data: invoiceDetails[url.pathname.split('/').pop()] })],
  ['GET /api/accounting-dashboard', () => ({ data: dashboard })],
  ['GET /api/accounting-todo', ({ url }) => (url.searchParams.get('kind') === 'bills_due' ? cursorList(billsDue) : cursorList([]))],
  [
    'GET /api/invoices',
    ({ url }) => {
      const status = url.searchParams.get('status')
      if (url.searchParams.get('type') === 'credit_note') return page([])
      return page(status ? invoices.filter((inv) => inv.status === status) : invoices)
    },
  ],
  ['GET /api/vat-returns', () => ({ data: vatReturns })],
  [/^GET \/api\/vat-returns\/[^/]+\/checks$/, () => ({ data: vatChecks })],
  [/^GET \/api\/vat-returns\/[^/]+$/, ({ url }) => ({ data: vatReturns.find((vr) => url.pathname.endsWith(`/${vr.id}`)) })],
  ['GET /api/icp-declarations', () => ({ data: [] })],
]

/** Parks the mouse on the empty part of the top bar, so no row shows its hover state. */
const restMouse = async (page) => page.mouse.move(700, 30)

/** Scroll the dashboard so its figures and charts fill the frame. */
async function scrollToFigures(page) {
  await page
    .getByText('Cash balance', { exact: true })
    .first()
    .evaluate((el) => {
      let scroller = el.parentElement
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && getComputedStyle(scroller).overflowY === 'auto')) {
        scroller = scroller.parentElement
      }
      scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 28
    })
  await restMouse(page)
}

export default [
  appShot('weldbooks', 1, "This year's revenue, costs and profit, with the cash in the bank and what customers owe", '/weldbooks/dashboard', 'text=Latest payments', {
    mockRoutes: velvoort(handlers),
    steps: scrollToFigures,
  }),
  appShot('weldbooks', 2, 'Invoices to dealers, with what is paid, open and overdue', '/weldbooks/invoices', 'text=Nordic Ride AB', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldbooks', 3, 'A draft invoice for four cargo bikes, next to a preview of the PDF', `/weldbooks/invoices/${DRAFT}/edit`, 'text=Edit invoice', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.waitForFunction(() => [...document.querySelectorAll('svg text')].some((t) => t.textContent?.includes('Bloom Bakery')))
      // The module menu folded away, so the preview is large enough to read.
      await page.locator('[data-sidebar="trigger"]').first().click()
      await restMouse(page)
    },
  }),
  appShot('weldbooks', 4, 'The VAT return for the third quarter, box by box', '/weldbooks/vat', 'text=Calculate new return', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByRole('button', { name: 'Q3 2026', exact: true }).click()
      await page.getByRole('tab', { name: 'Return boxes' }).click()
      await page.getByRole('button', { name: /full ?screen|expand/i }).first().click()
      await page.getByText('3b. Supplies to or services in countries within the EU').first().waitFor()
      await restMouse(page)
    },
  }),
]

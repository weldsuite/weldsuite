// WeldBooks: the dashboard (weldbooks/index.md), the invoice list (weldbooks/invoices.md) and the
// One-Stop Shop return (weldbooks/netherlands.md) for a Dutch entity, Acme Studio B.V., and the VAT
// returns of a Belgian and a German one (weldbooks/belgium.md, weldbooks/germany.md), in euros.
import { daysAgo, fixtures, moduleShot } from './shot.mjs'

const ENTITY_ID = 'le_acme_nl'

/** An ISO date (`2026-12-15`) `d` days from today; negative is in the past. */
export const day = (d) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + d)
  return date.toISOString().slice(0, 10)
}

/** `{ data, pagination }` of a page-numbered list. */
export const page = (rows) => ({ data: rows, pagination: { page: 1, pageSize: 50, totalCount: rows.length, totalPages: 1, hasMore: false } })

export const entity = {
  id: ENTITY_ID,
  name: 'Acme Studio B.V.',
  legalName: 'Acme Studio B.V.',
  dba: null,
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
  address: { line1: 'Keizersgracht', houseNumber: '214', city: 'Amsterdam', postalCode: '1016 DZ', country: 'NL' },
  contact: { email: 'finance@acme.example', phone: '+31 20 555 0142', website: 'https://acme.example' },
  branding: null,
  hasPostings: true,
  hasFiscalPeriods: true,
  baseSettingsLocked: true,
  fiscalYearLocked: true,
  createdAt: daysAgo(400),
  updatedAt: daysAgo(3),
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
  terminology: {
    tax: 'vat',
    taxId: 'vat_number',
    registrationId: 'kvk',
    supplier: 'supplier',
    creditNote: 'credit_note',
  },
  invoiceRequiredFields: [],
}

const myAccess = {
  entityId: ENTITY_ID,
  source: 'owner',
  roleId: null,
  roleName: null,
  permissions: ['*'],
  denies: [],
  isOwner: true,
}

/** Every WeldBooks screen: the entity, its country and the to-process counts behind the sidebar badges. */
export const shellRoutes = [
  ['GET /api/accounting-entities', () => ({ data: [entity] })],
  ['GET /api/accounting-entities/jurisdictions', () => ({ data: [jurisdictionNL] })],
  [/^GET \/api\/legal-entities$/, () => ({ data: [entity] })],
  [/^GET \/api\/legal-entities\/[^/]+\/my-access$/, () => ({ data: myAccess })],
  [
    'GET /api/accounting-todo/summary',
    () => ({
      data: {
        total: 7,
        currency: 'EUR',
        kinds: {
          bank_lines: { count: 4, amount: null },
          invoices_overdue: { count: 2, amount: '3872.00', currency: 'EUR' },
          documents: { count: 1, amount: null },
        },
      },
    }),
  ],
]

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/** 24 months of ledger figures ending this month, oldest first. Deterministic, so every capture matches. */
function monthlyTrend() {
  const now = new Date()
  const revenue = [
    12840, 13620, 15210, 14480, 16930, 15870, 13240, 12110, 17350, 18620, 19480, 21240,
    15960, 16420, 18870, 17640, 19950, 21380, 16720, 15240, 20860, 22410, 23180, 24650,
  ]
  const expenses = [
    9310, 9580, 10240, 9870, 10960, 10420, 9640, 9120, 11080, 11540, 12010, 12930,
    10280, 10510, 11320, 10970, 11860, 12340, 10720, 10180, 12460, 12980, 13310, 13870,
  ]
  return revenue.map((r, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 23 + i, 1)
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    return { month, revenue: r.toFixed(2), expenses: expenses[i].toFixed(2), profit: (r - expenses[i]).toFixed(2) }
  })
}

const trend = monthlyTrend()
const thisYear = String(new Date().getFullYear())
const yearTotal = (key) =>
  trend
    .filter((m) => m.month.startsWith(thisYear))
    .reduce((sum, m) => sum + Number(m[key]), 0)
    .toFixed(2)
const lastMonth = trend.at(-1)

const dashboard = {
  currency: 'EUR',
  revenue: { month: lastMonth.revenue, year: yearTotal('revenue'), invoiceCount: 11 },
  expenses: { month: lastMonth.expenses, year: yearTotal('expenses') },
  profit: { month: lastMonth.profit, year: yearTotal('profit') },
  receivables: { outstanding: '24615.50', outstandingCount: 8, overdue: '3872.00', overdueCount: 2 },
  payables: { outstanding: '6210.40', outstandingCount: 5, overdue: '0.00', overdueCount: 0 },
  bankAccounts: [
    { id: 'ba_1', name: 'Business account', iban: 'NL91INGB0001234567', currentBalance: '48210.35', currency: 'EUR' },
    { id: 'ba_2', name: 'Savings account', iban: 'NL20RABO0300065264', currentBalance: '25000.00', currency: 'EUR' },
  ],
  cashBalance: '73210.35',
  recentPayments: [
    { id: 'pay_1', type: 'received', amount: '4235.00', date: day(-1), paymentMethod: 'bank_transfer', reference: '2026-0138', invoiceId: 'inv_138', billId: null, contactId: 'ct_1' },
    { id: 'pay_2', type: 'received', amount: '1149.50', date: day(-2), paymentMethod: 'ideal', reference: '2026-0141', invoiceId: 'inv_141', billId: null, contactId: 'ct_3' },
    { id: 'pay_3', type: 'sent', amount: '726.00', date: day(-3), paymentMethod: 'bank_transfer', reference: 'INK-4471', invoiceId: null, billId: 'bill_4471', contactId: 'ct_s1' },
    { id: 'pay_4', type: 'received', amount: '2178.00', date: day(-5), paymentMethod: 'bank_transfer', reference: '2026-0135', invoiceId: 'inv_135', billId: null, contactId: 'ct_5' },
    { id: 'pay_5', type: 'sent', amount: '1815.00', date: day(-6), paymentMethod: 'direct_debit', reference: 'Office rent', invoiceId: null, billId: 'bill_rent', contactId: 'ct_s2' },
    { id: 'pay_6', type: 'received', amount: '6050.00', date: day(-8), paymentMethod: 'bank_transfer', reference: '2026-0132', invoiceId: 'inv_132', billId: null, contactId: 'ct_2' },
  ],
  upcomingDue: [
    { id: 'inv_146', invoiceNumber: '2026-0146', contactName: 'Studio Lumen GmbH', dueDate: day(2), balanceDue: '3025.00' },
    { id: 'inv_147', invoiceNumber: '2026-0147', contactName: 'Hollandse Fietsen B.V.', dueDate: day(4), balanceDue: '1452.00' },
    { id: 'inv_148', invoiceNumber: '2026-0148', contactName: 'Atelier Rivière', dueDate: day(6), balanceDue: '968.00' },
  ],
  pendingDocuments: 1,
  monthlyRevenue: trend.slice(-12).map((m) => ({ month: m.month, total: m.revenue })),
  monthlyTrend: trend,
}

const billsDue = [
  { kind: 'bills_due', objectType: 'bill', objectId: 'bill_4482', title: 'Kantoorpand Herengracht B.V.', subtitle: 'HUUR-2026-12', amount: '1815.00', currency: 'EUR', date: day(-12), dueDate: day(1), severity: 'info', hint: null },
  { kind: 'bills_due', objectType: 'bill', objectId: 'bill_4490', title: 'Cloudhost Europe', subtitle: 'CHE-88213', amount: '217.80', currency: 'EUR', date: day(-9), dueDate: day(5), severity: 'info', hint: null },
]

const dashboardRoutes = fixtures([
  ...shellRoutes,
  ['GET /api/accounting-dashboard', () => ({ data: dashboard })],
  [
    'GET /api/accounting-todo',
    ({ url }) =>
      url.searchParams.get('kind') === 'bills_due'
        ? { data: billsDue, pagination: { totalCount: billsDue.length, hasMore: false, cursor: null } }
        : { data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } },
  ],
])

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

const views = (...daysBack) => daysBack.map((d) => ({ type: 'viewed', at: daysAgo(d) }))

/** One invoice row: `issued` and `due` are days from today (negative is past). */
const invoice = (n, contactName, issued, due, total, status, { balanceDue, ...extra } = {}) => ({
  id: `inv_${n}`,
  type: 'invoice',
  invoiceNumber: `2026-0${n}`,
  contactName,
  contactId: `ct_${n}`,
  issueDate: day(issued),
  dueDate: day(due),
  total: total.toFixed(2),
  totalAmount: total,
  currency: 'EUR',
  status,
  balanceDue: (balanceDue ?? (status === 'paid' ? 0 : total)).toFixed(2),
  ...extra,
})

export const invoices = [
  invoice(136, 'Van Dijk Architecten', -44, -14, 2541, 'overdue', {
    reminderLevel: 2,
    emailHistory: [{ type: 'sent', at: daysAgo(44) }, ...views(43, 30), { type: 'reminder', at: daysAgo(7), level: 2 }],
  }),
  invoice(139, 'Bakkerij De Molen', -36, -6, 1331, 'overdue', {
    reminderLevel: 1,
    emailHistory: [{ type: 'sent', at: daysAgo(36) }, { type: 'reminder', at: daysAgo(2), level: 1 }],
  }),
  invoice(146, 'Studio Lumen GmbH', -28, 2, 3025, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(28) }, ...views(27, 20, 4)],
  }),
  invoice(147, 'Hollandse Fietsen B.V.', -26, 4, 1452, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(26) }, ...views(25)],
  }),
  invoice(148, 'Atelier Rivière', -24, 6, 968, 'sent', { emailHistory: [{ type: 'sent', at: daysAgo(24) }] }),
  invoice(150, 'Fjord Analytics ApS', -9, 21, 7865, 'sent', {
    emailHistory: [{ type: 'sent', at: daysAgo(9) }, ...views(8, 8)],
  }),
  invoice(144, 'Noorderlicht Design', -31, -1, 4840, 'partial', {
    balanceDue: 2420,
    emailHistory: [{ type: 'sent', at: daysAgo(31) }, ...views(30)],
  }),
  invoice(151, 'Kaashoeve Groenendaal', -1, 29, 605, 'draft'),
  invoice(152, 'Brightwave Media', 0, 30, 3388, 'draft'),
  invoice(141, 'Bakkerij De Molen', -33, -3, 1149.5, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(33) }, ...views(32)] }),
  invoice(138, 'Van Dijk Architecten', -40, -10, 4235, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(40) }, ...views(39)] }),
  invoice(135, 'Hollandse Fietsen B.V.', -47, -17, 2178, 'paid', { emailHistory: [{ type: 'sent', at: daysAgo(47) }] }),
]

const invoiceRoutes = fixtures([
  ...shellRoutes,
  [
    'GET /api/invoices',
    ({ url }) => {
      const status = url.searchParams.get('status')
      const type = url.searchParams.get('type')
      if (type === 'credit_note') return page([])
      return page(status ? invoices.filter((inv) => inv.status === status) : invoices)
    },
  ],
])

// ---------------------------------------------------------------------------
// The One-Stop Shop return of the last quarter that ended
// ---------------------------------------------------------------------------

/** The quarter a report was asked for, as both quarterly reports answer it. */
function askedQuarter(url) {
  const year = Number(url.searchParams.get('year'))
  const quarter = Number(url.searchParams.get('quarter'))
  const lastDay = (month) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return {
    year,
    quarter,
    periodStart: `${year}-${String(quarter * 3 - 2).padStart(2, '0')}-01`,
    periodEnd: lastDay(quarter * 3),
    dueDate: lastDay(quarter * 3 + 1),
  }
}

function ossReturn({ url }) {
  const asked = askedQuarter(url)
  const { year, quarter } = asked
  const line = (country, supply, rate, taxable) => ({ country, supply, rate, taxable, tax: Math.round(taxable * rate) / 100 })
  const lines = [
    line('BE', 'goods', 21, 2140),
    line('FR', 'goods', 20, 1685.5),
    line('DE', 'goods', 19, 4820),
    line('DE', 'services', 19, 640),
  ]
  const sum = (key) => Math.round(lines.reduce((total, row) => total + row[key], 0) * 100) / 100
  const before = quarter === 1 ? { year: year - 1, quarter: 4 } : { year, quarter: quarter - 1 }
  return {
    data: {
      entityId: ENTITY_ID,
      ...asked,
      currency: 'EUR',
      registered: true,
      filed: false,
      lines,
      totals: { taxable: sum('taxable'), tax: sum('tax') },
      corrections: [{ ...before, country: 'DE', taxable: -120, tax: -22.8 }],
      correctionTax: -22.8,
      foreignCurrencies: [],
      missingInvoices: [],
    },
  }
}

const ossRoutes = fixtures([
  ...shellRoutes,
  ['GET /api/vat-returns/oss', ossReturn],
  [
    'GET /api/accounting-settings/oss',
    () => ({
      data: {
        entityId: ENTITY_ID,
        available: true,
        registered: true,
        registeredFrom: '2026-01-01',
        year: new Date().getFullYear(),
        turnover: 31240,
        previousTurnover: 0,
        limit: 10000,
        level: 'over',
        crossedBy: null,
        rates: [],
      },
    }),
  ],
])

const euKorRoutes = fixtures([
  ...shellRoutes,
  [
    'GET /api/vat-returns/eu-kor',
    ({ url }) => ({
      data: {
        entityId: ENTITY_ID,
        ...askedQuarter(url),
        currency: 'EUR',
        registered: true,
        filed: false,
        lines: [
          { country: 'NL', turnover: 9800 },
          { country: 'DE', turnover: 5400 },
          { country: 'FR', turnover: 1200 },
        ],
        total: 16400,
        foreignCurrencies: [],
      },
    }),
  ],
])

// ---------------------------------------------------------------------------
// The Belgian and the German VAT return
// ---------------------------------------------------------------------------

const belgianEntity = {
  ...entity,
  name: 'Acme Studio Gent BV',
  legalName: 'Acme Studio Gent BV',
  jurisdictionCode: 'BE',
  locale: 'nl-BE',
  timezone: 'Europe/Brussels',
  address: { line1: 'Veldstraat', houseNumber: '21', city: 'Gent', postalCode: '9000', country: 'BE' },
}

const jurisdictionBE = {
  ...jurisdictionNL,
  code: 'BE',
  name: 'Belgium',
  defaultLocale: 'nl-BE',
  features: { ...jurisdictionNL.features, vatReturn: false, vatReport: true, icp: false, xafExport: false, smallBusinessScheme: false },
  terminology: { ...jurisdictionNL.terminology, registrationId: 'kbo' },
}

const belgianReturn = {
  id: 'vr_be',
  entityId: ENTITY_ID,
  periodType: 'quarterly',
  periodStart: '2026-07-01',
  periodEnd: '2026-09-30',
  periodLabel: 'Q3 2026',
  status: 'calculated',
  rubrieken: {
    b01: 1200, b03: 48250, b44: 6400, b46: 3900, b49: 850,
    b81: 9120.4, b82: 14385.75, b83: 2499, b88: 1980,
    b54: 10204.5, b55: 415.8, b59: 5461.08, b64: 178.5, b71: 4980.72,
    r5a: 10620.3, r5b: 5639.58, r5g: 4980.72,
  },
  createdAt: daysAgo(2),
}

const germanEntity = {
  ...entity,
  name: 'Acme Studio Berlin GmbH',
  legalName: 'Acme Studio Berlin GmbH',
  entityType: 'gmbh',
  jurisdictionCode: 'DE',
  locale: 'de-DE',
  timezone: 'Europe/Berlin',
  address: { line1: 'Torstraße', houseNumber: '21', city: 'Berlin', postalCode: '10119', country: 'DE' },
}

const jurisdictionDE = {
  ...jurisdictionBE,
  code: 'DE',
  name: 'Germany',
  defaultLocale: 'de-DE',
  terminology: { ...jurisdictionNL.terminology, registrationId: 'steuernummer' },
}

const germanReturn = {
  ...belgianReturn,
  id: 'vr_de',
  rubrieken: {
    b81: 48250, b86: 1200, b41: 3900, b21: 6400, b89: 2150, b46: 1980, b47: 376.2,
    b66: 4871.33, b61: 408.5, b62: 312.4, b67: 376.2, b83: 4067.77, m62: 312.4,
    r5a: 10036.2, r5b: 5968.43, r5g: 4067.77,
  },
}

const frenchEntity = {
  ...entity,
  name: 'Acme Studio Paris SAS',
  legalName: 'Acme Studio Paris SAS',
  entityType: 'sas',
  jurisdictionCode: 'FR',
  locale: 'fr-FR',
  timezone: 'Europe/Paris',
  address: { line1: 'Rue de Bretagne', houseNumber: '21', city: 'Paris', postalCode: '75003', country: 'FR' },
}

const jurisdictionFR = {
  ...jurisdictionBE,
  code: 'FR',
  name: 'France',
  defaultLocale: 'fr-FR',
  terminology: { ...jurisdictionNL.terminology, registrationId: 'siren' },
}

const frenchReturn = {
  ...belgianReturn,
  id: 'vr_fr',
  rubrieken: {
    bA1: 49450, bA3: 1980, bB2: 2150, bB5: 850, bE2: 6400, bF2: 3900,
    b08: 52380, t08: 10476, b09: 1200, t09: 66, b16: 10542, b17: 430,
    b19: 500, b20: 5461, b21: 170, b23: 6131, b28: 4411,
    r5a: 10542, r5b: 6131, r5g: 4411,
  },
}

/** The routes of an entity whose return is copied by hand. */
const copiedReturnRoutes = (company, jurisdiction, vatReturn) => fixtures([
  ['GET /api/accounting-entities', () => ({ data: [company] })],
  ['GET /api/accounting-entities/jurisdictions', () => ({ data: [jurisdiction] })],
  [/^GET \/api\/legal-entities$/, () => ({ data: [company] })],
  ...shellRoutes,
  ['GET /api/vat-returns', () => ({ data: [vatReturn] })],
  [`GET /api/vat-returns/${vatReturn.id}`, () => ({ data: vatReturn })],
])

const copiedReturnShot = (file, mockRoutes) => moduleShot(file, '/weldbooks/vat', 'text=Q3 2026', {
  mockRoutes,
  steps: async (page) => {
    await page.getByRole('button', { name: 'Q3 2026' }).click()
    await page.getByRole('tab', { name: 'Return boxes' }).click()
    await page.getByRole('button', { name: 'Copy all boxes' }).waitFor()
  },
})

export default [
  moduleShot('weldbooks-dashboard.png', '/weldbooks/dashboard', 'text=Latest payments', { mockRoutes: dashboardRoutes }),
  // The list's full column set (up to Status) needs more width than 1480 px leaves next to the sidebar.
  moduleShot('weldbooks-invoices.png', '/weldbooks/invoices', 'text=Van Dijk Architecten', {
    mockRoutes: invoiceRoutes,
    viewport: { width: 1680, height: 960 },
  }),
  moduleShot('weldbooks-oss-return.png', '/weldbooks/vat/oss', 'text=Changes to earlier quarters', { mockRoutes: ossRoutes }),
  moduleShot('weldbooks-eu-kor-statement.png', '/weldbooks/vat/eu-kor', 'text=Turnover without VAT', { mockRoutes: euKorRoutes }),
  copiedReturnShot('weldbooks-belgian-vat-return.png', copiedReturnRoutes(belgianEntity, jurisdictionBE, belgianReturn)),
  copiedReturnShot('weldbooks-german-vat-return.png', copiedReturnRoutes(germanEntity, jurisdictionDE, germanReturn)),
  copiedReturnShot('weldbooks-french-vat-return.png', copiedReturnRoutes(frenchEntity, jurisdictionFR, frenchReturn)),
]

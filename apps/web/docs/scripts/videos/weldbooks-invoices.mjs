/**
 * Support video: "How to create an invoice" (WeldBooks).
 * Embedded in src/content/weldbooks/invoices.md.
 */
import { mockApi } from '../mock-api.mjs'
import { day, entity as acme, invoices as seedInvoices, page as pageOf, shellRoutes } from '../screenshots/weldbooks.mjs'

// Everything Dutch invoices must show, so nothing is missing to send it.
const entity = {
  ...acme,
  taxIdentifiers: { vatNumber: 'NL001234567B01', registrationNumber: '12345678' },
  bankDetails: { iban: 'NL91INGB0001234567', bic: 'INGBNL2A', accountHolder: 'Acme Studio B.V.' },
}

const CUSTOMERS = [
  ['ct_bakkerij', 'Bakkerij De Molen', 'administratie@demolen.example', 'Molenstraat 8', '3511 AB', 'Utrecht'],
  ['ct_brightwave', 'Brightwave Media', 'finance@brightwave.example', 'Prinsengracht 263', '1016 GV', 'Amsterdam'],
  ['ct_fietsen', 'Hollandse Fietsen B.V.', 'inkoop@hollandsefietsen.example', 'Stationsweg 41', '2515 BN', 'Den Haag'],
  ['ct_vandijk', 'Van Dijk Architecten', 'info@vandijk.example', 'Coolsingel 104', '3011 AG', 'Rotterdam'],
].map(([id, name, email, line1, postalCode, city]) => ({
  id,
  name,
  email,
  type: 'company',
  kind: 'company',
  role: 'customer',
  phone: null,
  currency: 'EUR',
  paymentTermsDays: 30,
  vatNumber: null,
  billingAddress: { line1, city, postalCode, country: 'NL' },
  shippingAddress: null,
  createdAt: day(-300),
  updatedAt: day(-20),
}))

const taxRates = [
  ['tr_21', 'BTW Hoog 21%', '21.0000', 'standard', true],
  ['tr_9', 'BTW Laag 9%', '9.0000', 'reduced', false],
  ['tr_0', 'BTW 0%', '0.0000', 'zero', false],
].map(([id, name, rate, taxCategoryCode, isDefault]) => ({
  id, name, rate, type: 'sales', jurisdictionCode: 'NL', taxCategoryCode, jurisdictionMetadata: null, isDefault, isActive: true, description: null, ledgerAccountId: null,
}))

const LINE = { description: 'Website redesign', quantity: '1', unitPrice: '2400' }
const NOTES = 'Thank you for your order. Please pay within 30 days.'

const money = (n) => n.toFixed(2)

/** What the server answers for the lines of the form: totals, and the VAT per rate. */
function calculate(items) {
  const lines = items.map((item, index) => {
    const rate = taxRates.find((r) => r.id === item.taxRateId)
    const net = Number(item.quantity || 0) * Number(item.unitPrice || 0) * (1 - Number(item.discountPercent || 0) / 100)
    const tax = (net * Number(rate?.rate ?? 0)) / 100
    return { index, id: `line_${index}`, net, tax, rate }
  })
  const subtotal = lines.reduce((sum, l) => sum + l.net, 0)
  const taxTotal = lines.reduce((sum, l) => sum + l.tax, 0)
  return {
    engine: null,
    engineRef: null,
    calculatedAt: new Date().toISOString(),
    warnings: [],
    shipToState: null,
    shipToPostalCode: null,
    addressIncomplete: false,
    subtotal: money(subtotal),
    discountTotal: '0.00',
    taxTotal: money(taxTotal),
    total: money(subtotal + taxTotal),
    lines: lines.map((l) => ({
      index: l.index,
      id: l.id,
      lineTotal: money(l.net),
      taxAmount: money(l.tax),
      lineTotalWithTax: money(l.net + l.tax),
      taxRate: l.rate?.rate ?? null,
      taxRateId: l.rate?.id ?? null,
      taxCode: null,
    })),
    jurisdictions: [],
    taxBreakdown: lines
      .filter((l) => l.rate)
      .map((l) => ({ taxRateId: l.rate.id, taxRateName: l.rate.name, taxRate: Number(l.rate.rate), taxableAmount: l.net, taxAmount: l.tax })),
  }
}

async function mockRoutes(page, env) {
  const invoices = [...seedInvoices]
  const byId = (url) => url.pathname.split('/')[3]

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/accounting-entities', () => ({ data: [entity] })],
    [`GET /api/accounting-entities/${entity.id}`, () => ({ data: entity })],
    [
      'GET /api/invoices',
      ({ url }) => {
        const type = url.searchParams.get('type')
        return pageOf(type === 'credit_note' ? [] : invoices)
      },
    ],
    [
      'POST /api/invoices',
      ({ json }) => {
        const totals = calculate(json.items)
        const customer = CUSTOMERS.find((c) => c.id === json.contactId)
        const id = 'inv_153'
        const created = {
          id,
          type: 'invoice',
          invoiceNumber: '2026-0153',
          status: 'draft',
          contactId: customer.id,
          contactName: customer.name,
          contactEmail: customer.email,
          issueDate: json.issueDate,
          dueDate: json.dueDate,
          currency: 'EUR',
          exchangeRate: null,
          subtotal: totals.subtotal,
          discountTotal: '0.00',
          taxTotal: totals.taxTotal,
          total: totals.total,
          totalAmount: Number(totals.total),
          amountPaid: '0.00',
          balanceDue: totals.total,
          reference: json.reference ?? null,
          notes: json.notes ?? null,
          internalNotes: null,
          billingAddress: customer.billingAddress,
          shippingAddress: null,
          taxBreakdown: totals.taxBreakdown,
          items: json.items.map((item, n) => ({
            id: `line_${n}`,
            invoiceId: id,
            description: item.description,
            quantity: String(item.quantity),
            unitPrice: money(Number(item.unitPrice)),
            unit: null,
            discountPercent: '0',
            taxRateId: item.taxRateId,
            taxRate: totals.lines[n].taxRate,
            taxAmount: totals.lines[n].taxAmount,
            lineTotal: totals.lines[n].lineTotal,
            lineTotalWithTax: totals.lines[n].lineTotalWithTax,
            accountId: null,
            sortOrder: n,
          })),
          payments: [],
          creditNotes: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
        invoices.unshift(created)
        return { data: created }
      },
    ],
    [/^GET \/api\/invoices\/[^/]+$/, ({ url }) => ({ data: invoices.find((inv) => inv.id === byId(url)) })],
    ['POST /api/sales-tax/calculate', ({ json }) => ({ data: calculate(json.items) })],
    [
      'GET /api/accounting-contacts',
      ({ url }) => {
        const q = (url.searchParams.get('search') ?? '').toLowerCase()
        return pageOf(CUSTOMERS.filter((c) => c.name.toLowerCase().includes(q)))
      },
    ],
    [/^GET \/api\/accounting-contacts\/[^/]+$/, ({ url }) => ({ data: CUSTOMERS.find((c) => c.id === byId(url)) })],
    ['GET /api/tax-rates', () => ({ data: taxRates })],
    ['GET /api/invoice-templates', () => ({ data: [] })],
    [
      'GET /api/accounting-settings/kor',
      () => ({
        data: {
          enabled: false, startDate: null, endDate: null, turnoverLimit: null, entityId: entity.id, available: true, active: false,
          year: new Date().getFullYear(), turnover: 0, limit: 20000, defaultLimit: 20000, level: 'ok', crossedBy: null,
        },
      }),
    ],
    ...shellRoutes,
  ])
}

async function run(d, page) {
  await d.caption('Click **New invoice** and choose **New invoice** in the menu')
  await d.click(page.getByRole('button', { name: 'New invoice', exact: true }).first())
  await d.click(page.getByRole('menuitem', { name: 'New invoice', exact: true }))

  await d.caption('Choose the **Customer**')
  await d.click(page.getByLabel('Customer', { exact: true }))
  await d.write('Holl')
  await d.click(page.getByRole('option', { name: /Hollandse Fietsen/ }))

  await d.caption('Describe what you sold under **Line items**')
  await d.type(page.getByLabel('Description', { exact: true }), LINE.description)
  await d.caption('Enter the **Unit price**. The VAT is added for you')
  await d.click(page.getByLabel('Unit price', { exact: true }))
  await page.keyboard.press('ControlOrMeta+a')
  await d.write(LINE.unitPrice)

  await d.caption('Write what the customer should read under **Notes**')
  await d.type(page.getByLabel('Notes (visible on invoice)'), NOTES)

  await d.caption('Click **Create draft**')
  await d.click(page.getByRole('button', { name: 'Create draft' }))

  const finalize = page.getByRole('button', { name: 'Finalize' })
  await finalize.waitFor({ state: 'visible' })
  await page.getByText('2026-0153').first().waitFor({ state: 'visible' })

  d.keepVisible(page.getByText('2026-0153').first(), page.getByText('€ 2.904,00').first())
  await d.caption('The invoice is saved as a draft, so you can still change it')
  await d.moveTo(page.getByText('Hollandse Fietsen B.V.').last())
  await d.caption('Is it ready? Click **Finalize**')
  await d.moveTo(finalize)
  await d.pause(800)
}

export default {
  name: 'weldbooks-invoices',
  app: 'weldbooks',
  url: (env) => `${env.platformBase}/preview/weldbooks/invoices`,
  readySelector: 'text=Van Dijk Architecten',
  intro: { title: 'How to create an invoice', subtitle: 'Write an invoice in WeldBooks and save it as a draft' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}

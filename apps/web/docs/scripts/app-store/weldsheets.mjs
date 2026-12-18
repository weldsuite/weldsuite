// WeldSheets' App Store images: Velvoort's 2026 sales by account with a
// chart, the list of the company's spreadsheets, and the Cargo C3 bill of
// materials with a formula open. The preview keeps spreadsheets in the browser
// (IndexedDB `weldsheets:preview`), so the workbooks are written there as
// snapshots (the engine's `WorkbookSnapshot`), formulas left to calculate on load.
import { CUSTOMERS } from './company.mjs'
import { appShot, daysAgo, hoursAgo, minutesAgo } from './shot.mjs'

const HOME = 'text=Start a new spreadsheet'
const NOTE = 'This preview keeps spreadsheets in your browser.'

// ---------------------------------------------------------------------------
// Building snapshots

/** The engine's style key: the canonical JSON of the style, keys in this order (sheets-engine model/styles.ts). */
const STYLE_KEYS = ['fontFamily', 'fontSize', 'bold', 'italic', 'underline', 'strike', 'color', 'fill', 'hAlign', 'vAlign', 'wrap', 'indent', 'rotation', 'borderTop', 'borderRight', 'borderBottom', 'borderLeft', 'numFmt']
const canonical = (v) => {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  const fields = Object.entries(v)
    .filter(([, x]) => x !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
  return `{${fields.join(',')}}`
}
const styleKey = (style) => {
  const parts = STYLE_KEYS.filter((k) => style[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(style[k])}`)
  return parts.length ? `{${parts.join(',')}}` : undefined
}

const FONT = { fontSize: 11 }
const EUR = '"€"#,##0;-"€"#,##0'
const EUR_CENTS = '"€"#,##0.00;-"€"#,##0.00'
const LINE = { style: 'thin', color: '#cbd5e1' }
const S = {
  title: { ...FONT, fontSize: 14, bold: true },
  note: { ...FONT, color: '#64748b', italic: true },
  head: { ...FONT, bold: true, fill: '#f1f5f9', borderBottom: LINE },
  headRight: { ...FONT, bold: true, fill: '#f1f5f9', borderBottom: LINE, hAlign: 'right' },
  headCentre: { ...FONT, bold: true, fill: '#f1f5f9', borderBottom: LINE, hAlign: 'center' },
  text: { ...FONT },
  centre: { ...FONT, hAlign: 'center' },
  number: { ...FONT, numFmt: '#,##0.0' },
  integer: { ...FONT, numFmt: '0' },
  integerRight: { ...FONT, numFmt: '0', hAlign: 'right' },
  textRight: { ...FONT, hAlign: 'right' },
  percent: { ...FONT, numFmt: '0.0%' },
  mutedRight: { ...FONT, color: '#64748b', hAlign: 'right' },
  eurMuted: { ...FONT, color: '#64748b', numFmt: EUR },
  eur: { ...FONT, numFmt: EUR },
  eurCents: { ...FONT, numFmt: EUR_CENTS },
  eurBold: { ...FONT, bold: true, numFmt: EUR },
  growth: { ...FONT, numFmt: '+0.0%;-0.0%' },
  totalLabel: { ...FONT, bold: true, fill: '#f8fafc', borderTop: LINE },
  totalBlank: { ...FONT, fill: '#f8fafc', borderTop: LINE },
  totalEur: { ...FONT, bold: true, fill: '#f8fafc', borderTop: LINE, numFmt: EUR },
  totalGrowth: { ...FONT, bold: true, fill: '#f8fafc', borderTop: LINE, numFmt: '+0.0%;-0.0%' },
  summaryLabel: { ...FONT, bold: true },
  summaryEur: { ...FONT, bold: true, numFmt: EUR_CENTS },
  summaryPct: { ...FONT, bold: true, numFmt: '0.0%' },
  muted: { ...FONT, color: '#64748b' },
}

/**
 * A sheet snapshot from rows of cells. A cell is a value, `'=FORMULA'`, or
 * `[value, styleName]`; `null` leaves it empty. `widths` are column widths in pixels.
 */
function sheet(id, name, rows, { widths = [], rowHeights = {}, extra = {} } = {}) {
  const cells = []
  rows.forEach((row, r) =>
    row.forEach((raw, c) => {
      if (raw === null || raw === undefined) return
      const [value, styleName] = Array.isArray(raw) ? raw : [raw, null]
      const style = styleName ? S[styleName] : FONT
      const cell = typeof value === 'string' && value.startsWith('=') ? { v: null, f: value.slice(1) } : { v: value }
      const s = styleKey(style)
      if (s) cell.s = s
      cells.push([r, c, cell])
    }),
  )
  return {
    id,
    name,
    rowCount: 1000,
    colCount: 26,
    rows: { defaultSize: 24, sizes: Object.entries(rowHeights).map(([r, h]) => [Number(r), h]) },
    cols: { defaultSize: 100, sizes: widths.map((w, i) => [i, w]).filter(([, w]) => w) },
    cells,
    ...extra,
  }
}

const range = (r1, c1, r2, c2) => ({ r1, c1, r2, c2 })

// ---------------------------------------------------------------------------
// Sales by account 2026

/** Share of each account's year per quarter: bikes sell in spring and summer. */
const SEASONS = [
  [0.17, 0.35, 0.31],
  [0.19, 0.33, 0.29],
  [0.16, 0.36, 0.32],
  [0.21, 0.31, 0.28],
]
/** Growth on 2025, per account (company.mjs order). */
const GROWTH = [0.124, 0.187, -0.042, 0.311, 0.068, 0.095, 0.226, -0.018, 0.274, 0.152, 0.4, 0.338]

const accounts = CUSTOMERS.map((c, i) => {
  const [w1, w2, w3] = SEASONS[i % SEASONS.length]
  const q = [w1, w2, w3].map((w) => Math.round((c.revenue * w) / 10) * 10)
  q.push(c.revenue - q[0] - q[1] - q[2])
  return { name: c.name, country: c.country, q, growth: GROWTH[i] }
}).sort((a, b) => b.q.reduce((s, x) => s + x, 0) - a.q.reduce((s, x) => s + x, 0))

/** 2025's quarters, all accounts together (2026 grew 16.4% on them). */
const LAST_YEAR = [221400, 388900, 352700, 208600]

const SALES_TAB = 'By account'
const salesFirst = 3
const salesLast = salesFirst + accounts.length - 1
const salesRows = [
  [['Sales by account 2026', 'title']],
  [['Revenue in euros, excluding VAT. Dealers and fleet customers.', 'note']],
  [['Account', 'head'], ['Country', 'headCentre'], ['Q1', 'headRight'], ['Q2', 'headRight'], ['Q3', 'headRight'], ['Q4', 'headRight'], ['Total', 'headRight'], ['vs 2025', 'headRight']],
  ...accounts.map((a, i) => {
    const r = salesFirst + i + 1
    return [[a.name, 'text'], [a.country, 'centre'], ...a.q.map((v) => [v, 'eur']), [`=SUM(C${r}:F${r})`, 'eurBold'], [a.growth, 'growth']]
  }),
  [
    ['Total 2026', 'totalLabel'],
    [null, 'totalBlank'],
    ...['C', 'D', 'E', 'F', 'G'].map((col) => [`=SUM(${col}${salesFirst + 1}:${col}${salesLast + 1})`, 'totalEur']),
    [0.164, 'totalGrowth'],
  ],
  [['Total 2025', 'muted'], null, ...LAST_YEAR.map((v) => [v, 'eurMuted']), [`=SUM(C${salesLast + 3}:F${salesLast + 3})`, 'eurMuted']],
  [],
  [['Summary', 'summaryLabel']],
  [['Accounts that grew on 2025', 'text'], null, null, null, null, null, [`=COUNTIF(H${salesFirst + 1}:H${salesLast + 1},">0")`, 'integerRight']],
  [['Average revenue per account', 'text'], null, null, null, null, null, [`=AVERAGE(G${salesFirst + 1}:G${salesLast + 1})`, 'eur']],
  [['Largest account', 'text'], null, null, null, null, null, [`=INDEX(A${salesFirst + 1}:A${salesLast + 1},MATCH(MAX(G${salesFirst + 1}:G${salesLast + 1}),G${salesFirst + 1}:G${salesLast + 1},0))`, 'textRight']],
  [['Share of the year in Q2 and Q3', 'text'], null, null, null, null, null, [`=(D${salesLast + 2}+E${salesLast + 2})/G${salesLast + 2}`, 'percent']],
]

const salesChart = {
  id: 'chart1',
  type: 'column',
  title: 'Revenue per quarter',
  categories: `'${SALES_TAB}'!$C$${salesFirst}:$F$${salesFirst}`,
  series: [
    { name: '"2025"', values: `'${SALES_TAB}'!$C$${salesLast + 3}:$F$${salesLast + 3}`, color: '#94a3b8' },
    { name: '"2026"', values: `'${SALES_TAB}'!$C$${salesLast + 2}:$F$${salesLast + 2}`, color: '#0f766e' },
  ],
  legend: 'bottom',
  anchor: { row: 2, col: 8, dx: 14, dy: 0 },
  width: 360,
  height: 24 * (accounts.length + 3),
}

const growthColours = [
  { id: 'cf_up', order: 0, ranges: [range(salesFirst, 7, salesLast + 1, 7)], rule: { type: 'condition', condition: { type: 'greater', value: 0 }, style: { color: '#15803d' } } },
  { id: 'cf_down', order: 1, ranges: [range(salesFirst, 7, salesLast + 1, 7)], rule: { type: 'condition', condition: { type: 'less', value: 0 }, style: { color: '#b91c1c' } } },
]

/** A second and third tab, so the workbook reads like one in use. */
const modelRows = [
  [['Bikes sold by model, 2026', 'title']],
  [],
  [['Model', 'head'], ['Q1', 'headRight'], ['Q2', 'headRight'], ['Q3', 'headRight'], ['Q4', 'headRight'], ['Total', 'headRight']],
  ...[
    ['Velvoort Stad S8', 182, 341, 307, 166],
    ['Velvoort Trek T10', 97, 214, 198, 88],
    ['Velvoort Cargo C2', 156, 402, 371, 311],
    ['Velvoort Fold F1', 64, 128, 117, 71],
    ['Velvoort Speed S45', 22, 49, 46, 25],
  ].map(([name, ...q], i) => [[name, 'text'], ...q.map((v) => [v, 'integer']), [`=SUM(B${i + 4}:E${i + 4})`, 'summaryLabel']]),
]
const targetRows = [
  [['Targets 2027', 'title']],
  [],
  [['Market', 'head'], ['Owner', 'head'], ['Revenue target', 'headRight']],
  ...[
    ['Netherlands', 'Joris van Dam', 410000],
    ['Germany', 'Joris van Dam', 470000],
    ['Nordics', 'Erik Lindqvist', 330000],
    ['Belgium', 'Joris van Dam', 130000],
    ['France, Spain, Italy', 'Joris van Dam', 260000],
    ['Austria', 'Erik Lindqvist', 85000],
  ].map(([market, owner, target]) => [[market, 'text'], [owner, 'text'], [target, 'eur']]),
]

const salesWorkbook = {
  version: 1,
  sheets: [
    sheet('sh_accounts', SALES_TAB, salesRows, {
      widths: [190, 64, 84, 84, 84, 84, 96, 72],
      rowHeights: { 0: 34 },
      extra: { charts: [salesChart], conditionalFormats: growthColours, props: { tabColor: '#0f766e' } },
    }),
    sheet('sh_models', 'By model', modelRows, { widths: [190], rowHeights: { 0: 34 } }),
    sheet('sh_targets', 'Targets 2027', targetRows, { widths: [170, 140, 130], rowHeights: { 0: 34 } }),
  ],
}

// ---------------------------------------------------------------------------
// Cargo C3 bill of materials

const parts = [
  ['Frame and cargo box, aluminium', 'Kanaal Metaalwerk', 1, 612, 8, true],
  ['Mid motor, 85 Nm', 'DriveLine Systems', 1, 486, 12, true],
  ['Battery, 750 Wh', 'Cellcraft GmbH', 1, 398, 14, true],
  ['Display and handlebar controls', 'Display Works', 1, 74.5, 6, true],
  ['Stepless hub', 'Varihub', 1, 189, 10, true],
  ['Carbon belt and sprockets', 'Beltwerk', 1, 62.4, 6, true],
  ['Hydraulic disc brake, 4 piston', 'Stopper Components', 2, 48.9, 5, true],
  ['Wheel, 24" front / 26" rear', 'Rimtec', 2, 71.25, 7, false],
  ['Tyre, puncture resistant', 'Rimtec', 2, 23.8, 4, false],
  ['Bench with two seat belts', 'Kanaal Metaalwerk', 1, 58, 8, false],
  ['Rain cover', 'Tentstof Leiden', 1, 41.6, 5, false],
  ['Lights, front and rear', 'Lumo Lights', 1, 36.9, 4, true],
  ['Double kickstand', 'Kanaal Metaalwerk', 1, 27.5, 8, false],
  ['Assembly and test (hours)', 'Velvoort Utrecht', 2.5, 38, 0, true],
]
const BOM_TAB = 'Bill of materials'
const bomFirst = 2
const bomLast = bomFirst + parts.length - 1
/** The cost-per-bike row (0-based), whose formula the third image opens. */
const BOM_TOTAL_ROW = bomLast + 2
const bomRows = [
  [['Cargo C3 bill of materials, per bike', 'title']],
  [['Part', 'head'], ['Supplier', 'head'], ['Qty', 'headRight'], ['Unit cost', 'headRight'], ['Line cost', 'headRight'], ['Lead time', 'headRight'], ['Ordered', 'headCentre']],
  ...parts.map(([part, supplier, qty, cost, weeks, ordered], i) => {
    const r = bomFirst + i + 1
    return [[part, 'text'], [supplier, 'muted'], [qty, qty % 1 ? 'number' : 'integer'], [cost, 'eurCents'], [`=C${r}*D${r}`, 'eurCents'], [weeks ? `${weeks} weeks` : 'in house', 'mutedRight'], [ordered, 'centre']]
  }),
  [],
  [['Cost per bike', 'summaryLabel'], null, null, null, [`=SUM(E${bomFirst + 1}:E${bomLast + 1})`, 'summaryEur']],
  [['Dealer price, excl. VAT', 'text'], null, null, null, [4100, 'eurCents']],
  [['Margin per bike', 'summaryLabel'], null, null, null, [`=E${BOM_TOTAL_ROW + 2}-E${BOM_TOTAL_ROW + 1}`, 'summaryEur']],
  [['Margin', 'text'], null, null, null, [`=E${BOM_TOTAL_ROW + 3}/E${BOM_TOTAL_ROW + 2}`, 'summaryPct']],
]
const bomWorkbook = {
  version: 1,
  sheets: [
    sheet('sh_bom', BOM_TAB, bomRows, {
      widths: [236, 160, 56, 96, 100, 86, 76],
      rowHeights: { 0: 34 },
      extra: {
        validations: [{ id: 'dv_ordered', ranges: [range(bomFirst, 6, bomLast, 6)], criteria: { type: 'checkbox' }, strict: true }],
        props: { tabColor: '#7c3aed' },
      },
    }),
    sheet('sh_suppliers', 'Suppliers', [
      [['Suppliers', 'title']],
      [],
      [['Supplier', 'head'], ['City', 'head'], ['Contact', 'head']],
      ...[
        ['Kanaal Metaalwerk', 'Utrecht', 'Ruud Bos'],
        ['DriveLine Systems', 'Eindhoven', 'Fleur Dekker'],
        ['Cellcraft GmbH', 'Stuttgart', 'Jonas Albrecht'],
        ['Rimtec', 'Gent', 'Elke Maes'],
      ].map((row) => row.map((v) => [v, 'text'])),
    ], { widths: [180, 120, 140], rowHeights: { 0: 34 } }),
  ],
}

// ---------------------------------------------------------------------------
// The list, and seeding

const SALES_ID = 'vvsales2026acct'
const BOM_ID = 'vvcargoc3bom'
/** [id, name, updated, created, workbook]: what the list shows, newest first. */
const files = [
  [SALES_ID, 'Sales by account 2026', minutesAgo(8), daysAgo(340), salesWorkbook],
  [BOM_ID, 'Cargo C3 bill of materials', hoursAgo(2), daysAgo(48), bomWorkbook],
  ['vvsheet03', 'Roadshow budget spring 2027', hoursAgo(26), daysAgo(12)],
  ['vvsheet04', 'Stock per model and warehouse', daysAgo(2), daysAgo(150)],
  ['vvsheet05', 'Dealer price list 2027', daysAgo(3), daysAgo(30)],
  ['vvsheet06', 'Warranty claims 2026', daysAgo(5), daysAgo(320)],
  ['vvsheet07', 'Webshop orders by country', daysAgo(7), daysAgo(90)],
  ['vvsheet08', 'Customer care rota January', daysAgo(9), daysAgo(16)],
  ['vvsheet09', 'Fleet lease calculator', daysAgo(14), daysAgo(200)],
]

/** Writes the spreadsheets into the preview's IndexedDB. */
async function seedSheets(page) {
  await page.evaluate(async (rows) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('weldsheets:preview', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('meta', { keyPath: 'id' })
        req.result.createObjectStore('snapshots')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'snapshots'], 'readwrite')
      for (const [id, name, updated, created, workbook] of rows) {
        tx.objectStore('meta').put({ id, name, createdAt: Date.parse(created), updatedAt: Date.parse(updated), canEdit: true })
        if (workbook) tx.objectStore('snapshots').put(workbook, id)
      }
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, files)
}

/** Seeds the spreadsheets and opens one. */
async function openSheet(page, id, readyText) {
  await seedSheets(page)
  await page.goto(page.url().replace(/\/weldsheets\/?$/, `/weldsheets/${id}`), { waitUntil: 'load' })
  await page.waitForSelector(`text=${readyText}`, { timeout: 60_000 })
  await page.waitForSelector('canvas', { timeout: 60_000 })
  await page.waitForTimeout(1500)
}

/** Selects a cell through the name box ("Cell reference"). */
async function goToCell(page, ref) {
  const box = page.getByLabel('Cell reference')
  await box.click()
  await box.fill(ref)
  await box.press('Enter')
  await page.waitForTimeout(300)
}

/** Parks the pointer on the empty part of the module sidebar, away from rows and buttons. */
const restMouse = (page) => page.mouse.move(150, 700)

export default [
  appShot('weldsheets', 1, 'Sales by account for 2026 per quarter, with totals and a chart comparing each quarter with 2025', '/weldsheets', HOME, {
    steps: async (page) => {
      await openSheet(page, SALES_ID, 'Sales by account 2026')
      await page.locator('[data-sidebar="trigger"]').first().click()
      await page.waitForTimeout(500)
      await goToCell(page, `G${salesLast + 2}`)
      await restMouse(page)
    },
    settle: 1500,
  }),
  appShot('weldsheets', 2, "Velvoort's spreadsheets in one list, newest first", '/weldsheets', HOME, {
    steps: async (page) => {
      await seedSheets(page)
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector('text=Sales by account 2026', { timeout: 60_000 })
      await page.getByText(NOTE).evaluate((el) => (el.style.visibility = 'hidden')).catch(() => {})
      await restMouse(page)
    },
  }),
  appShot('weldsheets', 3, 'The Cargo C3 bill of materials with the cost-per-bike formula open and its range outlined', '/weldsheets', HOME, {
    steps: async (page) => {
      await openSheet(page, BOM_ID, 'Cargo C3 bill of materials')
      await goToCell(page, `E${BOM_TOTAL_ROW + 1}`)
      await page.keyboard.press('F2')
      await restMouse(page)
    },
    settle: 1500,
  }),
]

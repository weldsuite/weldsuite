/**
 * The spreadsheets WeldSheets' start strip can begin with. Each is built from
 * the `weldsheets.templates` translations as a new spreadsheet's first
 * content, with a few example rows that show how it calculates.
 */

import { Engine, Sheet, Workbook, parseA1, parseRange, weekdayFromSerial, ymdFromSerial, type CellStyle, type Condition, type ConditionalStyle, type WorkbookSnapshot } from '@weldsuite/sheets-engine';
import type { useI18n } from '@/lib/i18n/provider';
import { numberFormats } from './editor/number-formats';

type Strings = ReturnType<typeof useI18n>['t']['weldsheets']['templates'];

const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#d1d5db';
const SHADE = '#f3f4f6';
const GREEN: ConditionalStyle = { fill: '#dcfce7', color: '#166534' };
const AMBER: ConditionalStyle = { fill: '#fef3c7', color: '#92400e' };
const RED: ConditionalStyle = { fill: '#fee2e2', color: '#991b1b' };
/** The weekly schedule's blocks. */
const BLOCKS = ['#dbeafe', '#dcfce7', '#fef3c7', '#ede9fe', '#fee2e2'];

const TITLE: CellStyle = { bold: true, fontSize: 18, color: INK, vAlign: 'middle' };
const SUBTITLE: CellStyle = { color: MUTED };
const HEAD: CellStyle = { bold: true, color: INK, fill: SHADE, vAlign: 'middle', borderBottom: { style: 'thin', color: LINE } };
const TOTAL: CellStyle = { bold: true, color: INK, borderTop: { style: 'thin', color: LINE } };
const BOLD: CellStyle = { bold: true, color: INK };
const RIGHT: CellStyle = { hAlign: 'right' };
const PERCENT: CellStyle = { numFmt: '0%' };
const TIME: CellStyle = { numFmt: 'h:mm' };
const COUNT: CellStyle = { numFmt: '#,##0' };

export interface TemplateContext {
  language: string;
  /** Today, as a spreadsheet date. */
  today: number;
  /** How the sheet writes dates, where that is not the language's own way (`sheetLocale`). */
  shortDate?: string;
}

const lines = (text: string) => text.split('\n').filter(Boolean);
/** Texts inside a formula. */
const quoted = (text: string) => `"${text.replaceAll('"', '""')}"`;
const capital = (text: string, language: string) => text.charAt(0).toLocaleUpperCase(language) + text.slice(1);

/** What a cell gets: text, a number, a formula (`{ f }`, in English), or nothing but its style. */
type Input = string | number | null | { f: string };

/** One sheet being written, with cells named as people name them ("B4"). */
class Page {
  private readonly book = new Workbook();
  private readonly sheet: Sheet;
  private rules = 0;
  readonly money: CellStyle;
  readonly date: CellStyle;

  constructor(
    name: string,
    widths: number[],
    readonly ctx: TemplateContext,
  ) {
    this.sheet = new Sheet('sheet1', name);
    this.book.sheets.push(this.sheet);
    widths.forEach((width, col) => this.sheet.cols.setSize(col, width));
    const formats = numberFormats(ctx.language, ctx.shortDate);
    this.money = { numFmt: formats.currency.code! };
    this.date = { numFmt: formats.date.code!, hAlign: 'left' };
  }

  /** Writes cells to the right of `at`; a style for all of them, or one each. */
  row(at: string, cells: Input[], styles: CellStyle | (CellStyle | undefined)[] = []): void {
    const { row, col } = parseA1(at)!;
    cells.forEach((input, i) => {
      const s = this.book.styles.intern(Array.isArray(styles) ? styles[i] : styles);
      const content = typeof input === 'object' && input ? { v: null, f: input.f } : { v: input };
      this.sheet.cells.set(row, col + i, { ...content, ...(s ? { s } : {}) });
    });
  }

  /** The same style in every cell of a range that holds nothing yet, for what is typed there later. */
  ready(range: string, styles: (CellStyle | undefined)[]): void {
    const { r1, r2, c1 } = parseRange(range)!;
    for (let row = r1; row <= r2; row++) {
      styles.forEach((style, i) => {
        const s = this.book.styles.intern(style);
        if (s && !this.sheet.cells.get(row, c1 + i)) this.sheet.cells.set(row, c1 + i, { v: null, s });
      });
    }
  }

  title(text: string, subtitle?: string): void {
    this.row('A1', [text], TITLE);
    this.height(1, 36);
    if (subtitle) this.row('A2', [subtitle], SUBTITLE);
  }

  height(row: number, px: number): void {
    this.sheet.rows.setSize(row - 1, px);
  }

  head(at: string, cells: string[], numbersFrom = cells.length): void {
    this.row(at, cells, cells.map((_, i) => (i < numbersFrom ? HEAD : { ...HEAD, ...RIGHT })));
    this.height(parseA1(at)!.row + 1, 28);
  }

  merge(range: string): void {
    this.sheet.merges.push(parseRange(range)!);
  }

  freeze(rows: number, cols = 0): void {
    this.sheet.freeze = { rows, cols };
  }

  hideGridlines(): void {
    this.sheet.props.gridlines = false;
  }

  highlight(range: string, condition: Condition, style: ConditionalStyle): void {
    const order = this.rules++;
    this.sheet.conditionalFormats.push({ id: `format${order}`, order, ranges: [parseRange(range)!], rule: { type: 'condition', condition, style } });
  }

  /** A choice from a list, which other text can replace. */
  choice(range: string, options: string[]): void {
    this.sheet.validations.push({ id: `choice${this.rules++}`, ranges: [parseRange(range)!], criteria: { type: 'list', values: options }, strict: false, dropdown: true });
  }

  done(): WorkbookSnapshot {
    return new Engine(this.book).toSnapshot();
  }
}

/** The month a date is in, or a day's name, in the sheet's language. */
function named(serial: number, language: string, options: Intl.DateTimeFormatOptions): string {
  const { year, month, day } = ymdFromSerial(serial);
  return capital(new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day)), language);
}

/** The Monday of the week a date is in. */
const mondayOf = (serial: number) => serial - ((weekdayFromSerial(serial) + 6) % 7);

// ---------------------------------------------------------------- the templates

function monthlyBudget({ shared, monthlyBudget: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [220, 110, 110, 110], ctx);
  const { money } = page;
  page.title(tt.name, named(ctx.today, ctx.language, { month: 'long', year: 'numeric' }));

  /** A part of the budget from `row`: its header, a line per item, and the total under them. Gives the total's row. */
  const part = (row: number, title: string, items: string, planned: number[], actual: number[], difference: (row: number) => string) => {
    page.head(`A${row}`, [title, tt.planned, tt.actual, tt.difference], 1);
    const names = lines(items);
    names.forEach((name, i) => {
      const at = row + 1 + i;
      page.row(`A${at}`, [name, planned[i] ?? 0, actual[i] ?? 0, { f: difference(at) }], [undefined, money, money, money]);
    });
    const first = row + 1;
    const last = row + names.length;
    const sum = (col: string) => ({ f: `SUM(${col}${first}:${col}${last})` });
    page.row(`A${last + 1}`, [shared.total, sum('B'), sum('C'), sum('D')], [TOTAL, { ...TOTAL, ...money }, { ...TOTAL, ...money }, { ...TOTAL, ...money }]);
    return last + 1;
  };

  const income = part(4, tt.income, tt.incomeItems, [3200, 150], [3200, 180], (at) => `C${at}-B${at}`);
  const costs = part(income + 2, tt.expenses, tt.expensesItems, [1100, 420, 180, 160, 190, 60, 150, 300], [1100, 455, 180, 140, 205, 60, 190, 300], (at) => `B${at}-C${at}`);
  const left: CellStyle = { ...BOLD, fill: SHADE };
  page.row(`A${costs + 2}`, [tt.left, { f: `B${income}-B${costs}` }, { f: `C${income}-C${costs}` }, { f: `C${costs + 2}-B${costs + 2}` }], [left, { ...left, ...money }, { ...left, ...money }, { ...left, ...money }]);
  page.highlight(`D5:D${costs + 2}`, { type: 'less', value: 0 }, { color: RED.color });
  return page.done();
}

/** The general VAT rate where the language is spoken; a number to change in the sheet. */
const vatRate = (language: string) => (language === 'fr' ? 0.2 : 0.21);

function invoice({ shared, invoice: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [270, 90, 130, 120], ctx);
  const { money, date } = page;
  page.hideGridlines();
  page.title(tt.company);
  page.row('D1', [tt.name], { ...TITLE, ...RIGHT });
  lines(tt.companyDetails).forEach((line, i) => page.row(`A${2 + i}`, [line], SUBTITLE));
  page.row('C2', [tt.number, `${ymdFromSerial(ctx.today).year}-001`], [SUBTITLE, RIGHT]);
  page.row('C3', [shared.date, ctx.today], [SUBTITLE, { ...date, ...RIGHT }]);
  page.row('C4', [tt.due, { f: 'D3+30' }], [SUBTITLE, { ...date, ...RIGHT }]);
  page.row('A6', [tt.billTo], BOLD);
  lines(tt.customer).forEach((line, i) => page.row(`A${7 + i}`, [line]));

  page.head('A11', [shared.description, tt.quantity, tt.price, shared.amount], 1);
  const examples: Input[][] = lines(tt.items).map((name, i) => [name, [2, 1][i] ?? 1, [75, 240][i] ?? 0]);
  for (let i = 0; i < 6; i++) {
    const at = 12 + i;
    page.row(`A${at}`, [...(examples[i] ?? [null, null, null]), { f: `IF(B${at}="","",B${at}*C${at})` }], [undefined, undefined, money, money]);
  }
  page.row('C18', [tt.subtotal, { f: 'SUM(D12:D17)' }], [{ ...TOTAL, bold: false }, { ...TOTAL, bold: false, ...money }]);
  page.row('B19', [vatRate(ctx.language), tt.vat, { f: 'D18*B19' }], [{ ...PERCENT, ...SUBTITLE }, undefined, money]);
  page.row('C20', [shared.total, { f: 'D18+D19' }], [TOTAL, { ...TOTAL, ...money }]);
  page.row('A22', [tt.note], SUBTITLE);
  return page.done();
}

function expenses({ shared, expenses: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [100, 210, 130, 100, 100, 32, 140, 100], ctx);
  const { money, date } = page;
  const categories = lines(tt.categories);
  page.title(tt.name);
  page.head('A3', [shared.date, shared.description, tt.category, tt.paidBy, shared.amount], 4);
  const rows: [daysAgo: number, category: number, by: string, amount: number][] = [
    [9, 0, 'Anna', 48.6],
    [8, 1, 'Tom', 62.4],
    [6, 2, 'Sofia', 24.95],
    [5, 3, 'Anna', 29],
    [2, 0, 'Tom', 31.5],
    [1, 4, 'Sofia', 18.75],
  ];
  lines(tt.items).forEach((name, i) => {
    const [daysAgo, category, by, amount] = rows[i]!;
    page.row(`A${4 + i}`, [ctx.today - daysAgo, name, categories[category]!, by, amount], [date, undefined, undefined, undefined, money]);
  });
  page.ready('A4:E33', [date, undefined, undefined, undefined, money]);
  page.choice('C4:C33', categories);

  page.head('G3', [tt.category, shared.total], 1);
  categories.forEach((category, i) => page.row(`G${4 + i}`, [category, { f: `SUMIF(C:C,G${4 + i},E:E)` }], [undefined, money]));
  const last = 3 + categories.length;
  page.row(`G${last + 1}`, [shared.total, { f: `SUM(H4:H${last})` }], [TOTAL, { ...TOTAL, ...money }]);
  page.freeze(3);
  return page.done();
}

function timesheet({ shared, timesheet: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [130, 110, 90, 90, 130, 100], ctx);
  const { money, date } = page;
  page.title(tt.name);
  page.row('A2', [shared.name, tt.yourName], [SUBTITLE]);
  page.row('A3', [shared.weekOf, mondayOf(ctx.today)], [SUBTITLE, date]);
  page.head('A5', [tt.day, shared.date, shared.start, shared.end, tt.break, tt.hours], 2);
  const worked: [number, number][] = [[9, 17.5], [8.5, 17], [9, 17.5], [9, 18], [8.5, 15]];
  for (let i = 0; i < 7; i++) {
    const at = 6 + i;
    const times = worked[i];
    page.row(
      `A${at}`,
      [named(mondayOf(ctx.today) + i, ctx.language, { weekday: 'long' }), { f: `B$3+${i}` }, times ? times[0] / 24 : null, times ? times[1] / 24 : null, times ? 0.5 / 24 : null, { f: `IF(D${at}="","",(D${at}-C${at}-E${at})*24)` }],
      [undefined, date, TIME, TIME, TIME, { numFmt: '0.00' }],
    );
  }
  page.row('A13', [shared.total, null, null, null, null, { f: 'SUM(F6:F12)' }], [TOTAL, TOTAL, TOTAL, TOTAL, TOTAL, { ...TOTAL, numFmt: '0.00' }]);
  page.row('E15', [tt.rate, 45], [SUBTITLE, money]);
  page.row('E16', [tt.pay, { f: 'F13*F15' }], [BOLD, { ...BOLD, ...money }]);
  return page.done();
}

function projectTracker({ shared, projectTracker: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [230, 110, 100, 100, 120, 100], ctx);
  const { date } = page;
  const statuses = lines(tt.statuses);
  const [toDo, doing, done, stuck] = statuses as [string, string, string, string];
  page.title(tt.name);
  page.row('A2', [tt.overall, { f: 'AVERAGE(F5:F200)' }], [SUBTITLE, { ...PERCENT, ...BOLD, hAlign: 'left' }]);
  page.head('A4', [tt.task, tt.owner, shared.start, shared.end, tt.status, tt.progress], 5);
  const rows: [owner: string, start: number, end: number, status: string, progress: number][] = [
    ['Anna', -14, -10, done, 1],
    ['Tom', -10, -3, done, 1],
    ['Sofia', -3, 7, doing, 0.6],
    ['Tom', 2, 10, stuck, 0.2],
    ['Anna', 10, 15, toDo, 0],
    ['Sofia', 15, 18, toDo, 0],
  ];
  const monday = mondayOf(ctx.today);
  lines(tt.tasks).forEach((task, i) => {
    const [owner, start, end, status, progress] = rows[i]!;
    page.row(`A${5 + i}`, [task, owner, monday + start, monday + end, status, progress], [undefined, undefined, date, date, undefined, PERCENT]);
  });
  page.ready('A5:F30', [undefined, undefined, date, date, undefined, PERCENT]);
  page.choice('E5:E30', statuses);
  page.highlight('E5:E30', { type: 'textIs', value: done }, GREEN);
  page.highlight('E5:E30', { type: 'textIs', value: doing }, AMBER);
  page.highlight('E5:E30', { type: 'textIs', value: stuck }, RED);
  page.freeze(4);
  return page.done();
}

function weekSchedule({ shared, weekSchedule: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [70, ...Array.from({ length: 7 }, () => 125)], ctx);
  const monday = mondayOf(ctx.today);
  const line = { style: 'thin' as const, color: LINE };
  page.hideGridlines();
  page.title(tt.name);
  page.row('A2', [shared.weekOf, monday], [SUBTITLE, page.date]);
  page.head('A4', ['', ...Array.from({ length: 7 }, (_, i) => named(monday + i, ctx.language, { weekday: 'long' }))]);
  const slot: CellStyle = { borderBottom: line, borderRight: line, vAlign: 'middle', wrap: 'wrap' };
  for (let hour = 8; hour <= 18; hour++) {
    const at = hour - 3;
    page.height(at, 32);
    page.row(`A${at}`, [hour / 24, ...Array.from({ length: 7 }, () => null)], [{ ...slot, ...TIME, ...SUBTITLE, hAlign: 'right' }, ...Array.from({ length: 7 }, () => slot)]);
  }
  const blocks: [range: string, item: number][] = [['B6:B7', 0], ['C5:C8', 1], ['D11:D12', 2], ['F6:F7', 3], ['E13:E14', 4], ['F11:F13', 1]];
  const names = lines(tt.items);
  for (const [range, item] of blocks) {
    const style: CellStyle = { ...slot, fill: BLOCKS[item]!, color: INK, hAlign: 'center' };
    page.row(range.split(':')[0]!, [names[item]!], style);
    page.merge(range);
  }
  page.freeze(4, 1);
  return page.done();
}

function inventory({ inventory: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [190, 100, 90, 90, 110, 110, 130], ctx);
  const { money } = page;
  page.title(tt.name);
  page.row('A2', [tt.totalValue, { f: 'SUM(F5:F200)' }], [SUBTITLE, { ...BOLD, ...money, hAlign: 'left' }]);
  page.head('A4', [tt.item, tt.code, tt.stock, tt.minimum, tt.price, tt.value, tt.order], 2);
  const rows: [code: string, stock: number, minimum: number, price: number][] = [
    ['A-101', 24, 10, 189],
    ['A-102', 6, 8, 420],
    ['B-201', 31, 15, 249],
    ['B-202', 12, 20, 59],
    ['C-301', 18, 10, 39.5],
    ['C-302', 9, 10, 129],
  ];
  const names = lines(tt.items);
  for (let i = 0; i < 30; i++) {
    const at = 5 + i;
    page.row(
      `A${at}`,
      [names[i] ?? null, ...(rows[i] ?? [null, null, null, null]), { f: `IF(C${at}="","",C${at}*E${at})` }, { f: `IF(C${at}="","",IF(C${at}<D${at},${quoted(tt.orderMore)},""))` }],
      [undefined, undefined, COUNT, COUNT, money, money, RIGHT],
    );
  }
  page.highlight('G5:G34', { type: 'textIs', value: tt.orderMore }, AMBER);
  page.freeze(4);
  return page.done();
}

function salesTracker({ shared, salesTracker: tt }: Strings, ctx: TemplateContext): WorkbookSnapshot {
  const page = new Page(tt.name, [140, 110, 110, 110, 120], ctx);
  const { money } = page;
  const { year } = ymdFromSerial(ctx.today);
  page.title(tt.name, String(year));
  page.head('A4', [tt.month, tt.target, tt.sales, tt.difference, tt.share], 1);
  const sales = [18_400, 19_250, 22_100, 20_300, 24_800, 23_950];
  const share: CellStyle = { numFmt: '0%' };
  for (let i = 0; i < 12; i++) {
    const at = 5 + i;
    page.row(
      `A${at}`,
      [capital(new Intl.DateTimeFormat(ctx.language, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(year, i, 1)), ctx.language), 20_000 + 500 * i, sales[i] ?? null, { f: `IF(C${at}="","",C${at}-B${at})` }, { f: `IF(C${at}="","",C${at}/B${at})` }],
      [undefined, money, money, money, share],
    );
  }
  const total = { ...TOTAL, ...money };
  // Against the target of the months that have sales.
  page.row('A17', [shared.total, { f: 'SUM(B5:B16)' }, { f: 'SUM(C5:C16)' }, { f: 'SUM(D5:D16)' }, { f: 'IF(C17=0,"",C17/SUMIF(C5:C16,">0",B5:B16))' }], [TOTAL, total, total, total, { ...TOTAL, ...share }]);
  page.highlight('D5:D16', { type: 'less', value: 0 }, { color: RED.color });
  page.highlight('E5:E16', { type: 'greaterOrEqual', value: 1 }, GREEN);
  return page.done();
}

export type TemplateId = 'monthlyBudget' | 'invoice' | 'expenses' | 'timesheet' | 'projectTracker' | 'weekSchedule' | 'inventory' | 'salesTracker';

export interface SheetTemplate {
  id: TemplateId;
  build: (strings: Strings, ctx: TemplateContext) => WorkbookSnapshot;
}

export const TEMPLATES: readonly SheetTemplate[] = [
  { id: 'monthlyBudget', build: monthlyBudget },
  { id: 'invoice', build: invoice },
  { id: 'expenses', build: expenses },
  { id: 'timesheet', build: timesheet },
  { id: 'projectTracker', build: projectTracker },
  { id: 'weekSchedule', build: weekSchedule },
  { id: 'inventory', build: inventory },
  { id: 'salesTracker', build: salesTracker },
];

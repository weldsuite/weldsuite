import { describe, expect, it } from 'vitest';
import { Engine, formatValue, parseA1, readSpreadsheet, serialFromYMD, writeXlsx, type WorkbookSnapshot } from '@weldsuite/sheets-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { es } from '@weldsuite/i18n/locales/es';
import { fr } from '@weldsuite/i18n/locales/fr';
import { nl } from '@weldsuite/i18n/locales/nl';
import { sheetLocale } from './editor/number-formats';
import { TEMPLATES, type TemplateId } from './templates';

const LANGUAGES = { en, nl, es, fr };
/** A Wednesday. */
const today = serialFromYMD(2026, 12, 30);
const build = (id: TemplateId, language: keyof typeof LANGUAGES = 'en') => TEMPLATES.find((t) => t.id === id)!.build(LANGUAGES[language].weldsheets.templates, { language, today });

function open(snapshot: WorkbookSnapshot) {
  const engine = Engine.fromSnapshot(snapshot);
  const sheet = engine.workbook.sheets[0]!;
  return {
    engine,
    sheet,
    value: (at: string) => {
      const { row, col } = parseA1(at)!;
      return engine.getValue(sheet.id, row, col);
    },
    shown: (at: string, language = 'en') => {
      const { row, col } = parseA1(at)!;
      const style = engine.workbook.styles.get(sheet.styleKeyAt(row, col));
      return formatValue(engine.getValue(sheet.id, row, col), style?.numFmt, sheetLocale(language, null).format).text;
    },
  };
}
const allValues = (snapshot: WorkbookSnapshot) => {
  const { engine, sheet } = open(snapshot);
  return snapshot.sheets[0]!.cells.map(([row, col]) => engine.getValue(sheet.id, row, col));
};

describe('the built-in spreadsheet templates', () => {
  it.each(TEMPLATES.map(({ id }) => [id] as const))('%s holds all of its texts and no error, in every hand-kept language', (id) => {
    for (const [language, { weldsheets }] of Object.entries(LANGUAGES)) {
      const snapshot = build(id, language as keyof typeof LANGUAGES);
      const values = allValues(snapshot);
      const text = [snapshot.sheets[0]!.name, ...values, JSON.stringify(snapshot.sheets[0]!.validations ?? [])].join('\n');
      for (const value of Object.values(weldsheets.templates[id])) for (const line of value.split('\n')) expect(text).toContain(line);
      // An error is a value of its own kind, not text or a number.
      expect(values.filter((value) => value !== null && typeof value === 'object')).toEqual([]);
      expect(text).not.toMatch(/undefined|NaN|#[A-Z]+[!?]/);
    }
  });

  it('calculate', () => {
    const budget = open(build('monthlyBudget'));
    expect(['B7', 'C7', 'B18', 'C18', 'C20', 'D20'].map(budget.value)).toEqual([3350, 3380, 2560, 2630, 750, -40]);
    const invoice = open(build('invoice'));
    expect(['D12', 'D13', 'D14', 'D18'].map(invoice.value)).toEqual([150, 240, '', 390]);
    expect(invoice.value('D20')).toBeCloseTo(471.9);
    expect(open(build('invoice', 'fr')).value('D20')).toBeCloseTo(468);
    const expenses = open(build('expenses'));
    expect(expenses.value('H4')).toBeCloseTo(80.1);
    expect(expenses.value('H9')).toBeCloseTo(215.2);
    const hours = open(build('timesheet'));
    expect(hours.value('F13')).toBeCloseTo(38.5);
    expect(hours.value('F16')).toBeCloseTo(1732.5);
    expect(open(build('projectTracker')).value('B2')).toBeCloseTo(2.8 / 6);
    const stock = open(build('inventory'));
    expect(['G5', 'G6', 'G8', 'G10', 'G11'].map(stock.value)).toEqual(['', 'Order more', 'Order more', 'Order more', '']);
    const sales = open(build('salesTracker'));
    expect(sales.value('C17')).toBe(128_800);
    expect(sales.value('E17')).toBeCloseTo(128_800 / 127_500);
    expect(sales.value('D11')).toBe('');
  });

  it('write dates, days and money as the language does', () => {
    const nlHours = open(build('timesheet', 'nl'));
    expect(['A6', 'B6', 'A12'].map((at) => nlHours.shown(at, 'nl'))).toEqual(['Maandag', '28-12-2026', 'Zondag']);
    expect(nlHours.shown('C6', 'nl')).toBe('9:00');
    expect(open(build('monthlyBudget', 'nl')).shown('B5', 'nl')).toBe('€ 3.200,00');
    expect(open(build('monthlyBudget')).shown('B5')).toBe('€3,200.00');
    expect(open(build('monthlyBudget', 'fr')).value('A2')).toBe('Décembre 2026');
  });

  // In a workspace a template is sent to the server as an Excel file, which reads it with this same engine.
  it.each(TEMPLATES.map(({ id }) => [id] as const))('%s comes through an Excel file whole', async (id) => {
    const made = build(id, 'nl');
    const { format: locale } = sheetLocale('nl', null);
    const { workbook, warnings } = await readSpreadsheet('template.xlsx', await writeXlsx(Engine.fromSnapshot(made), { locale }), { locale });
    expect(warnings).toEqual([]);
    const before = open(made);
    const after = open(workbook);
    expect(workbook.sheets).toHaveLength(1);
    expect(after.sheet.name).toBe(before.sheet.name);
    expect(after.sheet.freeze).toEqual(before.sheet.freeze);
    expect(after.sheet.merges).toHaveLength(before.sheet.merges.length);
    expect(after.sheet.props.gridlines ?? true).toBe(before.sheet.props.gridlines ?? true);
    expect(after.sheet.conditionalFormats.map(({ rule }) => rule)).toEqual(before.sheet.conditionalFormats.map(({ rule }) => rule));
    expect(after.sheet.validations.map(({ criteria }) => criteria)).toEqual(before.sheet.validations.map(({ criteria }) => criteria));
    for (let col = 0; col < 8; col++) expect(Math.abs(after.sheet.cols.sizeOf(col) - before.sheet.cols.sizeOf(col))).toBeLessThanOrEqual(1);
    for (const [row, col] of made.sheets[0]!.cells) {
      const [a, b] = [before, after].map(({ engine, sheet }) => {
        const cell = sheet.cells.get(row, col);
        const style = engine.workbook.styles.get(sheet.styleKeyAt(row, col));
        return { value: engine.getValue(sheet.id, row, col), formula: cell?.f, bold: !!style?.bold, fill: style?.fill?.toLowerCase(), numFmt: style?.numFmt, hAlign: style?.hAlign };
      });
      expect(b).toEqual(a);
    }
  });
});

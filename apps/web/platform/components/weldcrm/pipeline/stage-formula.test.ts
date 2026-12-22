import { describe, expect, it } from 'vitest';
import { MAX_FORMULA_LENGTH, compileFormula } from './stage-formula';

const deals = [100, 200, 600];
const run = (source: string, values = deals) => compileFormula(source)?.run(values);
const value = (source: string, values = deals) => run(source, values)?.value;

describe('the stage formula', () => {
  it('reads the variables the modal names', () => {
    expect(value('total_value')).toBe(900);
    expect(value('average_value')).toBe(300);
    expect(value('count')).toBe(3);
  });

  it('works through the modal’s own examples', () => {
    expect(value('total_value * 0.9')).toBe(810);
    expect(value('average_value * count')).toBe(900);
    expect(value('count / 2')).toBe(1.5);
    expect(value('SUM(deals) * 0.85')).toBeCloseTo(765);
  });

  it('keeps the usual precedence, brackets, signs and spaces', () => {
    expect(value('2 + 3 * 4')).toBe(14);
    expect(value('(2 + 3) * 4')).toBe(20);
    expect(value('10 - 2 - 3')).toBe(5);
    expect(value('100 / 10 / 2')).toBe(5);
    expect(value('-count + 10')).toBe(7);
    expect(value('--2 * -.5')).toBe(-1);
    expect(value('  1.5\n* 4 ')).toBe(6);
  });

  it('has SUM, AVG, MIN, MAX and COUNT, over deals or over numbers', () => {
    expect(value('sum(deals)')).toBe(900);
    expect(value('AVG(deals)')).toBe(300);
    expect(value('MIN(deals)')).toBe(100);
    expect(value('MAX(deals, 1000)')).toBe(1000);
    expect(value('COUNT(deals)')).toBe(3);
    expect(value('max(total_value - 1000, 0)')).toBe(0);
  });

  it('is zero over an empty stage, and not a number when it divides by nothing', () => {
    for (const source of ['total_value', 'average_value', 'MIN(deals)', 'MAX(deals)', 'count']) {
      expect(value(source, [])).toBe(0);
    }
    expect(Number.isFinite(value('total_value / count', []))).toBe(false);
  });

  it('knows an amount from a plain number', () => {
    for (const source of ['total_value', 'total_value * 0.9', 'average_value * count', 'total_value / 2', 'SUM(deals)', 'count * MAX(deals)', 'MIN(deals)']) {
      expect(run(source)?.money, source).toBe(true);
    }
    for (const source of ['count', 'count / 2', 'total_value / average_value', 'COUNT(deals)', '42']) {
      expect(run(source)?.money, source).toBe(false);
    }
  });

  it('says whether the amounts matter', () => {
    const uses = (source: string) => compileFormula(source)?.usesAmounts;
    expect(uses('count / 2')).toBe(false);
    expect(uses('COUNT(deals) * 2')).toBe(false);
    expect(uses('total_value / average_value')).toBe(true);
    expect(uses('COUNT(deals) + MAX(deals)')).toBe(true);
  });

  it.each([
    '',
    '   ',
    'Custom Formula',
    'total',
    'deals',
    'deals * 2',
    '1 +',
    '* 2',
    '(1 + 2',
    '1 + 2)',
    '1 2',
    '1,5',
    'SUM deals',
    'SUM()',
    'SUM(deals,)',
    'nope(1)',
    '2 ** 3',
    'count; count',
    'total_value.toString()',
    'constructor',
    'toString(1)',
    '__proto__',
    'alert(1)',
    'window["x"]',
    '1e3',
  ])('refuses %j', (source) => {
    expect(compileFormula(source)).toBeNull();
  });

  it('refuses a formula too long to be one, however it nests', () => {
    expect(compileFormula(`${'('.repeat(5000)}1${')'.repeat(5000)}`)).toBeNull();
    expect(compileFormula('1'.padEnd(MAX_FORMULA_LENGTH + 1, ' '))).toBeNull();
    expect(value(`${'('.repeat(99)}1${')'.repeat(99)}`)).toBe(1);
  });
});

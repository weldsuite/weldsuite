import { describe, expect, it } from 'vitest';
import { formulaProblem, formulasWithoutSeries } from './formulas-editor';

const after = (expression: string, removed: number) => formulasWithoutSeries([{ expression }], removed)[0]!.expression;

describe('formulasWithoutSeries', () => {
  it('follows the series that move up a letter', () => {
    expect(after('C / A * 100', 1)).toBe('B / A * 100');
    expect(after('c + d', 0)).toBe('B + C');
  });

  it('leaves a gap where the removed series was, which stops the report until it is filled in', () => {
    expect(after('A / B', 1)).toBe('A / ?');
    expect(formulaProblem('A / ?', 1)).toMatchObject({ code: 'seriesRemoved', position: 5 });
    expect(formulaProblem('A / A', 1)).toBeNull();
  });

  it('leaves formulas alone that use earlier series only', () => {
    const formulas = [{ expression: 'A * 2', label: 'Twice' }];
    expect(formulasWithoutSeries(formulas, 1)[0]).toBe(formulas[0]);
  });
});

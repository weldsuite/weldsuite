import { describe, expect, it } from 'vitest';
import { duration, len, numberWithUnit, pct } from './xml';

describe('odp value parsers', () => {
  it('reads a number and its unit', () => {
    expect(numberWithUnit(' 2.5cm ')).toEqual({ n: 2.5, unit: 'cm' });
    expect(numberWithUnit('-90 DEG')).toEqual({ n: -90, unit: 'deg' });
    expect(numberWithUnit('.5')).toEqual({ n: 0.5, unit: '' });
    expect(numberWithUnit('3.')).toEqual({ n: 3, unit: '' });
    expect(numberWithUnit('1e-3rad')).toEqual({ n: 0.001, unit: 'rad' });
    expect(numberWithUnit('50%')).toEqual({ n: 50, unit: '%' });
    for (const bad of [undefined, '', 'cm', '1.2.3', '--1', '1 2', 'e5']) expect(numberWithUnit(bad)).toBeNull();
  });

  it('turns lengths into points and percentages into fractions', () => {
    expect(len('1in')).toBe(72);
    expect(len('12')).toBe(12);
    expect(len('2.54cm')).toBeCloseTo(72);
    expect(len('50%')).toBeUndefined();
    expect(len('3em')).toBeUndefined();
    expect(len('1constructor')).toBeUndefined();
    expect(pct('50%')).toBe(0.5);
    expect(pct('-25 %')).toBe(-0.25);
    expect(pct('50')).toBeUndefined();
  });

  it('reads ISO 8601 durations and clock values', () => {
    expect(duration('PT00H00M05S')).toBe(5000);
    expect(duration('PT1.5S')).toBe(1500);
    expect(duration('P1DT1H')).toBe(90_000_000);
    expect(duration('pt2m')).toBe(120_000);
    expect(duration('500ms')).toBe(500);
    expect(duration('1.5s')).toBe(1500);
    expect(duration(' 2 min ')).toBe(120_000);
    expect(duration('3')).toBe(3000);
    for (const bad of [undefined, '', 'P', 'PT', 'PT5S5S', 'PT5S1M', 'P1M', 'PT1X', 'P1DT1HT2M', 'soon']) expect(duration(bad)).toBeUndefined();
  });

  it('stays fast on long runs of digits and spaces that do not match', () => {
    const digits = '1'.repeat(50_000);
    const spaces = ' '.repeat(50_000);
    const started = performance.now();
    expect(numberWithUnit(`${digits}x1`)).toBeNull();
    expect(len(`1${spaces}cm${spaces}x`)).toBeUndefined();
    expect(pct(`${digits}.${digits}.%`)).toBeUndefined();
    expect(duration(`P${digits}D${digits}`)).toBeUndefined();
    expect(duration(`${digits}${spaces}s${spaces}x`)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

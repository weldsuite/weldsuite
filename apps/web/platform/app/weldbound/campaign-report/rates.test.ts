import { describe, expect, it } from 'vitest';
import type { BoundReportCounters } from '@weldsuite/app-api-client/schemas/bound';
import { ratio, reportRates } from './rates';

const counters: BoundReportCounters = {
  recipientsTotal: 1000,
  submittedCount: 950,
  deliveredCount: 900,
  bouncedCount: 40,
  softBouncedCount: 10,
  failedCount: 0,
  skippedCount: 50,
  openedCount: 450,
  openTotal: 700,
  clickedCount: 90,
  clickTotal: 120,
  machineClickTotal: 30,
  unsubscribedCount: 9,
  complainedCount: 1,
};

describe('ratio', () => {
  it('is zero without a denominator and never leaves 0..1', () => {
    expect(ratio(5, 0)).toBe(0);
    expect(ratio(5, -1)).toBe(0);
    expect(ratio(2, 1)).toBe(1);
    expect(ratio(-1, 4)).toBe(0);
    expect(ratio(1, 4)).toBe(0.25);
  });
});

describe('reportRates', () => {
  it('measures delivery and bounces against attempted mails, engagement against delivered ones', () => {
    const rates = reportRates(counters);
    expect(rates.delivery).toBeCloseTo(900 / 950);
    expect(rates.bounce).toBeCloseTo(40 / 950);
    expect(rates.open).toBeCloseTo(0.5);
    expect(rates.click).toBeCloseTo(0.1);
    expect(rates.unsubscribe).toBeCloseTo(0.01);
    expect(rates.complaint).toBeCloseTo(1 / 900);
  });

  it('is all zeros for a campaign that has not sent', () => {
    const empty = Object.fromEntries(Object.keys(counters).map((key) => [key, 0])) as BoundReportCounters;
    expect(Object.values(reportRates(empty))).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

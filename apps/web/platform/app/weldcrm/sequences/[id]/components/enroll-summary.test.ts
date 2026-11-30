import { describe, it, expect } from 'vitest';
import { getEnrollOutcome, getEnrollSummaryParts } from './enroll-summary';

describe('getEnrollOutcome', () => {
  it('uses alreadyEnrolled from the API', () => {
    expect(getEnrollOutcome({ enrolled: 2, alreadyEnrolled: 1 }, 5)).toEqual({ enrolled: 2, alreadyEnrolled: 1 });
  });

  it('falls back to selected minus enrolled on older servers', () => {
    expect(getEnrollOutcome({ enrolled: 2 }, 5)).toEqual({ enrolled: 2, alreadyEnrolled: 3 });
    expect(getEnrollOutcome(undefined, 1)).toEqual({ enrolled: 0, alreadyEnrolled: 1 });
  });

  it('never goes negative', () => {
    expect(getEnrollOutcome({ enrolled: 3 }, 1).alreadyEnrolled).toBe(0);
  });
});

describe('getEnrollSummaryParts', () => {
  it('says one person was already in the sequence in the singular', () => {
    expect(getEnrollSummaryParts({ enrolled: 0, alreadyEnrolled: 1 })).toEqual([{ key: 'alreadyEnrolledOne', count: 1 }]);
  });

  it('says several were already in it in the plural', () => {
    expect(getEnrollSummaryParts({ enrolled: 0, alreadyEnrolled: 4 })).toEqual([{ key: 'alreadyEnrolled', count: 4 }]);
  });

  it('reports enrolled and already enrolled together', () => {
    expect(getEnrollSummaryParts({ enrolled: 1, alreadyEnrolled: 1 })).toEqual([
      { key: 'enrolledSuccess', count: 1 },
      { key: 'alsoAlreadyInOne', count: 1 },
    ]);
    expect(getEnrollSummaryParts({ enrolled: 3, alreadyEnrolled: 2 })).toEqual([
      { key: 'enrolledSuccessPlural', count: 3 },
      { key: 'alsoAlreadyIn', count: 2 },
    ]);
  });

  it('only reports enrolled when nobody was already in', () => {
    expect(getEnrollSummaryParts({ enrolled: 2, alreadyEnrolled: 0 })).toEqual([{ key: 'enrolledSuccessPlural', count: 2 }]);
  });
});

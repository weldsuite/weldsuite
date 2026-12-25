import { describe, expect, it } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { planLimitMessage } from './plan-limit';

const refusal = (status: number, code: string) =>
  new ApiError('failed', status, { error: { code, message: 'Shared mailboxes are full.' } });

describe('planLimitMessage', () => {
  it("gives the API's words for a full plan", () => {
    expect(planLimitMessage(refusal(403, 'PLAN_LIMIT_REACHED'))).toBe('Shared mailboxes are full.');
  });

  it('leaves every other failure to the caller', () => {
    expect(planLimitMessage(refusal(403, 'FORBIDDEN'))).toBeNull();
    expect(planLimitMessage(new ApiError('failed', 500))).toBeNull();
    expect(planLimitMessage(new Error('offline'))).toBeNull();
  });
});

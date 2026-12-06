/**
 * Usage limits in the API clients (ADR BILL-017): a metered action refused
 * with 402 `USAGE_LIMIT_REACHED` reaches the store the limit dialog reads,
 * and the request still rejects for the caller.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultStore } from 'jotai';
import { ApiError, createClientApi } from '@weldsuite/api-client';
import { usageLimitDetailsOf } from '@weldsuite/api-client/usage-limit';
import { dismissUsageLimit, reportUsageLimit, usageLimitAtom } from './usage-limit';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const details = {
  meter: 'emails',
  used: 3000,
  allowance: 3000,
  reason: 'plan_stops',
  period: '2026-12',
  resetsAt: '2027-01-01T00:00:00Z',
  topUp: false,
  upgrade: true,
};

const limitReached = (body: unknown = details) =>
  json({ error: { code: 'USAGE_LIMIT_REACHED', message: 'Monthly allowance reached', details: body } }, 402);

afterEach(() => {
  dismissUsageLimit();
  vi.unstubAllGlobals();
});

describe('usageLimitDetailsOf', () => {
  it('reads the details of a 402 USAGE_LIMIT_REACHED', () => {
    expect(usageLimitDetailsOf(402, { error: { code: 'USAGE_LIMIT_REACHED', details } })).toEqual(details);
  });

  it('ignores every other answer', () => {
    expect(usageLimitDetailsOf(403, { error: { code: 'USAGE_LIMIT_REACHED', details } })).toBeUndefined();
    expect(usageLimitDetailsOf(402, { error: { code: 'PAYMENT_REQUIRED' } })).toBeUndefined();
    expect(usageLimitDetailsOf(402, null)).toBeUndefined();
    expect(usageLimitDetailsOf(402, { error: 'USAGE_LIMIT_REACHED' })).toBeUndefined();
  });
});

describe('reportUsageLimit', () => {
  it('keeps parsed details for the dialog', () => {
    reportUsageLimit(details);
    expect(getDefaultStore().get(usageLimitAtom)).toEqual(details);
    dismissUsageLimit();
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('drops details that do not parse', () => {
    reportUsageLimit({ meter: 'emails' });
    expect(getDefaultStore().get(usageLimitAtom)).toBeNull();
  });

  it('keeps the first refusal when the same meter is refused again', () => {
    reportUsageLimit(details);
    const first = getDefaultStore().get(usageLimitAtom);
    reportUsageLimit({ ...details, used: 3001 });
    expect(getDefaultStore().get(usageLimitAtom)).toBe(first);
    reportUsageLimit({ ...details, meter: 'sign_requests' });
    expect(getDefaultStore().get(usageLimitAtom)?.meter).toBe('sign_requests');
  });
});

describe('createClientApi with onUsageLimit', () => {
  it('reports the refusal and still rejects with it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => limitReached()));
    const api = createClientApi({
      getToken: () => Promise.resolve('at-1'),
      baseUrl: 'https://api.example.test',
      onUsageLimit: reportUsageLimit,
    });
    const error = await api.post('/sign/requests', {}).catch((err: unknown) => err);
    expect(getDefaultStore().get(usageLimitAtom)).toEqual(details);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(402);
    expect((error as ApiError).code).toBe('USAGE_LIMIT_REACHED');
  });

  it('says nothing for other errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'FORBIDDEN', message: 'No' } }, 403)));
    const onUsageLimit = vi.fn();
    const api = createClientApi({ getToken: () => Promise.resolve('at-1'), baseUrl: 'https://api.example.test', onUsageLimit });
    await expect(api.get('/sign/requests')).rejects.toBeInstanceOf(ApiError);
    expect(onUsageLimit).not.toHaveBeenCalled();
  });
});

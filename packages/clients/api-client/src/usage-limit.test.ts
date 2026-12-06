import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createClientApi } from './client.js';
import { USAGE_LIMIT_REACHED, onUsageLimitReached, reportUsageLimit, usageLimitDetailsOf } from './usage-limit.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const details = { meter: 'emails', used: 3000, allowance: 3000, reason: 'plan_stops' };

const limitReached = (body: unknown = details) =>
  json({ error: { code: USAGE_LIMIT_REACHED, message: 'Monthly allowance reached', details: body } }, 402);

const unsubscribes: Array<() => void> = [];
const listen = () => {
  const listener = vi.fn();
  unsubscribes.push(onUsageLimitReached(listener));
  return listener;
};

afterEach(() => {
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  vi.unstubAllGlobals();
});

describe('usageLimitDetailsOf', () => {
  it('reads the details of a 402 USAGE_LIMIT_REACHED', () => {
    expect(usageLimitDetailsOf(402, { error: { code: USAGE_LIMIT_REACHED, details } })).toEqual(details);
  });

  it('gives an empty object when the refusal has no details', () => {
    expect(usageLimitDetailsOf(402, { error: { code: USAGE_LIMIT_REACHED } })).toEqual({});
  });

  it('ignores every other answer', () => {
    expect(usageLimitDetailsOf(403, { error: { code: USAGE_LIMIT_REACHED, details } })).toBeUndefined();
    expect(usageLimitDetailsOf(402, { error: { code: 'PAYMENT_REQUIRED' } })).toBeUndefined();
    expect(usageLimitDetailsOf(402, { error: 'USAGE_LIMIT_REACHED' })).toBeUndefined();
    expect(usageLimitDetailsOf(402, null)).toBeUndefined();
    expect(usageLimitDetailsOf(402, 'nope')).toBeUndefined();
  });
});

describe('reportUsageLimit', () => {
  it('tells every listener, and leaves the response readable', async () => {
    const first = listen();
    const second = listen();
    const response = limitReached();
    await reportUsageLimit(response);
    expect(first).toHaveBeenCalledWith(details);
    expect(second).toHaveBeenCalledWith(details);
    expect(await response.json()).toMatchObject({ error: { code: USAGE_LIMIT_REACHED } });
  });

  it('stops telling a listener that unsubscribed', async () => {
    const listener = vi.fn();
    const unsubscribe = onUsageLimitReached(listener);
    unsubscribe();
    await reportUsageLimit(limitReached());
    expect(listener).not.toHaveBeenCalled();
  });

  it('says nothing for other answers or a body that is not JSON', async () => {
    const listener = listen();
    await reportUsageLimit(json({ error: { code: 'FORBIDDEN' } }, 403));
    await reportUsageLimit(json({ error: { code: 'PAYMENT_REQUIRED' } }, 402));
    await reportUsageLimit(new Response('not json', { status: 402 }));
    expect(listener).not.toHaveBeenCalled();
  });

  it('reads nothing while nobody listens', async () => {
    const response = limitReached();
    const clone = vi.spyOn(response, 'clone');
    await reportUsageLimit(response);
    expect(clone).not.toHaveBeenCalled();
  });
});

describe('createClientApi', () => {
  it('reports a refused metered action and still rejects with it', async () => {
    const listener = listen();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => limitReached()),
    );
    const api = createClientApi({ getToken: () => Promise.resolve('at-1'), baseUrl: 'https://api.example.test' });
    const error = await api.post('/sign/requests', {}).catch((err: unknown) => err);
    expect(listener).toHaveBeenCalledWith(details);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(402);
    expect((error as ApiError).code).toBe(USAGE_LIMIT_REACHED);
  });

  it('says nothing for other errors', async () => {
    const listener = listen();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: { code: 'FORBIDDEN', message: 'No' } }, 403)),
    );
    const api = createClientApi({ getToken: () => Promise.resolve('at-1'), baseUrl: 'https://api.example.test' });
    await expect(api.get('/sign/requests')).rejects.toBeInstanceOf(ApiError);
    expect(listener).not.toHaveBeenCalled();
  });
});

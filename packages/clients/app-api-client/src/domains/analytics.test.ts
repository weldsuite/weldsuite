import { describe, expect, it } from 'vitest';
import { createAnalyticsApi } from './analytics';
import { recordingApi } from './recording-api.test-helper';

describe('app analytics client (ADR EVT-023)', () => {
  it('asks the app route, with or without /api and trailing slashes', async () => {
    const { api, calls } = recordingApi();
    const analytics = createAnalyticsApi(api);
    for (const prefix of ['/api/crm-analytics', 'api/crm-analytics', '/crm-analytics/', 'crm-analytics///']) {
      await analytics.overview(prefix).catch(() => undefined);
    }
    expect(calls.map((call) => call.path)).toEqual([
      '/crm-analytics/overview',
      '/crm-analytics/overview',
      '/crm-analytics/overview',
      '/crm-analytics/overview',
    ]);
  });

  it('sends the range and the comparison only when given', async () => {
    const { api, calls } = recordingApi();
    const analytics = createAnalyticsApi(api);
    await analytics.overview('/api/crm-analytics', { range: 'last_7_days', compare: false }).catch(() => undefined);
    expect(calls[0]?.path).toBe('/crm-analytics/overview?range=last_7_days&compare=false');
  });

  it('sends the filters next to the range, without the ones left empty', async () => {
    const { api, calls } = recordingApi();
    const analytics = createAnalyticsApi(api);
    await analytics.overview('/api/crm-analytics', { range: 'last_7_days', filters: { ownerId: 'user_1' } }).catch(() => undefined);
    await analytics.overview('/api/crm-analytics', { range: 'last_7_days', filters: { ownerId: undefined } }).catch(() => undefined);
    expect(calls.map((call) => call.path)).toEqual([
      '/crm-analytics/overview?range=last_7_days&ownerId=user_1',
      '/crm-analytics/overview?range=last_7_days',
    ]);
  });

  it('refuses an answer that does not match the contract', async () => {
    const { api, calls } = recordingApi();
    const body = { range: 'last_30_days', compare: true, metrics: [{ id: 'crm.won_value' }] };
    await expect(createAnalyticsApi(api).metrics('/api/crm-analytics', body)).rejects.toThrow();
    expect(calls).toEqual([{ method: 'POST', path: '/crm-analytics/metrics', body }]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ externalApiUrl: undefined as string | undefined }));

vi.mock('@/lib/runtime-config', () => ({
  publicEnv: (key: string) => (key === 'VITE_EXTERNAL_API_URL' ? env.externalApiUrl : undefined),
}));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://app.example.eu' }));

import { panelApiBaseUrl } from './api-access-view';

describe('panelApiBaseUrl', () => {
  beforeEach(() => {
    env.externalApiUrl = undefined;
  });

  it('uses the public API address the deployment states', () => {
    env.externalApiUrl = 'https://api.example.eu//';
    expect(panelApiBaseUrl()).toBe('https://api.example.eu/v1/panel');
  });

  it('falls back to the API origin the app talks to, which serves /v1 beside /api', () => {
    expect(panelApiBaseUrl()).toBe('https://app.example.eu/v1/panel');
  });
});

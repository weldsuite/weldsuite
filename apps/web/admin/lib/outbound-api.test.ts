import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-start/server-only', () => ({}));

import type { AdminIdentity } from './auth';
import {
  isMailApiConfigured,
  loadOutboundInspect,
  loadPlatformStatus,
  queueOutboundReview,
  refreshOutboundLedger,
} from './outbound-api';

const identity: AdminIdentity = { userId: 'user_1', email: 'admin@example.com', name: null, role: 'admin', isSuperAdmin: false };
const fetchMock = vi.fn<typeof fetch>();

function answer(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function configure(url = 'https://server.example//', secret = ' s3cret ') {
  vi.stubEnv('MAIL_API_URL', url);
  vi.stubEnv('OUTBOUND_ADMIN_SECRET', secret);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('without MAIL_API_URL or OUTBOUND_ADMIN_SECRET', () => {
  it('is not configured and calls nothing', async () => {
    vi.stubEnv('MAIL_API_URL', 'https://server.example');
    vi.stubEnv('OUTBOUND_ADMIN_SECRET', '  ');
    expect(isMailApiConfigured()).toBe(false);
    await expect(loadPlatformStatus(identity)).resolves.toEqual({ kind: 'not_configured' });
    await expect(refreshOutboundLedger(identity, 'ws_1')).resolves.toMatchObject({ ok: false, code: 'NOT_CONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('with the server configured', () => {
  beforeEach(() => configure());

  it('reads the platform breaker with the admin secret and the signed-in admin', async () => {
    const status = { tripped: false, recipients: 12, quota: 100, reason: null };
    fetchMock.mockResolvedValue(answer(200, { data: status }));

    expect(isMailApiConfigured()).toBe(true);
    await expect(loadPlatformStatus(identity)).resolves.toEqual({ kind: 'ok', data: status });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://server.example/internal/outbound/platform');
    expect(init).toMatchObject({
      method: 'GET',
      body: undefined,
      cache: 'no-store',
      headers: { 'x-admin-secret': 's3cret', 'x-admin-email': 'admin@example.com', 'x-admin-user-id': 'user_1' },
    });
    expect(init?.headers).not.toHaveProperty('content-type');
  });

  it('puts the workspace id in the inspect query, encoded', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: {} }));
    await loadOutboundInspect(identity, 'ws 1&x');
    expect(fetchMock.mock.calls[0]![0]).toBe('https://server.example/internal/outbound/inspect?workspaceId=ws%201%26x');
  });

  it('refuses an answer this console does not understand', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: { tripped: 'no' } }));
    await expect(loadPlatformStatus(identity)).resolves.toEqual({
      kind: 'error',
      message: 'The server sent an answer this console does not understand.',
    });
  });

  it('reports an unreachable server', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    await expect(loadPlatformStatus(identity)).resolves.toEqual({ kind: 'error', message: 'connect ECONNREFUSED' });

    fetchMock.mockRejectedValueOnce('down');
    await expect(refreshOutboundLedger(identity, 'ws_1')).resolves.toEqual({
      ok: false,
      code: 'UNREACHABLE',
      error: 'The server could not be reached.',
    });
  });

  it("passes on the server's error, or its status when the body is not JSON", async () => {
    fetchMock.mockResolvedValueOnce(answer(403, { error: { code: 'FORBIDDEN', message: 'Not an admin.' } }));
    await expect(refreshOutboundLedger(identity, 'ws_1')).resolves.toEqual({
      ok: false,
      code: 'FORBIDDEN',
      error: 'Not an admin.',
    });

    fetchMock.mockResolvedValueOnce(answer(502, '<html>bad gateway</html>'));
    await expect(refreshOutboundLedger(identity, 'ws_1')).resolves.toEqual({
      ok: false,
      code: 'HTTP_502',
      error: 'The server answered 502.',
    });
  });

  it('posts the workspace as JSON to reload its ledger', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: { ok: true } }));
    await expect(refreshOutboundLedger(identity, 'ws_1')).resolves.toEqual({ ok: true, data: { ok: true } });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://server.example/internal/outbound/refresh');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ workspaceId: 'ws_1' }) });
    expect(init?.headers).toHaveProperty('content-type', 'application/json');
  });

  it('queues a review, treating anything but true as nothing queued', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { data: { queued: true } }));
    await expect(queueOutboundReview(identity, 'ws_1')).resolves.toEqual({ ok: true, data: { queued: true } });

    fetchMock.mockResolvedValueOnce(answer(200, { data: { queued: 'yes' } }));
    await expect(queueOutboundReview(identity, 'ws_1')).resolves.toEqual({ ok: true, data: { queued: false } });

    fetchMock.mockResolvedValueOnce(answer(500, { error: { code: 'INTERNAL', message: 'Boom.' } }));
    await expect(queueOutboundReview(identity, 'ws_1')).resolves.toEqual({ ok: false, code: 'INTERNAL', error: 'Boom.' });
    expect(fetchMock.mock.calls[2]![0]).toBe('https://server.example/internal/outbound/review');
  });
});

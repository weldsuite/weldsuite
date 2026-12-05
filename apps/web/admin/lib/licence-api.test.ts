import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-start/server-only', () => ({}));

import type { AdminIdentity } from './auth';
import { applyLicenceToken, loadLicenceStatus } from './licence-api';

const identity: AdminIdentity = { userId: 'user_1', email: 'admin@example.com', name: null, role: 'admin', isSuperAdmin: false };
const fetchMock = vi.fn<typeof fetch>();

const status = {
  state: 'valid',
  source: 'database',
  licence: {
    id: 'lic_1',
    keyId: 'k1',
    customer: 'Acme BV',
    edition: 'enterprise',
    seats: null,
    modules: '*',
    support: 'premium',
    lts: false,
    issuedAt: '2026-12-05T00:00:00Z',
    notBefore: '2026-12-05T00:00:00Z',
    expiresAt: '2027-12-05T00:00:00Z',
    readOnlyAt: '2028-01-04T00:00:00Z',
  },
  daysLeft: 365,
  seatsUsed: 4,
  updatedAt: '2026-12-05T10:00:00Z',
  updatedBy: 'admin@example.com',
};

function answer(statusCode: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: statusCode,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('MAIL_API_URL', 'https://server.example/');
  vi.stubEnv('OUTBOUND_ADMIN_SECRET', ' s3cret ');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('loadLicenceStatus', () => {
  it('reads the licence with the admin secret and the signed-in admin', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: status }));
    await expect(loadLicenceStatus(identity)).resolves.toEqual({ kind: 'ok', data: status });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://server.example/internal/licence');
    expect(init).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      headers: { 'x-admin-secret': 's3cret', 'x-admin-email': 'admin@example.com', 'x-admin-user-id': 'user_1' },
    });
  });

  it('is not configured without the server URL or secret, and calls nothing', async () => {
    vi.stubEnv('OUTBOUND_ADMIN_SECRET', '');
    await expect(loadLicenceStatus(identity)).resolves.toEqual({ kind: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns an unreachable server into a message instead of throwing', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(loadLicenceStatus(identity)).resolves.toEqual({ kind: 'error', message: 'connect ECONNREFUSED' });
  });

  it('passes on the server error, or its status when the body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(answer(403, { error: { code: 'FORBIDDEN', message: 'Not active staff.' } }));
    await expect(loadLicenceStatus(identity)).resolves.toEqual({ kind: 'error', message: 'Not active staff.' });

    fetchMock.mockResolvedValueOnce(answer(502, '<html>bad gateway</html>'));
    await expect(loadLicenceStatus(identity)).resolves.toEqual({ kind: 'error', message: 'The server answered 502.' });
  });

  it('refuses an answer that is not a licence status', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: { state: 'valid' } }));
    await expect(loadLicenceStatus(identity)).resolves.toEqual({
      kind: 'error',
      message: 'The server sent an answer this console does not understand.',
    });
  });
});

describe('applyLicenceToken', () => {
  it('posts the token and reason as JSON and returns the stored status', async () => {
    fetchMock.mockResolvedValue(answer(200, { data: status }));
    await expect(applyLicenceToken(identity, { token: 'wsl1.abc', reason: 'renewal' })).resolves.toEqual({ ok: true, data: status });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://server.example/internal/licence');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ token: 'wsl1.abc', reason: 'renewal' }) });
    expect(init?.headers).toHaveProperty('content-type', 'application/json');
  });

  it.each([
    [422, 'LICENCE_INVALID', 'The signature does not match.'],
    [409, 'LICENCE_FROM_ENVIRONMENT', 'The licence is set by WELDSUITE_LICENCE.'],
    [403, 'FORBIDDEN', 'Viewers cannot change the licence.'],
    [400, 'VALIDATION_ERROR', 'reason is too short'],
    [503, 'NOT_CONFIGURED', 'Not configured.'],
  ])("passes on the server's %i %s with its own message", async (statusCode, code, message) => {
    fetchMock.mockResolvedValue(answer(statusCode, { error: { code, message } }));
    await expect(applyLicenceToken(identity, { token: 'wsl1.abc', reason: 'renewal' })).resolves.toEqual({
      ok: false,
      code,
      error: message,
    });
  });

  it('reports an unreachable server and an answer it cannot read', async () => {
    fetchMock.mockRejectedValueOnce('down');
    await expect(applyLicenceToken(identity, { token: 'wsl1.abc', reason: 'renewal' })).resolves.toEqual({
      ok: false,
      code: 'UNREACHABLE',
      error: 'The server could not be reached.',
    });

    fetchMock.mockResolvedValueOnce(answer(200, { data: { state: 'valid' } }));
    await expect(applyLicenceToken(identity, { token: 'wsl1.abc', reason: 'renewal' })).resolves.toMatchObject({
      ok: false,
      code: 'NOT_UNDERSTOOD',
    });
  });
});

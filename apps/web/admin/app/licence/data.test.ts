import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireAdmin = vi.fn();
const loadLicenceStatus = vi.fn();

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireAdmin: () => requireAdmin() }));
vi.mock('@/lib/licence-api', () => ({ loadLicenceStatus: (identity: unknown) => loadLicenceStatus(identity) }));
// createServerFn(...).handler(fn) returns a function that runs fn, as on the server.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: (fn: () => unknown) => () => fn() }),
}));

const { loadLicencePage } = await import('./data');
const { getLicencePage } = await import('./fn');

describe('loadLicencePage', () => {
  beforeEach(() => {
    requireAdmin.mockReset();
    loadLicenceStatus.mockReset();
    loadLicenceStatus.mockResolvedValue({ kind: 'not_configured' });
  });

  it('loads the licence as the signed-in admin, who may write', async () => {
    const identity = { email: 'ops@example.com', role: 'admin' };
    requireAdmin.mockResolvedValue(identity);
    await expect(loadLicencePage()).resolves.toEqual({ canWrite: true, licence: { kind: 'not_configured' } });
    expect(loadLicenceStatus).toHaveBeenCalledWith(identity);
  });

  it('gives a viewer the page without the form', async () => {
    requireAdmin.mockResolvedValue({ email: 'view@example.com', role: 'viewer' });
    await expect(loadLicencePage()).resolves.toMatchObject({ canWrite: false });
  });

  it('is what the route loads, through the server function', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'support' });
    await expect(getLicencePage()).resolves.toMatchObject({ canWrite: true });
  });
});

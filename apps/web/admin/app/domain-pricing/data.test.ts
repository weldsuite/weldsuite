import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireAdmin = vi.fn();
const listDomainPricing = vi.fn();

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireAdmin: () => requireAdmin() }));
vi.mock('@/lib/domain-pricing-data', () => ({ listDomainPricing: () => listDomainPricing() }));
// createServerFn(...).handler(fn) returns a function that runs fn, as on the server.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: (fn: () => unknown) => () => fn() }),
}));

const { loadDomainPricingPage } = await import('./data');
const { getDomainPricingPage } = await import('./fn');

const row = (tld: string, isActive: boolean, isPopular: boolean) => ({ id: `dp_${tld}`, tld, isActive, isPopular });

describe('loadDomainPricingPage', () => {
  beforeEach(() => {
    requireAdmin.mockReset();
    listDomainPricing.mockReset();
    listDomainPricing.mockResolvedValue([row('com', true, true), row('nl', true, false), row('xyz', false, false)]);
  });

  it('loads the catalogue with its counts, for an admin who may change it', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'admin' });
    const page = await loadDomainPricingPage();
    expect(page.rows).toHaveLength(3);
    expect(page.stats).toEqual({ total: 3, active: 2, popular: 1 });
    expect(page.canWrite).toBe(true);
  });

  it('gives a viewer the catalogue without the buttons', async () => {
    requireAdmin.mockResolvedValue({ email: 'view@example.com', role: 'viewer' });
    await expect(loadDomainPricingPage()).resolves.toMatchObject({ canWrite: false });
  });

  it('reads nothing for someone who is not signed in', async () => {
    requireAdmin.mockRejectedValue(new Error('redirect'));
    await expect(loadDomainPricingPage()).rejects.toThrow('redirect');
    expect(listDomainPricing).not.toHaveBeenCalled();
  });

  it('is what the route loads, through the server function', async () => {
    requireAdmin.mockResolvedValue({ email: 'ops@example.com', role: 'support' });
    await expect(getDomainPricingPage()).resolves.toMatchObject({ canWrite: true, stats: { total: 3 } });
  });
});

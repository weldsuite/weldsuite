import { describe, expect, it, vi } from 'vitest';

const onServer = {
  importDomainPricing: vi.fn(),
  updateDomainPricingMarkup: vi.fn(),
  applyDomainPricingMarkup: vi.fn(),
  updateDomainPricingRenewal: vi.fn(),
  createDomainPricing: vi.fn(),
};

vi.mock('./domain-pricing.server', () => ({
  importDomainPricing: (...args: unknown[]) => onServer.importDomainPricing(...args),
  updateDomainPricingMarkup: (...args: unknown[]) => onServer.updateDomainPricingMarkup(...args),
  applyDomainPricingMarkup: (...args: unknown[]) => onServer.applyDomainPricingMarkup(...args),
  updateDomainPricingRenewal: (...args: unknown[]) => onServer.updateDomainPricingRenewal(...args),
  createDomainPricing: (...args: unknown[]) => onServer.createDomainPricing(...args),
}));
// createServerFn(...) runs the validator then the handler with `{ data }`, as
// on the server; without a validator the handler runs on its own.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    handler:
      (handle: (ctx: { data?: unknown }) => unknown) =>
      (ctx?: { data?: unknown }) =>
        handle(ctx ?? {}),
    validator: (validate: (input: unknown) => unknown) => ({
      handler:
        (handle: (ctx: { data: unknown }) => unknown) =>
        ({ data }: { data: unknown }) =>
          handle({ data: validate(data) }),
    }),
  }),
}));

const actions = await import('./domain-pricing');

describe('domain pricing server functions', () => {
  it('runs the import on the server and hands its answer back', async () => {
    const answer = { ok: true, data: { fetched: 3, inserted: 1, updated: 1, unchanged: 1, ote: true } };
    onServer.importDomainPricing.mockResolvedValue(answer);
    await expect(actions.importDomainPricing()).resolves.toEqual(answer);
    expect(onServer.importDomainPricing).toHaveBeenCalledWith();
  });

  it('passes each change its arguments as the server function takes them', async () => {
    for (const fn of Object.values(onServer)) fn.mockResolvedValue({ ok: false, error: 'Read-only' });

    await expect(actions.updateDomainPricingMarkup('dp_1', { kind: 'percent', value: '20' })).resolves.toEqual({
      ok: false,
      error: 'Read-only',
    });
    expect(onServer.updateDomainPricingMarkup).toHaveBeenCalledWith('dp_1', { kind: 'percent', value: '20' });

    await actions.applyDomainPricingMarkup({ kind: 'amount', value: '2', onlyEmpty: true });
    expect(onServer.applyDomainPricingMarkup).toHaveBeenCalledWith({ kind: 'amount', value: '2', onlyEmpty: true });

    await actions.updateDomainPricingRenewal('dp_1', { renewalPrice: '12.00' });
    expect(onServer.updateDomainPricingRenewal).toHaveBeenCalledWith('dp_1', { renewalPrice: '12.00' });

    const tld = { tld: 'shop', registrationPrice: '20', renewalPrice: '25', transferPrice: '20' };
    await actions.createDomainPricing(tld);
    expect(onServer.createDomainPricing).toHaveBeenCalledWith(tld);
  });
});

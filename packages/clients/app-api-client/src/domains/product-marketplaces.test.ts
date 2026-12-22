import { describe, expect, it, vi } from 'vitest';
import type { ClientApi } from '../types';
import { bolConnectionSettingsSchema, publishToMarketplaceSchema } from '../schemas/product-marketplaces';
import { createProductMarketplacesApi } from './product-marketplaces';

describe('product marketplaces client', () => {
  it('addresses the product and the connected account', async () => {
    const api = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
    const marketplaces = createProductMarketplacesApi(api as unknown as ClientApi);
    await marketplaces.list('prod_1');
    await marketplaces.status('prod_1', 'conn_1');
    await marketplaces.publish('prod_1', 'conn_1', { price: '9.99' });
    await marketplaces.remove('prod_1', 'conn_1');
    expect(api.get.mock.calls).toEqual([
      ['/products/prod_1/marketplaces'],
      ['/products/prod_1/marketplaces/conn_1/status'],
    ]);
    expect(api.put).toHaveBeenCalledWith('/products/prod_1/marketplaces/conn_1', { price: '9.99' });
    expect(api.delete).toHaveBeenCalledWith('/products/prod_1/marketplaces/conn_1');
  });
});

describe('marketplace input', () => {
  it.each([
    ['1', true],
    ['9999.00', true],
    ['0.99', false],
    ['9999.01', false],
    ['12.345', false],
    ['12,50', false],
  ])('a price of %s is accepted: %s', (price, accepted) => {
    expect(publishToMarketplaceSchema.safeParse({ price }).success).toBe(accepted);
  });

  it('takes the delivery times and order hours bol knows', () => {
    expect(bolConnectionSettingsSchema.safeParse({ delivery: '0-1', cutoff: '18:00' }).success).toBe(true);
    expect(bolConnectionSettingsSchema.safeParse({ delivery: '2-3' }).success).toBe(true);
    expect(bolConnectionSettingsSchema.safeParse({ delivery: '0-1', cutoff: '18:30' }).success).toBe(false);
  });
});

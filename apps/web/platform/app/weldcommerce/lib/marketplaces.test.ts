import { describe, expect, it } from 'vitest';
import { isConnectorChannel, toChannelInput, type ChannelFormValues } from './channels';
import { buildMarketplacePriceSchema, prefillPrice } from './marketplaces';

describe('marketplace price', () => {
  const schema = buildMarketplacePriceSchema();

  it.each([
    ['1', '1.00'],
    ['12,5', '12.50'],
    ['9999.00', '9999.00'],
  ])('takes %s as %s', (input, price) => {
    expect(schema.parse({ price: input })).toEqual({ price });
  });

  it.each(['', '0.99', '9999.01', '12.345', 'abc'])('refuses %j', (price) => {
    expect(schema.safeParse({ price }).success).toBe(false);
  });

  it('prefills a euro price only', () => {
    expect(prefillPrice('10', 'EUR')).toBe('10.00');
    expect(prefillPrice(10, null)).toBe('10.00');
    expect(prefillPrice('10', 'USD')).toBe('');
    expect(prefillPrice(null, 'EUR')).toBe('');
  });
});

describe('a bol channel', () => {
  it('behaves like the other connector channels', () => {
    expect(isConnectorChannel('bol')).toBe(true);
    expect(toChannelInput({ name: ' bol ', type: 'bol', status: 'active' } as ChannelFormValues, 'edit')).toEqual({
      name: 'bol',
      status: 'active',
    });
  });
});

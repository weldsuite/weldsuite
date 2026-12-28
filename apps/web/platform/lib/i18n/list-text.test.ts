import { afterEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('@weldsuite/i18n', async (original) => ({ ...(await original<object>()), getLocale: () => env.locale }));

import { listText } from './list-text';

describe('listText', () => {
  afterEach(() => {
    env.locale = 'en';
  });

  it('joins the last name with the word of the language', () => {
    expect(listText(['IBAN'])).toBe('IBAN');
    expect(listText(['KvK number', 'IBAN'])).toBe('KvK number and IBAN');
    env.locale = 'nl';
    expect(listText(['KvK-nummer', 'IBAN'])).toBe('KvK-nummer en IBAN');
  });
});

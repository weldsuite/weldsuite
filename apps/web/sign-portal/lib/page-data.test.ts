import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_DISCLOSURE_VERSION } from '@weldsuite/app-api-client/schemas/weldsign';
import * as i18n from '@/lib/i18n';
import de from '@/lib/locales/de.json';

// The handler itself: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: <T,>(handler: T) => handler }),
}));

let acceptLanguage: string | undefined;
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => acceptLanguage }));

const { getPageData } = await import('./page-data');
// The mock above returns the handler itself, which the declared type does not know.
const pageData = getPageData as unknown as () => ReturnType<typeof getPageData>;

afterEach(() => vi.restoreAllMocks());

describe('getPageData', () => {
  it("renders the page in the browser's language, with its text", async () => {
    acceptLanguage = 'de-DE,en;q=0.5';
    expect(await pageData()).toEqual({ locale: 'de', t: de, disclosureVersion: SIGN_DISCLOSURE_VERSION });
  });

  it('falls back to English when the text cannot be loaded', async () => {
    acceptLanguage = 'pl';
    vi.spyOn(i18n, 'loadDictionary').mockRejectedValueOnce(new Error('broken build'));
    expect(await pageData()).toEqual({ locale: 'en', t: i18n.english, disclosureVersion: SIGN_DISCLOSURE_VERSION });
  });
});

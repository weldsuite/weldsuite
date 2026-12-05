import { describe, expect, it } from 'vitest';
import { PORTAL_LOCALES, requestPortalCodeSchema } from './project-portal';

const request = { workspace: 'acme', email: 'client@example.com' };

describe('requestPortalCodeSchema', () => {
  it('sends the sign-in email in English, Dutch, Spanish or French', () => {
    expect(PORTAL_LOCALES).toEqual(['en', 'nl', 'es', 'fr']);
    for (const locale of PORTAL_LOCALES) {
      expect(requestPortalCodeSchema.parse({ ...request, locale }).locale).toBe(locale);
    }
  });

  it('leaves the language out for English and refuses one the email has no text for', () => {
    expect(requestPortalCodeSchema.parse(request).locale).toBeUndefined();
    expect(requestPortalCodeSchema.safeParse({ ...request, locale: 'de' }).success).toBe(false);
  });
});

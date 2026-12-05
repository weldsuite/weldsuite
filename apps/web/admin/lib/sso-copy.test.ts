import { describe, expect, it } from 'vitest';
import { en as enLocale } from '@weldsuite/i18n/locales/en';
import { nl as nlLocale } from '@weldsuite/i18n/locales/nl';

const ssoCopyByLocale = { en: { activity: enLocale.admin.ssoActivity }, nl: { activity: nlLocale.admin.ssoActivity } };

function flatten(value: unknown, prefix = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k));
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('SSO audit action labels', () => {
  const en = flatten(ssoCopyByLocale.en);
  const nl = new Map(flatten(ssoCopyByLocale.nl));

  it('has a Dutch string for every English one, with the same placeholders', () => {
    for (const [key, text] of en) {
      const dutch = nl.get(key);
      expect(dutch, key).toBeTruthy();
      expect(placeholders(dutch as string), key).toEqual(placeholders(text));
    }
    expect(nl.size).toBe(en.length);
  });

  it('has no empty strings', () => {
    for (const [key, text] of en) expect(text.trim(), key).not.toBe('');
  });

  it('labels every SSO audit action the billing worker recorded', () => {
    for (const action of ['sso.grant', 'sso.revoke', 'sso.connection.disable']) {
      expect(ssoCopyByLocale.en.activity[action as keyof typeof ssoCopyByLocale.en.activity], action).toBeTruthy();
    }
  });
});

import { describe, expect, it } from 'vitest';
import { baseLanguage, interfacePickerLanguages, languages, loadLocale, pickerLanguages, resolveLanguage } from './locales';

describe('Belgian Dutch', () => {
  it('has its own words over the Dutch ones', async () => {
    const [be, nl] = await Promise.all([loadLocale('nl-BE'), loadLocale('nl')]);
    expect(be.accounting.bills.title).toBe('Aankoopfacturen');
    expect(nl.accounting.bills.title).toBe('Inkoopfacturen');
    expect(be.common.actions).toEqual(nl.common.actions);
  });

  it('is offered by the apps and is Dutch to everything else', () => {
    expect(interfacePickerLanguages).toContain('nl-BE');
    expect(pickerLanguages).not.toContain('nl-BE');
    expect(languages).not.toContain('nl-BE');
    expect(baseLanguage('nl-BE')).toBe('nl');
    expect(baseLanguage('fr')).toBe('fr');
  });

  it('is found in a browser set to it, by an app that asks for variants', () => {
    expect(resolveLanguage('nl-BE', { stableOnly: true, regional: true })).toBe('nl-BE');
    expect(resolveLanguage('nl_be', { regional: true })).toBe('nl-BE');
    expect(resolveLanguage('nl-NL', { regional: true })).toBe('nl');
    expect(resolveLanguage('nl-BE')).toBe('nl');
  });
});

import { describe, expect, it } from 'vitest';
import { nl } from '@weldsuite/i18n/locales/nl';
import { appDescription } from './app-description';

const { descriptions } = nl.navigation.appstore;

describe('appDescription', () => {
  it('uses the language of the user', () => {
    expect(appDescription({ code: 'weldcrm', description: 'English' }, descriptions)).toBe(descriptions.weldcrm);
  });

  it("falls back to the catalog's text, then to nothing", () => {
    expect(appDescription({ code: 'custom-app', description: 'Made here' }, descriptions)).toBe('Made here');
    expect(appDescription({ code: 'custom-app', description: null }, descriptions)).toBe('');
  });
});

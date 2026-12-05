import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { es } from '@weldsuite/i18n/locales/es';
import { fr } from '@weldsuite/i18n/locales/fr';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { FormLanguage } from '@weldsuite/forms-engine';
import { getRendererLabels } from './renderer-labels';

describe('getRendererLabels', () => {
  it("speaks the form's language", () => {
    expect(getRendererLabels('en')).toBe(en.weldforms.renderer);
    expect(getRendererLabels('nl')).toBe(nl.weldforms.renderer);
    expect(getRendererLabels('es')).toBe(es.weldforms.renderer);
    expect(getRendererLabels('fr')).toBe(fr.weldforms.renderer);
  });

  it('falls back to English for a language forms do not have', () => {
    expect(getRendererLabels('de' as FormLanguage)).toBe(en.weldforms.renderer);
  });
});

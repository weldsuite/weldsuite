/**
 * The renderer's own texts in the language of the form (not of the member who
 * builds it): `definition.presentation.language`. Also used by the
 * members-only fill page.
 */

import { en } from '@weldsuite/i18n/locales/en';
import { es } from '@weldsuite/i18n/locales/es';
import { fr } from '@weldsuite/i18n/locales/fr';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { FormRendererLabels } from '@weldsuite/forms-renderer';
import type { FormLanguage } from '@weldsuite/forms-engine';

const LABELS: Record<FormLanguage, FormRendererLabels> = {
  en: en.weldforms.renderer,
  nl: nl.weldforms.renderer,
  es: es.weldforms.renderer,
  fr: fr.weldforms.renderer,
};

export function getRendererLabels(language: FormLanguage): FormRendererLabels {
  return LABELS[language] ?? LABELS.en;
}

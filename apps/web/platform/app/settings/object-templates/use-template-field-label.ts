import { useCallback } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { TemplateFieldSpec } from './types';

/** A built-in field's label in the user's language (`labelKey`), else its English `label`. */
export function useTemplateFieldLabel(): (spec: Pick<TemplateFieldSpec, 'label' | 'labelKey'>) => string {
  const translate = useTranslations();
  return useCallback((spec) => (spec.labelKey ? translate(spec.labelKey) : spec.label), [translate]);
}

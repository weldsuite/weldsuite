import type { TranslationNamespaces } from '@/lib/i18n';

type Descriptions = TranslationNamespaces['navigation']['appstore']['descriptions'];

/** An app's one-line description in the user's language; the catalog's English for an app without a translation. */
export function appDescription(
  app: Readonly<{ code: string; description?: string | null }>,
  descriptions: Descriptions,
): string {
  return (descriptions as Record<string, string>)[app.code] ?? app.description ?? '';
}

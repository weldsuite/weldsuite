/**
 * The built-in templates (slides-engine) as new decks: their names and
 * starter texts come from the `weldslides` translations, their colours from
 * the workspace's brand kit when it has one.
 */

import { TEMPLATES, isTemplateId, templatePresentation, type BrandKitLike, type PresentationSnapshot, type TemplateInfo } from '@weldsuite/slides-engine';
import type { BrandKit } from '@weldsuite/app-api-client/schemas/presentations';
import type { useI18n } from '@/lib/i18n/provider';

type Strings = ReturnType<typeof useI18n>['t']['weldslides'];

/** What a template's name and starter texts are called in the translations. */
type TemplateStrings = Record<string, Record<string, string>>;

export { TEMPLATES, isTemplateId };
export type { TemplateInfo };

export function templateName(strings: Strings, info: TemplateInfo): string {
  return (strings.templates as TemplateStrings)[info.id]?.name ?? info.id;
}

export function templateCategoryLabel(strings: Strings, category: string): string {
  return (strings.templateCategories as Record<string, string>)[category] ?? category;
}

/** The brand kit as the engine's `BrandKitLike` (the slots a deck uses). */
export function brandKitLike(kit: BrandKit | null | undefined): BrandKitLike | null {
  if (!kit) return null;
  return { colors: kit.colors, fonts: { heading: kit.fonts.heading, body: kit.fonts.body } };
}

/** A new deck's content from a template, in the current language and the workspace's brand and slide size. */
export function templateSnapshot(
  strings: Strings,
  info: TemplateInfo,
  options: { brandKit?: BrandKit | null; width?: number; height?: number } = {},
): PresentationSnapshot {
  const own = (strings.templates as TemplateStrings)[info.id] ?? {};
  const texts: Record<string, string> = {};
  for (const key of info.textKeys) texts[key] = own[key] ?? '';
  return templatePresentation(info.id, {
    texts,
    name: templateName(strings, info),
    ...(options.width ? { width: options.width } : {}),
    ...(options.height ? { height: options.height } : {}),
    brandKit: brandKitLike(options.brandKit),
  }).toSnapshot();
}

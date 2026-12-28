import { slugifyCustomFieldName } from '@weldsuite/app-api-client/schemas/custom-fields';

/** Max slug length of an object: mirrors CUSTOM_OBJECT_SLUG_MAX_LENGTH on the server. */
export const OBJECT_SLUG_MAX_LENGTH = 24;
const LINK_SLUG_MAX_LENGTH = 50;

/** A slug of whole words: a name longer than the limit loses its last words, not half of one. */
function slugOfWords(name: string, maxLength: number): string {
  const slug = slugifyCustomFieldName(name, Number.MAX_SAFE_INTEGER);
  if (slug.length <= maxLength) return slug;
  const words = slug.slice(0, maxLength + 1).split('_').slice(0, -1);
  // A single letter left at the end ("d" of "d'occasion") says nothing.
  while (words.length > 1 && words.at(-1)?.length === 1) words.pop();
  return words.join('_') || slug.slice(0, maxLength);
}

/** The API slug of a custom object, from its plural name: accents become plain letters, and it never starts with a digit. */
export function objectSlug(name: string): string {
  const slug = slugOfWords(name, OBJECT_SLUG_MAX_LENGTH);
  return /^\d/.test(slug) ? `o${slug}`.slice(0, OBJECT_SLUG_MAX_LENGTH) : slug;
}

/** The slug of a relationship, from the name of its panel. */
export function linkSlug(name: string): string {
  return slugOfWords(name, LINK_SLUG_MAX_LENGTH);
}

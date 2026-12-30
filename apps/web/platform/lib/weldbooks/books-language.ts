/** The languages a country's books can be kept in, where WeldBooks has more than one. */
export type BooksLanguage = 'nl' | 'fr';

const LOCALES: Record<string, Record<BooksLanguage, string>> = {
  BE: { nl: 'nl-BE', fr: 'fr-BE' },
};

export function booksLanguages(jurisdictionCode: string): BooksLanguage[] {
  return Object.keys(LOCALES[jurisdictionCode] ?? {}) as BooksLanguage[];
}

/** The entity's locale for a chosen language, undefined for a country with one. */
export function booksLocale(jurisdictionCode: string, language: BooksLanguage): string | undefined {
  return LOCALES[jurisdictionCode]?.[language];
}

/** The language to start with: French for a member who uses WeldSuite in French. */
export function defaultBooksLanguage(appLanguage: string | undefined): BooksLanguage {
  return appLanguage?.startsWith('fr') ? 'fr' : 'nl';
}

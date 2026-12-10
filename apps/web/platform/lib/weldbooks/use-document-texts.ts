import { getLoadedTranslations } from '@weldsuite/i18n/locales';
import { useI18n } from '@/lib/i18n/provider';

/** The texts of sales tax on documents (`weldbooksUs.salesTax.documents`). */
export type DocumentTexts = ReturnType<typeof getLoadedTranslations>['weldbooksUs']['salesTax']['documents'];

/**
 * The sales tax on documents texts in the user's language. Every language has
 * them today (the hand-kept ones by hand, the others from their translation
 * memory), but the invoice, bill and journal screens must not fail on a bundle
 * that lacks them: that falls back to English.
 */
export function useDocumentTexts(): DocumentTexts {
  const { t } = useI18n();
  // A partial bundle may lack `weldbooksUs` although the type says it is there.
  const own = (t as { weldbooksUs?: { salesTax?: { documents?: DocumentTexts } } }).weldbooksUs?.salesTax?.documents;
  return own ?? getLoadedTranslations('en').weldbooksUs.salesTax.documents;
}

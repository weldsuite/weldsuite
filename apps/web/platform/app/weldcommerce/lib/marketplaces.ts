/** The price form of a marketplace offer (bol): validation and the prefilled price. */

import { z } from 'zod';
import { BOL_PRICE_MAX, BOL_PRICE_MIN } from '@weldsuite/app-api-client/schemas/product-marketplaces';
import { getTranslations } from '@/lib/i18n';
import { parsePriceInput } from './variants';

/** A price typed with a comma or a point, within what bol accepts. Parses to two decimals. */
export function buildMarketplacePriceSchema() {
  const message = getTranslations('commerce').marketplaces.priceInvalid;
  return z.object({
    price: z.string().transform((input, ctx) => {
      const parsed = parsePriceInput(input);
      const amount = Number(parsed);
      if (!parsed || amount < BOL_PRICE_MIN || amount > BOL_PRICE_MAX) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return amount.toFixed(2);
    }),
  });
}

/**
 * The product's price as a starting point for the offer. bol sells in euros,
 * so a price in another currency is not taken over.
 */
export function prefillPrice(price: string | number | null | undefined, currency: string | null | undefined): string {
  if (price == null || price === '' || (currency && currency.toUpperCase() !== 'EUR')) return '';
  const amount = Number(price);
  return Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : '';
}

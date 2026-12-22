/**
 * Selling a product on a marketplace (bol): `/api/products/:id/marketplaces`
 * and the delivery settings of a bol connection (`settings.bol` on
 * `PATCH /api/connectors/connections/:id`). Money is a decimal string with two
 * decimals, including VAT.
 */

import { z } from 'zod';

/** The delivery times bol accepts, in working days. `0-1` is next-day delivery. */
export const BOL_DELIVERY_CODES = ['0-1', '1-2', '2-3', '3-5', '4-8', '1-8'] as const;
/** The hours an order can be placed by for next-day delivery. */
export const BOL_CUTOFF_HOURS = [
  '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00',
] as const;

export const BOL_PRICE_MIN = 1;
export const BOL_PRICE_MAX = 9999;

export const bolConnectionSettingsSchema = z.object({
  delivery: z.enum(BOL_DELIVERY_CODES),
  /** Only used with `0-1`. */
  cutoff: z.enum(BOL_CUTOFF_HOURS).optional(),
});

export const marketplaceBlockerSchema = z.enum(['NO_EAN', 'INVALID_EAN', 'HAS_VARIANTS']);

export const marketplaceListingSchema = z.object({
  id: z.string(),
  externalId: z.string(),
  price: z.string().nullable(),
  stock: z.number().nullable(),
  lastSyncedAt: z.string().nullable(),
});

export const productMarketplaceSchema = z.object({
  connectionId: z.string(),
  provider: z.literal('bol'),
  accountName: z.string(),
  connectionStatus: z.string(),
  listing: marketplaceListingSchema.nullable(),
});

export const productMarketplacesSchema = z.object({
  ean: z.string().nullable(),
  blocker: marketplaceBlockerSchema.nullable(),
  marketplaces: z.array(productMarketplaceSchema),
});

/** Body of `PUT /api/products/:id/marketplaces/:connectionId`. */
export const publishToMarketplaceSchema = z.object({
  price: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .refine((value) => Number(value) >= BOL_PRICE_MIN && Number(value) <= BOL_PRICE_MAX),
});

export const marketplaceStatusReasonSchema = z.object({
  category: z.string(),
  code: z.string(),
  description: z.string(),
});

export const marketplaceCountryStatusSchema = z.object({
  countryCode: z.enum(['NL', 'BE']),
  forSale: z.boolean(),
  reasons: z.array(marketplaceStatusReasonSchema),
});

export const marketplaceStatusSchema = z.object({
  countries: z.array(marketplaceCountryStatusSchema),
});

export type BolDeliveryCode = (typeof BOL_DELIVERY_CODES)[number];
export type BolCutoffHour = (typeof BOL_CUTOFF_HOURS)[number];
export type BolConnectionSettings = z.infer<typeof bolConnectionSettingsSchema>;
export type MarketplaceBlocker = z.infer<typeof marketplaceBlockerSchema>;
export type MarketplaceListing = z.infer<typeof marketplaceListingSchema>;
export type ProductMarketplace = z.infer<typeof productMarketplaceSchema>;
export type ProductMarketplaces = z.infer<typeof productMarketplacesSchema>;
export type PublishToMarketplaceInput = z.infer<typeof publishToMarketplaceSchema>;
export type MarketplaceCountryStatus = z.infer<typeof marketplaceCountryStatusSchema>;
export type MarketplaceStatus = z.infer<typeof marketplaceStatusSchema>;

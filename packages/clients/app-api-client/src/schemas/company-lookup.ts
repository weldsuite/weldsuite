/**
 * Company lookup: what the "new company" form reads from the public
 * registers (`/api/companies/lookup/*`, `rust/modules/crm/src/company_lookup.rs`).
 *
 * - KvK (the Netherlands): searching is free; the details of the company the
 *   user picks are a paid call, capped per workspace per day.
 * - VIES (the EU): a VAT number's validity, and the name and address where the
 *   member state discloses them.
 */
import { z } from 'zod';

export const companyLookupAddressSchema = z.object({
  line1: z.string().nullish(),
  line2: z.string().nullish(),
  street: z.string().nullish(),
  houseNumber: z.string().nullish(),
  postalCode: z.string().nullish(),
  city: z.string().nullish(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().nullish(),
});
export type CompanyLookupAddress = z.infer<typeof companyLookupAddressSchema>;

export const kvkMatchSchema = z.object({
  kvkNumber: z.string(),
  branchNumber: z.string().nullish(),
  name: z.string(),
  /** `hoofdvestiging`, `nevenvestiging` or `rechtspersoon`. */
  kind: z.string(),
  street: z.string().nullish(),
  city: z.string().nullish(),
});
export type KvkMatch = z.infer<typeof kvkMatchSchema>;

export const kvkSearchSchema = z.object({
  /** `false` when the install has no KvK key: the form leaves KvK out. */
  available: z.boolean(),
  results: z.array(kvkMatchSchema),
});
export type KvkSearch = z.infer<typeof kvkSearchSchema>;

export const sbiActivitySchema = z.object({
  code: z.string(),
  description: z.string(),
  main: z.boolean(),
});

export const companyRegisterDetailsSchema = z.object({
  source: z.string(),
  name: z.string(),
  tradingName: z.string().nullish(),
  registrationNumber: z.string().nullish(),
  branchNumber: z.string().nullish(),
  vatNumber: z.string().nullish(),
  legalForm: z.string().nullish(),
  industry: z.string().nullish(),
  sbiActivities: z.array(sbiActivitySchema),
  website: z.string().nullish(),
  employeeCount: z.string().nullish(),
  /** `YYYY-MM-DD`. */
  foundationDate: z.string().nullish(),
  address: companyLookupAddressSchema.nullish(),
});
export type CompanyRegisterDetails = z.infer<typeof companyRegisterDetailsSchema>;

export const vatCheckSchema = z.object({
  /** Whether VIES could be consulted; when not, `valid` means nothing. */
  available: z.boolean(),
  valid: z.boolean(),
  vatNumber: z.string(),
  countryCode: z.string(),
  name: z.string().nullish(),
  address: companyLookupAddressSchema.nullish(),
  rawAddress: z.string().nullish(),
});
export type VatCheck = z.infer<typeof vatCheckSchema>;

/**
 * Whether `raw` reads as an EU VAT number: a country prefix and at least two
 * more characters, with a digit among them (`NL123456789B01`, `be 0123.456.789`).
 */
export function looksLikeVatNumber(raw: string): boolean {
  const compact = raw.replace(/[\s.-]/g, '').toUpperCase();
  return /^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(compact) && /\d/.test(compact.slice(2));
}

/**
 * Company lookup: what the "new company" form reads from the public
 * registers (`/api/companies/lookup/*`, `rust/modules/crm/src/company_lookup.rs`).
 *
 * - KvK (the Netherlands): searching is free; the details of the company the
 *   user picks are a paid call, off unless the install allows them.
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
  /** `NL` for an address in the Netherlands. */
  country: z.string().nullish(),
});
export type KvkMatch = z.infer<typeof kvkMatchSchema>;

export const kvkSearchSchema = z.object({
  /** `false` when the install has no KvK key: the form leaves KvK out. */
  available: z.boolean(),
  /** `false` when the paid details are off: a pick is filled in from its hit. */
  details: z.boolean().default(false),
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

/** The country prefixes VIES knows: the EU member states (Greece is `EL`) and Northern Ireland. */
const VIES_PREFIXES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'XI',
]);

/**
 * Whether `raw` reads as an EU VAT number: a VIES country prefix, then mostly
 * digits (at least seven, and at most three letters, as in `NL123456789B01`,
 * `ATU12345678` or `IE1234567WA`). A company name with a number in it
 * (`Studio 54`) is not one, so it goes to the KvK search.
 */
export function looksLikeVatNumber(raw: string): boolean {
  const compact = raw.replace(/[\s.-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(compact)) return false;
  if (!VIES_PREFIXES.has(compact.slice(0, 2))) return false;
  const rest = compact.slice(2);
  const digits = rest.replace(/\D/g, '').length;
  const letters = rest.replace(/[^A-Z]/g, '').length;
  return digits >= 7 && letters <= 3;
}

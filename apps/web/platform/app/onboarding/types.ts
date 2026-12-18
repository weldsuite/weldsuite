// New onboarding types - single-page form

import { COUNTRIES } from '@/lib/constants/countries';

export interface OnboardingFormData {
  // Profile section
  firstName: string;
  lastName: string;
  productUpdates: boolean;

  // Organization section
  organizationName: string;
  organizationType: string;
  country: string;
  organizationSize: string;
  referralSource: string;
  region: string;

  // Role section
  role: string;

  // Apps section (optional, as string array for serialization)
  selectedApps?: string[];
}

/** Database regions. Display names come from `onboarding.regions` in the locale files. */
export const NEON_REGIONS = [
  { id: 'aws-eu-central-1', flag: '🇪🇺' },
  { id: 'aws-eu-west-2', flag: '🇬🇧' },
  { id: 'aws-us-east-1', flag: '🇺🇸' },
  { id: 'aws-us-west-2', flag: '🇺🇸' },
  { id: 'aws-ap-southeast-1', flag: '🇸🇬' },
  { id: 'aws-ap-southeast-2', flag: '🇦🇺' },
] as const;

/** Team sizes the setup asks for. Names come from `onboarding.sizes` in the locale files. */
export const ORGANIZATION_SIZES = ['just-me', '2-10', '11-50', '51-200', '201-500', '500+'] as const;

/** Kinds of work the setup asks about. Names come from `onboarding.roles` in the locale files. */
export const ROLES = [
  'sales',
  'marketing',
  'engineering',
  'product',
  'design',
  'customer-success',
  'operations',
  'finance',
  'hr',
  'executive',
  'other',
] as const;

const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IS', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT',
  'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'UA', 'BY', 'MD', 'BA', 'RS', 'ME',
  'MK', 'AL', 'AD', 'MC', 'SM', 'VA',
]);

const UK_IE_COUNTRIES = new Set(['GB', 'IE']);

const US_CA_COUNTRIES = new Set(['US', 'CA', 'MX']);

const APAC_SOUTHEAST_COUNTRIES = new Set([
  'SG', 'MY', 'TH', 'VN', 'PH', 'ID', 'MM', 'KH', 'LA', 'BN', 'TL',
  'IN', 'BD', 'LK', 'PK', 'NP', 'BT', 'CN', 'JP', 'KR', 'TW', 'HK', 'MO',
]);

const APAC_OCEANIA_COUNTRIES = new Set(['AU', 'NZ', 'FJ', 'PG', 'WS', 'TO', 'VU', 'SB', 'KI', 'NR', 'TV', 'MH', 'PW', 'FM']);

const COUNTRY_CODES = new Set<string>(COUNTRIES.map((c) => c.code));

/**
 * The country to start the setup's picker on: the one the server found for
 * the connection (`GET /onboarding/country`) when it is one the picker lists,
 * else `fallback`, the browser's guess.
 */
export function startingCountry(requestCountry: string | null | undefined, fallback: string): string {
  return requestCountry && COUNTRY_CODES.has(requestCountry) ? requestCountry : fallback;
}

/**
 * Best-effort, client-side guess at the user's country from their browser
 * locale, for when the server can't tell from the connection: the region
 * subtag of the user's configured languages (e.g. "nl-NL" -> "NL"), falling
 * back to inferring a region from the primary locale, and finally to
 * `fallback`. An "en-US" browser says little about where someone is.
 */
export function detectUserCountry(fallback = 'NL'): string {
  if (typeof navigator === 'undefined') return fallback;

  const candidates = [
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    navigator.language,
  ].filter((l): l is string => Boolean(l));

  // Prefer an explicit region subtag (most reliable signal). The first subtag
  // is the language, which can look like a country ("nl-BE" is Belgium).
  for (const lang of candidates) {
    const region = lang
      .split('-')
      .slice(1)
      .map((part) => part.toUpperCase())
      .find((part) => /^[A-Z]{2}$/.test(part) && COUNTRY_CODES.has(part));
    if (region) return region;
  }

  // Otherwise, let Intl infer the most likely region for the primary locale.
  for (const lang of candidates) {
    try {
      const locale = new Intl.Locale(lang);
      const maximized =
        typeof locale.maximize === 'function' ? locale.maximize() : locale;
      const region = maximized.region?.toUpperCase();
      if (region && COUNTRY_CODES.has(region)) return region;
    } catch {
      // Malformed language tag — skip.
    }
  }

  return fallback;
}

export function getDefaultRegionForCountry(countryCode: string): string {
  if (UK_IE_COUNTRIES.has(countryCode)) return 'aws-eu-west-2';
  if (EU_COUNTRIES.has(countryCode)) return 'aws-eu-central-1';
  if (US_CA_COUNTRIES.has(countryCode)) return 'aws-us-east-1';
  if (APAC_OCEANIA_COUNTRIES.has(countryCode)) return 'aws-ap-southeast-2';
  if (APAC_SOUTHEAST_COUNTRIES.has(countryCode)) return 'aws-ap-southeast-1';
  // Default to EU for Africa, Middle East, South America, and unknown
  return 'aws-eu-central-1';
}

export const DEFAULT_ONBOARDING_DATA: OnboardingFormData = {
  firstName: '',
  lastName: '',
  productUpdates: true,
  organizationName: '',
  organizationType: '',
  country: '',
  organizationSize: '',
  referralSource: '',
  region: 'aws-eu-central-1',
  role: '',
};

export interface OnboardingStatus {
  completed: boolean;
  hasOrganization: boolean;
}

export interface DatabaseStatus {
  provisioned: boolean;
  migrated: boolean;
}

export interface UserAndOrgInfo {
  user: {
    firstName: string;
    lastName: string;
    email: string;
    imageUrl?: string;
  };
  organization: {
    id: string;
    name: string;
  } | null;
}

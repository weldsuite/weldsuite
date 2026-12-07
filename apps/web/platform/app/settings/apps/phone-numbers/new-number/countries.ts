import { getLocale } from '@/lib/i18n';

/** The countries numbers can be bought in. */
const COUNTRY_DATA = [
  { code: 'US', englishName: 'United States', prefix: '+1' },
  { code: 'CA', englishName: 'Canada', prefix: '+1' },
  { code: 'GB', englishName: 'United Kingdom', prefix: '+44' },
  { code: 'NL', englishName: 'Netherlands', prefix: '+31' },
  { code: 'DE', englishName: 'Germany', prefix: '+49' },
  { code: 'FR', englishName: 'France', prefix: '+33' },
  { code: 'BE', englishName: 'Belgium', prefix: '+32' },
  { code: 'AT', englishName: 'Austria', prefix: '+43' },
  { code: 'CH', englishName: 'Switzerland', prefix: '+41' },
  { code: 'AU', englishName: 'Australia', prefix: '+61' },
  { code: 'ES', englishName: 'Spain', prefix: '+34' },
  { code: 'IT', englishName: 'Italy', prefix: '+39' },
  { code: 'SE', englishName: 'Sweden', prefix: '+46' },
  { code: 'NO', englishName: 'Norway', prefix: '+47' },
  { code: 'DK', englishName: 'Denmark', prefix: '+45' },
  { code: 'PL', englishName: 'Poland', prefix: '+48' },
];

/** Country name in the active locale; falls back to the English name when Intl has no data. */
export function localizedCountryName(code: string, fallback?: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'region' }).of(code) ?? fallback ?? code;
  } catch {
    return fallback ?? code;
  }
}

export const COUNTRIES = COUNTRY_DATA.map((c) => ({
  ...c,
  get name(): string {
    return localizedCountryName(c.code, c.englishName);
  },
}));

const FALLBACK_COUNTRY = 'US';

/** The workspace's country (Settings > General) when numbers can be bought there. */
export function defaultSearchCountry(workspaceCountry: string | null | undefined): string {
  const code = workspaceCountry?.trim().toUpperCase();
  return COUNTRIES.some((c) => c.code === code) ? code! : FALLBACK_COUNTRY;
}

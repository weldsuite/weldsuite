import {
  AL, BA, BE, BG, BR, BY, CH, CZ, DE, DK, EE, ES, ES_CT, FI, FR, GB, GR, HR, HU, IE, IS, IT, LT, LU, LV, ME, MK,
  MT, NL, NO, PL, RO, RS, RU, SE, SI, SK, TR, UA, VA,
} from 'country-flag-icons/react/3x2';
import type { FlagIcon } from '@weldsuite/ui/components/flag';
import type { Language } from './locales';

/**
 * The flag a language picker shows next to each language. A language is not a
 * country: one spoken in several takes the flag most people expect (English
 * the United Kingdom, Portuguese Brazil, as its name says), and one without a
 * state of its own the flag of its home (Catalan Catalonia, Latin the Vatican,
 * Northern Sámi Norway). Only these flags end up in the bundle.
 */
export const languageFlags: Record<Language, FlagIcon> = {
  en: GB, sq: AL, be: BY, bs: BA, bg: BG, ca: ES_CT, hr: HR, cs: CZ, da: DK, nl: NL, 'nl-BE': BE,
  et: EE, fi: FI, fr: FR, de: DE, el: GR, hu: HU, is: IS, ga: IE, it: IT, la: VA,
  lv: LV, lt: LT, lb: LU, mk: MK, mt: MT, cnr: ME, no: NO, pl: PL, pt: BR, ro: RO,
  rm: CH, ru: RU, se: NO, sr: RS, sk: SK, sl: SI, es: ES, sv: SE, tr: TR, uk: UA,
};

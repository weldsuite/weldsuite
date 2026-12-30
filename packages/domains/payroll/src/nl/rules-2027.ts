/**
 * Dutch payroll rules for tax year 2027 (final).
 *
 * Sources (all fetched and checked on 30 December 2026):
 * - [RV27] Rekenvoorschriften LH 2027, Tweede Kamerversie 16 november 2026
 *   (`1_rekenvoorschriften LH 2027_tweedekamerversie_16nov2026.xlsx`, sheet
 *   "Symbolen en waarden"; the version that applies from 1 January, "Leesmij 4.0"),
 *   and [BB27] the special-reward tables of `lht_OSWO_uitgave januari 2027.zip`,
 *   both in the ODB release Loonheffingen Aangifte 2027v1.9:
 *   https://odb.belastingdienst.nl/wp-content/uploads/2026/12/LH2027v1.9.zip
 * - [Annex27] Tarieven, bedragen en percentages loonheffingen vanaf 1 januari 2027,
 *   bijlage bij de Nieuwsbrief Loonheffingen 2027, uitgave 1 (10 December 2026):
 *   https://download.belastingdienst.nl/belastingdienst/docs/bijlage-nieuwsbrief-loonheffingen-2027-lh2091b71fd.pdf
 *   It says some figures are only formally set at the end of 2026 and that a new
 *   edition follows if one changes: compare with the current edition in January.
 * - [NB27] Nieuwsbrief Loonheffingen 2027, uitgave 3 (24 December 2026), topic 13
 *   (expat ruling 27%, and who keeps 30% and the lower salary norm):
 *   https://download.belastingdienst.nl/belastingdienst/docs/nieuwsbrief-loonheffingen-2027-lh2091t73fd.pdf
 * - [HB] Handboek Loonheffingen 2026 §18.21 (AOW age 67 up to and including 2027).
 * - [WML27] Bedragen minimumloon 2027, rijksoverheid.nl:
 *   https://www.rijksoverheid.nl/onderwerpen/minimumloon/bedragen-minimumloon/bedragen-minimumloon-2027
 */

import type { NlRuleSet } from './rules';

/** [Annex27] table 10: sector → [WGA, ZW]; the small-employer rate is their sum. */
const WHK_SECTORS_2027: Record<number, [number, number]> = {
  1: [0.88, 0.39], 2: [1.09, 0.61], 3: [0.94, 0.39], 4: [1.38, 0.3], 5: [1.17, 0.56], 6: [0.72, 0.42],
  7: [1.11, 0.56], 8: [0.87, 0.45], 9: [1.3, 0.62], 10: [1.17, 0.45], 11: [0.82, 0.26],
  12: [1.05, 0.47], 13: [1.44, 0.76], 14: [1.7, 0.68], 15: [1.56, 0.76], 16: [1.98, 0.67],
  17: [1.33, 0.79], 18: [3.1, 1.33], 19: [1.33, 0.58], 20: [0.92, 0.68], 21: [2.59, 0.71],
  22: [0.87, 0.56], 23: [1.4, 0.21], 24: [0.67, 0.3], 25: [1.09, 0.61], 26: [1.09, 0.61],
  27: [2.06, 1.49], 28: [2.97, 1.96], 29: [1.17, 0.47], 30: [1.5, 0.72], 31: [0.69, 0.64],
  32: [1.07, 0.81], 33: [1, 0.9], 34: [2.14, 1.6], 35: [1.31, 0.78], 38: [1.07, 0.41],
  39: [0.59, 0.18], 40: [1.08, 0.52], 41: [0.85, 0.49], 42: [0.99, 0.56], 43: [0.92, 0.37],
  44: [0.55, 0.46], 45: [0.83, 0.56], 46: [1.55, 0.66], 47: [1.28, 0.53], 48: [1.85, 0.64],
  49: [1.55, 0.66], 50: [1.33, 0.73], 51: [1.41, 0.63], 52: [3.31, 3.41], 53: [1.69, 1.37],
  54: [0.99, 0.65], 55: [1.28, 0.73], 56: [1.45, 0.48], 57: [1.46, 0.46], 58: [1.68, 0.72],
  59: [1.34, 0.99], 60: [1.46, 0.46], 61: [1.28, 0.23], 62: [1.26, 0.1], 63: [1.09, 0.61],
  64: [1.22, 0.3], 65: [1.09, 0.61], 66: [1.18, 0.21], 67: [3.73, 1.09], 68: [1.52, 0.61],
  69: [0.95, 0.6],
};

function sectorTotals(pairs: Record<number, [number, number]>): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [code, [wga, zw]] of Object.entries(pairs)) {
    out[Number(code)] = (Math.round(wga * 100) + Math.round(zw * 100)) / 100;
  }
  return out;
}

export const NL_RULES_2027: NlRuleSet = {
  year: 2027,
  id: 'nl-2027.1',
  provisional: false,
  unverified: [],

  // HB §18.21: 67 years for 2024 up to and including 2027.
  aowAge: { years: 67, months: 0 },

  wageTax: {
    // RV27 symbols Lv, Lmax.
    lv: 54,
    lmax: 136_890,
    // RV27 symbols a2.x, a3.x, b1.x–b3.x, c2.x, c3.x (rates also Annex27 table 1).
    belowAow: { a2: 39_337, a3: 80_819, b1: 35.84, b2: 38.02, b3: 49.5, c2: 14_098, c3: 29_869 },
    aow1945: { a2: 41_763, a3: 80_819, b1: 17.94, b2: 38.02, b3: 49.5, c2: 7_492, c3: 22_341 },
    aow1946: { a2: 39_337, a3: 80_819, b1: 17.94, b2: 38.02, b3: 49.5, c2: 7_057, c3: 22_828 },
    // RV27 ahkm1.1/.2, ahkg1, ahkg2, ahka1.1/.2.
    ahk: { g1: 30_910, g2: 80_819, belowAow: { m1: 3_164, a1: 0.0634 }, aow: { m1: 1_585, a1: 0.03174 } },
    // RV27 oukm1.2, oukg1.2, oukg2.2, ouka1.2.
    ouk: { m1: 2_100, g1: 46_718, g2: 60_718, a1: 0.15 },
    // RV27 arko*, arka1, arkg*, arkm*.
    ark: {
      g1: 12_438,
      g2: 26_865,
      g3: 47_784,
      g4: 136_740,
      belowAow: { o1: 0.08273, o2: 0.30297, o3: 0.01869, a1: 0.0651, m1: 1_029, m2: 5_400, m3: 5_791 },
      aow: { o1: 0.04142, o2: 0.15165, o3: 0.00935, a1: 0.03259, m1: 516, m2: 2_705, m3: 2_900 },
    },
    // Annex27 table 12: "Anoniementarief 52,00%".
    anonymousRatePercent: 52,
  },

  // BB27 `wit_bb_nl_std_20270101.csv`, every row; AOW columns "excl. alleenstaande-ouderenkorting".
  specialRewardTable: [
    { from: 0, belowAow: { without: 35.84, standard: 0, offset: 0 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 11_478, belowAow: { without: 35.84, standard: 35.84, offset: -8.27 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 13_434, belowAow: { without: 35.84, standard: 35.84, offset: -30.3 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 24_876, belowAow: { without: 35.84, standard: 35.84, offset: -1.87 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 30_911, belowAow: { without: 35.84, standard: 35.84, offset: 4.47 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 35_284, belowAow: { without: 35.84, standard: 35.84, offset: 4.47 }, aow1945: { without: 17.94, standard: 17.94, offset: 2.24 }, aow1946: { without: 17.94, standard: 17.94, offset: 2.24 } },
    { from: 38_005, belowAow: { without: 35.84, standard: 35.84, offset: 4.47 }, aow1945: { without: 17.94, standard: 17.94, offset: 2.24 }, aow1946: { without: 17.94, standard: 17.94, offset: 2.24 } },
    { from: 39_338, belowAow: { without: 38.02, standard: 38.02, offset: 4.47 }, aow1945: { without: 17.94, standard: 17.94, offset: 2.24 }, aow1946: { without: 38.02, standard: 38.02, offset: 2.24 } },
    { from: 41_764, belowAow: { without: 38.02, standard: 38.02, offset: 4.47 }, aow1945: { without: 38.02, standard: 38.02, offset: 2.24 }, aow1946: { without: 38.02, standard: 38.02, offset: 2.24 } },
    { from: 46_719, belowAow: { without: 38.02, standard: 38.02, offset: 4.47 }, aow1945: { without: 38.02, standard: 38.02, offset: 17.24 }, aow1946: { without: 38.02, standard: 38.02, offset: 17.24 } },
    { from: 47_785, belowAow: { without: 38.02, standard: 38.02, offset: 12.85 }, aow1945: { without: 38.02, standard: 38.02, offset: 21.43 }, aow1946: { without: 38.02, standard: 38.02, offset: 21.43 } },
    { from: 60_719, belowAow: { without: 38.02, standard: 38.02, offset: 12.85 }, aow1945: { without: 38.02, standard: 38.02, offset: 6.43 }, aow1946: { without: 38.02, standard: 38.02, offset: 6.43 } },
    { from: 80_820, belowAow: { without: 49.5, standard: 49.5, offset: 6.51 }, aow1945: { without: 49.5, standard: 49.5, offset: 3.26 }, aow1946: { without: 49.5, standard: 49.5, offset: 3.26 } },
    { from: 147_680, belowAow: { without: 49.5, standard: 49.5, offset: 0 }, aow1945: { without: 49.5, standard: 49.5, offset: 0 }, aow1946: { without: 49.5, standard: 49.5, offset: 0 } },
  ],

  // BB27 `groen_bb_nl_std_20270101.csv`, every row; AOW columns excl. alleenstaande-ouderenkorting.
  specialRewardTableGreen: [
    { from: 0, belowAow: { without: 35.84, standard: 0, offset: 0 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 8_829, belowAow: { without: 35.84, standard: 35.84, offset: 0 }, aow1945: { without: 17.94, standard: 0, offset: 0 }, aow1946: { without: 17.94, standard: 0, offset: 0 } },
    { from: 20_541, belowAow: { without: 35.84, standard: 35.84, offset: 0 }, aow1945: { without: 17.94, standard: 17.94, offset: 0 }, aow1946: { without: 17.94, standard: 17.94, offset: 0 } },
    { from: 23_601, belowAow: { without: 35.84, standard: 35.84, offset: 0 }, aow1945: { without: 17.94, standard: 17.94, offset: 0 }, aow1946: { without: 17.94, standard: 17.94, offset: 0 } },
    { from: 30_911, belowAow: { without: 35.84, standard: 35.84, offset: 6.34 }, aow1945: { without: 17.94, standard: 17.94, offset: 3.17 }, aow1946: { without: 17.94, standard: 17.94, offset: 3.17 } },
    { from: 39_338, belowAow: { without: 38.02, standard: 38.02, offset: 6.34 }, aow1945: { without: 17.94, standard: 17.94, offset: 3.17 }, aow1946: { without: 38.02, standard: 38.02, offset: 3.17 } },
    { from: 41_764, belowAow: { without: 38.02, standard: 38.02, offset: 6.34 }, aow1945: { without: 38.02, standard: 38.02, offset: 3.17 }, aow1946: { without: 38.02, standard: 38.02, offset: 3.17 } },
    { from: 46_719, belowAow: { without: 38.02, standard: 38.02, offset: 6.34 }, aow1945: { without: 38.02, standard: 38.02, offset: 18.17 }, aow1946: { without: 38.02, standard: 38.02, offset: 18.17 } },
    { from: 60_719, belowAow: { without: 38.02, standard: 38.02, offset: 6.34 }, aow1945: { without: 38.02, standard: 38.02, offset: 3.17 }, aow1946: { without: 38.02, standard: 38.02, offset: 3.17 } },
    { from: 80_820, belowAow: { without: 49.5, standard: 49.5, offset: 0 }, aow1945: { without: 49.5, standard: 49.5, offset: 0 }, aow1946: { without: 49.5, standard: 49.5, offset: 0 } },
  ],

  premiums: {
    // Annex27 table 9.
    awfLowPercent: 2.74,
    awfHighPercent: 7.74,
    aofLowPercent: 6.67,
    aofHighPercent: 8.03,
    wkoPercent: 0.5,
    whkSectorPercent: sectorTotals(WHK_SECTORS_2027),
    // Annex27 table 11: dag 317,47 / maand 6.878,58 / jaar 82.543,00.
    maxPremieloon: { year: 8_254_300, month: 687_858, day: 31_747 },
    // Annex27 table 12.
    zvwEmployerLevyPercent: 6.27,
    zvwWithheldPercent: 5.02,
  },

  // WML27 (gross minimum wage per hour; the youth percentages rose on 1 January 2027).
  minimumWage: [{ from: '2027-01-01', perHour: { 15: 459, 16: 612, 17: 765, 18: 956, 19: 1147, 20: 1338, 21: 1529 } }],

  // Annex27 table 13: € 0,25 per km, € 2,50 per home-working day.
  wkr: { perKmCents: 25, homeWorkingPerDayCents: 250 },

  expat: {
    // NB27 topic 13 and Annex27 table 13: 27%, or 30% under the transition rules.
    maxPercent: 27,
    // Annex27 table 12: 53.887, transition 49.262, WNT norm 273.000.
    salaryNormCents: 5_388_700,
    transitionSalaryNormCents: 4_926_200,
    wntCapCents: 27_300_000,
  },

  // Annex27 table 12: "Minimumbedrag gebruikelijk loon … 60.000,00".
  dgaUsualSalaryCents: 6_000_000,
};

/**
 * The year-to-date totals the payslip sheet shows, in the order shown. The
 * server already leaves the engines' bookkeeping counters out of a payslip's
 * year to date (`is_shown_ytd_key` in `rust/crates/payroll-domain`); this
 * list orders the rest, and a key it doesn't know is not shown, so no raw key
 * ever reaches the sheet. Labels: `weldhr.payroll.payslip.ytdLabels.<key>`.
 */

export const NL_YTD_KEYS = [
  'nl.gross',
  'nl.loon_lb',
  'nl.loon_bb',
  'nl.loon_sv',
  'nl.loon_zvw',
  'nl.in_kind_wage',
  'nl.overtime_wage',
  'nl.special_rewards',
  'nl.wage_tax',
  'nl.labour_credit',
  'nl.zvw_withheld',
  'nl.pension_employee',
  'nl.company_car_value',
  'nl.company_car_contribution',
  'nl.tax_free_allowances',
  'nl.expat_allowance',
  'nl.travel_allowance_tax_free',
  'nl.transition_payment',
  'nl.holiday_allowance_opening',
  'nl.holiday_allowance_accrued',
  'nl.holiday_allowance_paid',
  'nl.net',
  'nl.zvw_employer_levy',
  'nl.awf_premium',
  'nl.aof_premium',
  'nl.wko_premium',
  'nl.whk_premium',
  'nl.pension_employer',
  'nl.employer_cost',
] as const;

/** Federal totals; the state ones (`us.state.<ST>.wages`, `.tax`) follow the employee's federal taxes. */
export const US_YTD_KEYS = [
  'us.gross',
  'us.fit_wages',
  'us.fit',
  'us.ss_wages',
  'us.ss_tips',
  'us.ss_employee',
  'us.medicare_wages',
  'us.medicare_employee',
  'us.addl_medicare',
  'us.401k',
  'us.roth_401k',
  'us.section125',
  'us.hsa',
  'us.dependent_care',
  'us.tips',
  'us.qualified_overtime',
  'us.net',
  'us.ss_employer',
  'us.medicare_employer',
  'us.futa_wages',
  'us.futa',
  'us.employer_401k',
  'us.employer_health',
] as const;

const US_STATE_KEY = /^us\.state\.([A-Z]{2})\.(wages|tax)$/;

/** After this federal key come the state totals. */
const US_STATES_AFTER = 'us.addl_medicare';

export interface YtdRow {
  key: string;
  cents: number;
  /** For a state total: the state code and which total. */
  state?: { code: string; name: 'wages' | 'tax' };
}

/** The non-zero year-to-date totals of a payslip to show, in order. */
export function payslipYtdRows(ytd: Record<string, number>): YtdRow[] {
  const shown = (key: string) => {
    const cents = ytd[key];
    return typeof cents === 'number' && Number.isFinite(cents) && cents !== 0;
  };
  const states: YtdRow[] = Object.keys(ytd)
    .filter(shown)
    .flatMap((key) => {
      const match = US_STATE_KEY.exec(key);
      return match ? [{ key, cents: ytd[key], state: { code: match[1], name: match[2] as 'wages' | 'tax' } }] : [];
    })
    .sort((a, b) => a.key.localeCompare(b.key));
  const rows: YtdRow[] = [];
  for (const key of [...NL_YTD_KEYS, ...US_YTD_KEYS]) {
    if (shown(key)) rows.push({ key, cents: ytd[key] });
    if (key === US_STATES_AFTER) rows.push(...states);
  }
  return rows;
}

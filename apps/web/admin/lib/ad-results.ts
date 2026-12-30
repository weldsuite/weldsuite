// Client-safe: what each ad brought, from the trials that kept the ad they
// came from (`adSource` in a trial charge's metadata, written by
// rust/modules/core-billing/src/trial.rs). lib/ad-results-data.ts reads it.

export type AdSource = Partial<Record<'source' | 'medium' | 'campaign' | 'content' | 'term', string>>;

/** One workspace that chose a trial. */
export interface AdWorkspace {
  workspaceId: string;
  /** `null` when it didn't come from an ad with campaign parameters. */
  adSource: AdSource | null;
  trialStarted: boolean;
  /** What it paid WeldSuite, in cents, without VAT and less refunds. */
  paidCents: number;
}

/** What the results are counted per: the campaign, the ad (`utm_content`) or the keyword (`utm_term`). */
export type AdGrouping = 'campaign' | 'content' | 'term';

export interface AdResult {
  /** Identifies the row; not shown. */
  key: string;
  fromAd: boolean;
  source: string | null;
  campaign: string | null;
  /** The ad or the keyword, when that is what is counted per. */
  detail: string | null;
  checkouts: number;
  trials: number;
  customers: number;
  paidCents: number;
}

/** The results per `grouping`: most revenue first, then most trials; workspaces without an ad last. */
export function groupAdResults(workspaces: readonly AdWorkspace[], grouping: AdGrouping): AdResult[] {
  const rows = new Map<string, AdResult>();
  for (const { adSource, trialStarted, paidCents } of workspaces) {
    const source = adSource?.source ?? null;
    const campaign = adSource?.campaign ?? null;
    const detail = grouping === 'campaign' ? null : (adSource?.[grouping] ?? null);
    const key = JSON.stringify([adSource !== null, source, campaign, detail]);
    let row = rows.get(key);
    if (!row) {
      row = { key, fromAd: adSource !== null, source, campaign, detail, checkouts: 0, trials: 0, customers: 0, paidCents: 0 };
      rows.set(key, row);
    }
    row.checkouts += 1;
    if (trialStarted) row.trials += 1;
    if (paidCents > 0) row.customers += 1;
    row.paidCents += paidCents;
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(b.fromAd) - Number(a.fromAd) ||
      b.paidCents - a.paidCents ||
      b.trials - a.trials ||
      b.checkouts - a.checkouts ||
      a.key.localeCompare(b.key),
  );
}

/** Everything the ads brought together. */
export function totalAdResults(rows: readonly AdResult[]): Pick<AdResult, 'checkouts' | 'trials' | 'customers' | 'paidCents'> {
  const total = { checkouts: 0, trials: 0, customers: 0, paidCents: 0 };
  for (const row of rows) {
    if (!row.fromAd) continue;
    total.checkouts += row.checkouts;
    total.trials += row.trials;
    total.customers += row.customers;
    total.paidCents += row.paidCents;
  }
  return total;
}

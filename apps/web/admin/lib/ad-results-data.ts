import '@tanstack/react-start/server-only';

import { sql } from 'drizzle-orm';
import type { AdSource, AdWorkspace } from './ad-results';
import { getMasterDb, masterSchema } from './db';

const { billingPayments } = masterSchema;

interface Row extends Record<string, unknown> {
  workspace_id: string;
  ad_source: AdSource | null;
  trial_started: boolean;
  paid_cents: string | number | null;
}

/**
 * Every workspace that chose a trial, with the ad it came from and what it
 * has paid since. A second try at the trial's checkout doesn't lose the ad:
 * the first charge that has one counts. What a payment was without VAT is in
 * its charge (`metadata.charge.net`), and a refund takes off its share.
 */
export async function listAdWorkspaces(): Promise<AdWorkspace[]> {
  const result = await getMasterDb().execute<Row>(sql`
    with trials as (
      select workspace_id,
             (array_agg(metadata -> 'adSource' order by created_at)
                filter (where metadata -> 'adSource' is not null))[1] as ad_source,
             bool_or(coalesce((metadata ->> 'applied')::boolean, false)) as trial_started
      from ${billingPayments}
      where provider = 'mollie' and kind = 'trial'
      group by workspace_id
    ),
    paid as (
      select workspace_id,
             round(sum((metadata -> 'charge' ->> 'net')::numeric
               * (amount - refunded_amount) / nullif(amount, 0))) as cents
      from ${billingPayments}
      where provider = 'mollie' and status = 'succeeded' and amount > 0
        and kind not in ('trial', 'mandate', 'storefront_fees')
      group by workspace_id
    )
    select trials.workspace_id, trials.ad_source, trials.trial_started, paid.cents as paid_cents
    from trials left join paid using (workspace_id)
  `);
  return (result as unknown as Row[]).map((row) => ({
    workspaceId: row.workspace_id,
    adSource: row.ad_source,
    trialStarted: row.trial_started,
    paidCents: Number(row.paid_cents ?? 0),
  }));
}

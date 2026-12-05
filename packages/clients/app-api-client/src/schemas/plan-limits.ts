/**
 * The plan catalogue (ADR BILL-017): what a plan includes and allows, as the
 * `limits` object inside `plans.features` on the master database, and the
 * allowances `GET /api/billing/limits` answers for a workspace.
 *
 * This file is the one list of meter, count and mode keys. `pnpm rust:catalogs`
 * exports it to `rust/catalogs/plan-limits.json`, which the Rust reader
 * (`rust/crates/core-domain/src/plan_catalogue.rs`) is built against; a key a
 * plan row names that isn't listed here is ignored there.
 *
 * Plan rows are written by the SQL scripts in `scripts/pricing/`. In a limit,
 * `null` is unlimited and `0` is "not on this plan". A limit a row leaves out
 * is unlimited on a paid plan and takes the Free row's value on an unpaid one.
 */

import { z } from 'zod';

/**
 * Monthly allowances, counted per workspace and UTC calendar month by the
 * meter engine (plan phases 3, 6, 7 and 8). Past an allowance a paid plan
 * prepays the next block in tokens; Free stops.
 */
export const PLAN_METERS = [
  'workflow_runs',
  'sequence_runs',
  'sign_requests',
  'emails',
  'campaign_emails',
  'form_responses',
  'transcription_minutes',
  'recording_minutes',
  'meeting_bot_minutes',
  'call_minutes',
  'agent_browser_minutes',
  'analytics_events',
  'session_recordings',
  'hosted_app_requests',
  'webhook_deliveries',
  'secret_reads',
] as const;
export type PlanMeter = (typeof PLAN_METERS)[number];

/** Count limits, checked when something is created (plan phase 5). */
export const PLAN_COUNTS = [
  'custom_email_domains',
  'shared_mailboxes',
  'mail_accounts',
  'dns_zones',
  'active_workflows',
  'help_centers',
  'social_profiles',
  'ad_accounts',
  'warehouses',
  'online_stores',
  'books_companies',
  'bank_feeds',
] as const;
export type PlanCount = (typeof PLAN_COUNTS)[number];

/**
 * What happens past an allowance: `spend` prepays the next block from the
 * wallet (paid plans), `stop` refuses until the next month (Free).
 */
export const PAST_ALLOWANCE_MODES = ['spend', 'stop'] as const;
export type PastAllowanceMode = (typeof PAST_ALLOWANCE_MODES)[number];

/** A limit: a whole number from 0 up, or `null` for unlimited. */
const limit = z.number().int().min(0).nullable();

/**
 * One meter on a plan row: an allowance per seat (pooled across the
 * workspace) or per workspace, and the block that is charged past it.
 */
export const planMeterLimitSchema = z
  .object({
    perSeat: z.number().int().min(0).optional(),
    perWorkspace: z.number().int().min(0).optional(),
    block: z.number().int().min(1),
    tokensPerBlock: z.number().int().min(0),
  })
  .refine((meter) => (meter.perSeat === undefined) !== (meter.perWorkspace === undefined), {
    message: 'Give exactly one of perSeat and perWorkspace',
  });
export type PlanMeterLimit = z.infer<typeof planMeterLimitSchema>;

/** `plans.features.limits`: what one plan row states. */
export const planLimitsSchema = z.object({
  /** Tokens granted per billed seat each period. */
  includedTokensPerSeat: z.number().int().min(0).optional(),
  pastAllowance: z.enum(PAST_ALLOWANCE_MODES).optional(),
  /** `null` for a meter is unlimited. */
  meters: z.partialRecord(z.enum(PLAN_METERS), planMeterLimitSchema.nullable()).optional(),
  counts: z.partialRecord(z.enum(PLAN_COUNTS), limit).optional(),
  /** Requests a minute on the public API and MCP together (ADR API-019). */
  apiRequestsPerMinute: limit.optional(),
  /** The storefront transaction fee in hundredths of a percent (ADR COM-015). */
  storefrontFeeBasisPoints: z.number().int().min(0).max(10_000).optional(),
  fileStorageGbPerSeat: limit.optional(),
});
export type PlanLimits = z.infer<typeof planLimitsSchema>;

/** One limited meter as it applies to a workspace; one of `perSeat` and `perWorkspace` is set. */
export const planMeterAllowanceSchema = z.object({
  meter: z.enum(PLAN_METERS),
  perSeat: z.number().int().nullable(),
  perWorkspace: z.number().int().nullable(),
  /** The pooled allowance this month: `perSeat × seats`, or `perWorkspace`. */
  allowance: z.number().int(),
  block: z.number().int(),
  tokensPerBlock: z.number().int(),
});
export type PlanMeterAllowance = z.infer<typeof planMeterAllowanceSchema>;

/** `allowances` in `GET /api/billing/limits`: the plan's catalogue, resolved for the workspace. */
export const planAllowancesSchema = z.object({
  /** The seats per-seat values are pooled over. */
  seats: z.number().int(),
  includedTokensPerSeat: z.number().int(),
  includedTokens: z.number().int(),
  pastAllowance: z.enum(PAST_ALLOWANCE_MODES),
  apiRequestsPerMinute: z.number().int().nullable(),
  storefrontFeeBasisPoints: z.number().int(),
  fileStorageGbPerSeat: z.number().int().nullable(),
  fileStorageGb: z.number().int().nullable(),
  /** Every meter the plan limits; a meter not listed is unlimited. */
  meters: z.array(planMeterAllowanceSchema),
  /** Every count the plan limits; a count not listed is unlimited. */
  counts: z.array(z.object({ count: z.enum(PLAN_COUNTS), limit: z.number().int() })),
});
export type PlanAllowances = z.infer<typeof planAllowancesSchema>;

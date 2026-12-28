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

/**
 * Meters whose use has its own price per minute, paid from the wallet as it
 * is made (a call at the destination's rate). The allowance comes first; a
 * block price for them in a plan isn't used.
 */
export const PRICED_METERS: ReadonlySet<string> = new Set<PlanMeter>(['transcription_minutes', 'call_minutes']);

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
 * Histories a plan may show only the last days of. Lists and searches leave
 * out what is older; nothing is deleted, so a larger plan brings it back.
 */
export const PLAN_HISTORIES = ['audit_log', 'workflow_runs', 'chat', 'versions'] as const;
export type PlanHistory = (typeof PLAN_HISTORIES)[number];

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

/**
 * `limits.analytics`: what a plan allows of app analytics (ADR EVT-023). The
 * apps' overviews are on every plan; history beyond `historyMonths` (counted
 * back from today, `null` for all of it) and the three features are not. A
 * paid row that leaves a key out has it; an unpaid one takes Free's value,
 * else 12 months and none of the features.
 */
export const planAnalyticsLimitsSchema = z.object({
  historyMonths: limit.optional(),
  /** Saved reports and custom dashboards. */
  reportBuilder: z.boolean().optional(),
  scheduledReports: z.boolean().optional(),
  /** CSV and PDF exports of reports. */
  exports: z.boolean().optional(),
});
export type PlanAnalyticsLimits = z.infer<typeof planAnalyticsLimitsSchema>;

/** `plans.features.limits`: what one plan row states. */
export const planLimitsSchema = z.object({
  /** Tokens granted per billed seat each period. */
  includedTokensPerSeat: z.number().int().min(0).optional(),
  pastAllowance: z.enum(PAST_ALLOWANCE_MODES).optional(),
  /** `null` for a meter is unlimited. */
  meters: z.partialRecord(z.enum(PLAN_METERS), planMeterLimitSchema.nullable()).optional(),
  counts: z.partialRecord(z.enum(PLAN_COUNTS), limit).optional(),
  /** Days of each history the plan shows. */
  historyDays: z.partialRecord(z.enum(PLAN_HISTORIES), limit).optional(),
  /** Requests a minute on the public API and MCP together (ADR API-019). */
  apiRequestsPerMinute: limit.optional(),
  /** The most recipients the workspace may email in 24 hours, next to the monthly `emails` meter. */
  emailsPerDay: z.number().int().min(0).optional(),
  /** The storefront transaction fee in hundredths of a percent (ADR COM-015). */
  storefrontFeeBasisPoints: z.number().int().min(0).max(10_000).optional(),
  fileStorageGbPerSeat: limit.optional(),
  /**
   * The most storage the whole workspace gets until the plan's first payment.
   * Left out, a trial has the plan's full storage.
   */
  trialFileStorageGb: z.number().int().min(0).optional(),
  analytics: planAnalyticsLimitsSchema.strict().optional(),
  /**
   * The apps the plan includes (`weldcrm`, `weldmail`, …). Left out, the plan
   * includes every app. The server refuses the other apps' routes and installs
   * with 403 `APP_NOT_IN_PLAN`, unless staff approved the app for a workspace.
   */
  apps: z.array(z.string()).optional(),
});
export type PlanLimits = z.infer<typeof planLimitsSchema>;

/** `analytics` in `GET /api/billing/limits`: the plan's analytics, resolved for the workspace. */
export const analyticsAllowancesSchema = z.object({
  /** Months of history a query reads; `null` reads all of it. */
  historyMonths: z.number().int().nullable(),
  reportBuilder: z.boolean(),
  scheduledReports: z.boolean(),
  exports: z.boolean(),
});
export type AnalyticsAllowances = z.infer<typeof analyticsAllowancesSchema>;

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
  /** Days of each history the plan shows; one not listed shows all of it. */
  historyDays: z.partialRecord(z.enum(PLAN_HISTORIES), z.number().int()).optional(),
  analytics: analyticsAllowancesSchema,
});
export type PlanAllowances = z.infer<typeof planAllowancesSchema>;

/**
 * How an install runs a meter (`METERS_ENFORCE`, ADR BILL-017): `shadow`
 * counts and never charges or refuses; `stop` refuses at the allowance and
 * never charges (WeldForms' quota until its meter is enforced); `enforce`
 * applies the plan's rules.
 */
export const METER_MODES = ['shadow', 'stop', 'enforce'] as const;
export type MeterMode = (typeof METER_MODES)[number];

/** One meter in `meters` of `GET /api/billing/limits`: this month's use of a meter the engine counts. */
export const planMeterUsageSchema = z.object({
  meter: z.enum(PLAN_METERS),
  /** Uses counted this UTC calendar month. */
  used: z.number().int(),
  /** The pooled allowance this month; `null` is unlimited. */
  allowance: z.number().int().nullable(),
  /** Blocks paid past the allowance this month. */
  blocksCharged: z.number().int(),
  /** The tokens those blocks cost. */
  tokensCharged: z.number().int(),
  mode: z.enum(METER_MODES),
});
export type PlanMeterUsage = z.infer<typeof planMeterUsageSchema>;

/**
 * The 402 `USAGE_LIMIT_REACHED` a metered action answers past its allowance:
 * `error.details`. `topUp` and `upgrade` say which would let it through.
 */
export const usageLimitReachedSchema = z.object({
  meter: z.enum(PLAN_METERS),
  used: z.number().int(),
  allowance: z.number().int(),
  reason: z.enum(['plan_stops', 'wallet_empty']),
  /** The month, `2026-12`. */
  period: z.string(),
  /** When the allowance starts again (ISO). */
  resetsAt: z.string(),
  topUp: z.boolean(),
  upgrade: z.boolean(),
});
export type UsageLimitReached = z.infer<typeof usageLimitReachedSchema>;

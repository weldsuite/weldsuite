/**
 * Typed catalog of every feature flag in WeldSuite.
 *
 * Adding a flag is a two-step process:
 *   1. Declare it here with its type + default.
 *   2. Create the matching flag in the Cloudflare Flagship dashboard
 *      (https://developers.cloudflare.com/flagship/) — same key, same type.
 *
 * Referencing a typo'd key becomes a TypeScript error, and the server-side
 * evaluator falls back to the `default` declared here whenever Flagship can't
 * resolve the flag (binding absent in local dev, brand-new flag not yet
 * created in the dashboard, evaluation error, etc.).
 */

export const FLAGS = {
  // Demo flag — kept until at least one real flag exists. Safe to remove
  // once the first production flag lands.
  'hello-world': { type: 'boolean', default: false },
  // RNNoise noise suppression in WeldMeet web.
  'weldmeet-noise-suppression': { type: 'boolean', default: true },
  // Sidebar "Upgrade" button in the platform module sidebar. Hidden by
  // default — turned on per-segment (plan / role / %-rollout) in Flagship.
  'upgrade-button': { type: 'boolean', default: false },
  // WeldFlow "Move to project" action (task list row + detail panel). Hidden
  // by default — rolled out gradually per user / %-rollout in Flagship.
  'weldflow-move-task': { type: 'boolean', default: false },
  // WeldHR payroll (NL + US own engines; weldsuite-documentation/plans/weldhr-payroll.md). Gates
  // the payroll screens and /api/weldhr/payroll/*. Off until rolled out per
  // workspace in Flagship.
  'weldhr-payroll': { type: 'boolean', default: false },
  // Sending the Dutch loonaangifte to the Belastingdienst over Digipoort.
  // Needs the PKIoverheid certificate binding on hr-api; until then filings
  // are generated and downloaded, not sent.
  'weldhr-payroll-digipoort': { type: 'boolean', default: false },
  // WeldMerge security scanning (weldsuite-documentation/plans/weldmerge-security-scanning.md):
  // the Security screens, the policy, and /api/merge/security/*. Off on
  // production until the scanner node pool runs there; scans are metered in
  // shadow mode meanwhile.
  'weldmerge-security': { type: 'boolean', default: false },
  // WeldReach global kill switch (weldsuite-documentation/plans/weldreach.md). On by default;
  // turning it off in Flagship stops every outreach SMTP send across all
  // workspaces within a minute. Campaigns keep their state and resume when
  // it is back on. Per-workspace suspension is done in the admin console.
  'weldreach-sending': { type: 'boolean', default: true },
  // WeldReach warmup network kill switch (weldsuite-documentation/plans/weldreach-warmup.md).
  // Off stops all warmup sends and engagements; mailboxes keep their ramp day
  // and continue when it is back on. Separate from weldreach-sending.
  'weldreach-warmup': { type: 'boolean', default: true },
  // WeldBound global kill switch (weldsuite-documentation/plans/weldbound.md). On by default;
  // turning it off stops every campaign send across all workspaces at the
  // next send sweep. Campaigns keep their place and continue when it is back
  // on. Per-workspace pausing is the sending policy in the admin console.
  'weldbound-sending': { type: 'boolean', default: true },
  // Outbound mail guard (weldsuite-documentation/plans/weldmail-outbound-abuse.md): `off` skips
  // the per-workspace ledger, `shadow` decides and logs but never blocks,
  // `enforce` blocks. Sender ownership and complaint suppressions are enforced
  // in every mode. Starts in shadow to calibrate the thresholds; target it per
  // workspace (attribute `workspaceId`, the master id) in Flagship.
  'weldmail-outbound-guard': { type: 'string', default: 'shadow' },
  // WeldMail mailbox store (weldsuite-documentation/plans/weldmail-mailbox-store-design.md):
  // `postgres` reads and writes Postgres only (today's behaviour), `shadow`
  // writes both and reads Postgres, `object` writes both and reads the
  // mailbox Durable Object (falling back to Postgres on error), `object-only`
  // writes and reads the object alone. Defaults to `postgres`, so the flag
  // being unreachable (no `FLAGSHIP` binding, a brand-new flag not yet
  // created in the dashboard, an evaluation error) never changes behaviour.
  // Target it per workspace (attribute `workspaceId`, the master id) in
  // Flagship.
  'weldmail-mailbox-store': { type: 'string', default: 'postgres' },
  // The chat visuals gallery (/agents/visuals): the WeldSuite team's page
  // for designing the charts, figures, tables and record cards the AI shows in
  // chat (ADR AGENT-017). Off by default; turn it on for the team in Flagship.
  'chat-visuals-gallery': { type: 'boolean', default: false },
} as const satisfies Record<string, FlagDefinition>;

export type FlagDefinition =
  | { type: 'boolean'; default: boolean }
  | { type: 'string'; default: string }
  | { type: 'number'; default: number }
  | { type: 'json'; default: unknown };

export type FlagKey = keyof typeof FLAGS;

export type FlagValue<K extends FlagKey> = (typeof FLAGS)[K] extends {
  default: infer D;
}
  ? D
  : never;

export function getFlagDefault<K extends FlagKey>(key: K): FlagValue<K> {
  return FLAGS[key].default as FlagValue<K>;
}

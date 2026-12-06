-- ============================================================================
-- The first usage meters on the EU plan rows (ADR BILL-017, plan phase 3)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-limits.sql`. Wrapped in a transaction; review the
-- verification output before it commits. Safe to run again: it sets the same
-- values.
--
-- What it does: writes five meters into `limits.meters` inside
-- `plans.features` on the Free, Starter, Business and Enterprise rows, merged
-- over the meters a row already has. Other keys in `features` and `limits` are
-- kept. The meter engine (`rust/crates/core-domain/src/meters.rs`) reads them.
--
-- The numbers are the pricing sheet's Usage pricing tab (2026-12-05):
--   emails           per seat       1,000 / 2,000 / 3,000 / 10,000,
--                                   then 100 tokens per 1,000
--   campaign_emails  per workspace  not on Free / 5,000 / 25,000 / 250,000,
--                                   then 100 tokens per 1,000
--   sign_requests    per seat       3 / 10 / 20 / 100, then 50 tokens each
--   workflow_runs    per seat       500 / 1,000 / 3,000 / 20,000 (CRM sequence
--                                   runs included), then 20 tokens per 100
--   form_responses   per workspace  100 / 5,000 / 25,000 / unlimited,
--                                   then 10 tokens per 100
-- In a meter, `perWorkspace: 0` is "not on this plan" and `null` unlimited.
--
-- Nothing is charged or refused by these numbers until the install enforces
-- the meter (`config.billing.metersEnforce` in the Helm chart, env
-- `METERS_ENFORCE`); until then the engine counts and logs. The one
-- exception is WeldForms on Free, which keeps stopping at 100 responses a
-- month, as it did before the engine.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-meters.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features -> 'limits' -> 'meters' AS meters, is_active, deleted_at
  FROM plans ORDER BY sort_order ASC;

-- 1) The meters per plan, merged over what a row already has.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb)
                   || jsonb_build_object(
                        'meters',
                        coalesce(p.features -> 'limits' -> 'meters', '{}'::jsonb) || (v.limits -> 'meters')
                      )
               ),
  updated_at = now()
FROM (VALUES
  ('free',       '{"meters": {"emails": {"perSeat": 1000, "block": 1000, "tokensPerBlock": 100}, "campaign_emails": {"perWorkspace": 0, "block": 1000, "tokensPerBlock": 100}, "sign_requests": {"perSeat": 3, "block": 1, "tokensPerBlock": 50}, "workflow_runs": {"perSeat": 500, "block": 100, "tokensPerBlock": 20}, "form_responses": {"perWorkspace": 100, "block": 100, "tokensPerBlock": 10}}}'::jsonb),
  ('starter',    '{"meters": {"emails": {"perSeat": 2000, "block": 1000, "tokensPerBlock": 100}, "campaign_emails": {"perWorkspace": 5000, "block": 1000, "tokensPerBlock": 100}, "sign_requests": {"perSeat": 10, "block": 1, "tokensPerBlock": 50}, "workflow_runs": {"perSeat": 1000, "block": 100, "tokensPerBlock": 20}, "form_responses": {"perWorkspace": 5000, "block": 100, "tokensPerBlock": 10}}}'::jsonb),
  ('business',   '{"meters": {"emails": {"perSeat": 3000, "block": 1000, "tokensPerBlock": 100}, "campaign_emails": {"perWorkspace": 25000, "block": 1000, "tokensPerBlock": 100}, "sign_requests": {"perSeat": 20, "block": 1, "tokensPerBlock": 50}, "workflow_runs": {"perSeat": 3000, "block": 100, "tokensPerBlock": 20}, "form_responses": {"perWorkspace": 25000, "block": 100, "tokensPerBlock": 10}}}'::jsonb),
  ('enterprise', '{"meters": {"emails": {"perSeat": 10000, "block": 1000, "tokensPerBlock": 100}, "campaign_emails": {"perWorkspace": 250000, "block": 1000, "tokensPerBlock": 100}, "sign_requests": {"perSeat": 100, "block": 1, "tokensPerBlock": 50}, "workflow_runs": {"perSeat": 20000, "block": 100, "tokensPerBlock": 20}, "form_responses": null}}'::jsonb)
) AS v(slug, limits)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect the four EU rows with five
--    meters each; a slug this master doesn't have is simply not touched.
SELECT slug, name, features -> 'limits' -> 'meters' AS meters
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

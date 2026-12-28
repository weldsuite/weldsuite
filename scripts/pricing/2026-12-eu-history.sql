-- ============================================================================
-- The history limits on the EU plan rows (ADR BILL-017, plan phase 5)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-limits.sql`. Wrapped in a transaction; review the
-- verification output before it commits. Safe to run again: it sets the same
-- values.
--
-- THIS TAKES EFFECT WITHIN A MINUTE, with no switch in between: lists and
-- searches of the workspaces on these plans leave out what is older. Nothing
-- is deleted, and taking the values away shows it all again.
--
-- What it does: writes `limits.historyDays` inside `plans.features` on the
-- Free, Starter, Business and Enterprise rows, merged over what a row already
-- has. `rust/crates/core-domain/src/plan_history.rs` reads it.
--
-- The numbers are the pricing sheet's Limits tab (2026-12-05), in days, Free /
-- Starter / Business / Enterprise (null: all of it):
--   audit_log       7 / 90 / 365 / 2,555 (7 years)
--   workflow_runs   7 / 30 /  90 / all
--   chat           90 / all / all / all
--   versions       30 / 365 / all / all
-- Business+ isn't on the sheet: its row is not touched and shows everything.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-history.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features -> 'limits' AS limits, is_active, deleted_at
  FROM plans ORDER BY sort_order ASC;

-- 1) The days per plan, merged over what a row already has.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb)
                   || jsonb_build_object('historyDays', coalesce(p.features #> '{limits,historyDays}', '{}'::jsonb) || v.days)
               ),
  updated_at = now()
FROM (VALUES
  ('free',       '{"audit_log": 7, "workflow_runs": 7, "chat": 90, "versions": 30}'::jsonb),
  ('starter',    '{"audit_log": 90, "workflow_runs": 30, "chat": null, "versions": 365}'::jsonb),
  ('business',   '{"audit_log": 365, "workflow_runs": 90, "chat": null, "versions": null}'::jsonb),
  ('enterprise', '{"audit_log": 2555, "workflow_runs": null, "chat": null, "versions": null}'::jsonb)
) AS v(slug, days)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect the four EU rows with their
--    days; a slug this master doesn't have is simply not touched.
SELECT slug, name, features #> '{limits,historyDays}' AS history_days
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

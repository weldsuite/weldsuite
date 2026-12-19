-- ============================================================================
-- What each EU plan allows of app analytics (ADR EVT-023,
-- weldsuite-documentation/plans/app-analytics.md, decisions 5 and 13)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-limits.sql`. Wrapped in a transaction; review the
-- verification output before it commits. Safe to run again: it sets the same
-- values.
--
-- What it does: writes `limits.analytics` inside `plans.features` on the
-- Free, Starter, Business and Enterprise rows. Other keys in `features` and
-- `limits` are kept. `rust/crates/core-domain/src/plan_catalogue.rs` reads it
-- (`AnalyticsAllowances`), and `GET /api/billing/limits` answers it.
--
--   historyMonths     months of history a query reads, counted back from
--                     today: 12 on Free and Starter, all of it (`null`) on
--                     Business and Enterprise
--   reportBuilder     saved reports and custom dashboards: Business and up
--   scheduledReports  reports e-mailed on a schedule: Business and up
--   exports           CSV and PDF exports: Business and up
--
-- Every app's Analytics overview is on every plan and is not listed here.
-- Until this runs, a paid row that says nothing has all of it (the plan
-- catalogue's rule for a key a row leaves out), so Starter does too; nothing
-- refuses on these keys yet.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-analytics.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features #> '{limits,analytics}' AS analytics, is_active, deleted_at
  FROM plans ORDER BY sort_order ASC;

-- 1) The analytics entry per plan, replacing what a row has.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb) || jsonb_build_object('analytics', v.analytics)
               ),
  updated_at = now()
FROM (VALUES
  ('free',       '{"historyMonths": 12, "reportBuilder": false, "scheduledReports": false, "exports": false}'::jsonb),
  ('starter',    '{"historyMonths": 12, "reportBuilder": false, "scheduledReports": false, "exports": false}'::jsonb),
  ('business',   '{"historyMonths": null, "reportBuilder": true, "scheduledReports": true, "exports": true}'::jsonb),
  ('enterprise', '{"historyMonths": null, "reportBuilder": true, "scheduledReports": true, "exports": true}'::jsonb)
) AS v(slug, analytics)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect the four EU rows with their
--    analytics entry; a slug this master doesn't have is simply not touched.
SELECT slug, name, features #> '{limits,analytics}' AS analytics
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

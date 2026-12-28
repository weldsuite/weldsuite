-- ============================================================================
-- The count limits on the EU plan rows (ADR BILL-017, plan phase 5)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-limits.sql`. Wrapped in a transaction; review the
-- verification output before it commits. Safe to run again: it sets the same
-- values.
--
-- What it does: writes `limits.counts` inside `plans.features` on the Free,
-- Starter, Business and Enterprise rows, merged over the counts a row already
-- has. Other keys in `features` and `limits` are kept.
-- `rust/crates/core-domain/src/plan_counts.rs` reads them.
--
-- The numbers are the pricing sheet's Limits tab (2026-12-05), Free / Starter
-- / Business / Enterprise (null: unlimited):
--   custom_email_domains   0 /  3 / 10 / unlimited
--   shared_mailboxes       0 /  5 / 25 / unlimited
--   dns_zones              1 / 10 / 50 / unlimited
--   active_workflows       5 / 50 / unlimited / unlimited
--   social_profiles        3 / 15 / 50 / per contract, so unlimited here
--   warehouses             1 /  3 / 20 / unlimited
--   online_stores          1 /  1 /  5 / per contract, so unlimited here
--   books_companies        1 /  1 /  3 / per contract, so unlimited here
--   bank_feeds             1 /  3 / 10 / per contract, so unlimited here
--
-- Left out on purpose:
--   Business+        isn't on the sheet: its row is not touched, and what a
--                    paid row doesn't state is unlimited.
--   mail_accounts    the sheet's limit is on connected Gmail, Outlook and IMAP
--                    accounts; this count is of every mail address.
--   help_centers     a workspace has one.
--   ad_accounts      the platform can't add one yet.
--   Private plans    have their own counts (weldsuite-deploy).
--
-- Nothing is refused by these numbers until the install enforces the count
-- (`config.billing.countsEnforce` in the Helm chart, env `COUNTS_ENFORCE`);
-- until then each request over a limit is logged and let through.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-counts.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features -> 'limits' AS limits, is_active, deleted_at
  FROM plans ORDER BY sort_order ASC;

-- 1) The counts per plan, merged over what a row already has.
UPDATE plans AS p SET
  features   = jsonb_set(
                 coalesce(p.features, '{}'::jsonb),
                 '{limits}',
                 coalesce(p.features -> 'limits', '{}'::jsonb)
                   || jsonb_build_object('counts', coalesce(p.features #> '{limits,counts}', '{}'::jsonb) || v.counts)
               ),
  updated_at = now()
FROM (VALUES
  ('free',       '{"custom_email_domains": 0, "shared_mailboxes": 0, "dns_zones": 1, "active_workflows": 5, "social_profiles": 3, "warehouses": 1, "online_stores": 1, "books_companies": 1, "bank_feeds": 1}'::jsonb),
  ('starter',    '{"custom_email_domains": 3, "shared_mailboxes": 5, "dns_zones": 10, "active_workflows": 50, "social_profiles": 15, "warehouses": 3, "online_stores": 1, "books_companies": 1, "bank_feeds": 3}'::jsonb),
  ('business',   '{"custom_email_domains": 10, "shared_mailboxes": 25, "dns_zones": 50, "active_workflows": null, "social_profiles": 50, "warehouses": 20, "online_stores": 5, "books_companies": 3, "bank_feeds": 10}'::jsonb),
  ('enterprise', '{"custom_email_domains": null, "shared_mailboxes": null, "dns_zones": null, "active_workflows": null, "social_profiles": null, "warehouses": null, "online_stores": null, "books_companies": null, "bank_feeds": null}'::jsonb)
) AS v(slug, counts)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect the four EU rows with their
--    counts; a slug this master doesn't have is simply not touched.
SELECT slug, name, features #> '{limits,counts}' AS counts
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

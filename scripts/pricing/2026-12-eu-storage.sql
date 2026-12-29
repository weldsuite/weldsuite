-- ============================================================================
-- Storage limits and extra storage on the EU plans for work (TASK-131)
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after the release that shows
-- these extras without VAT (`includesVat` in `GET /api/billing/subscription`).
-- Wrapped in a transaction; review the verification output before it commits.
-- Safe to run again: it sets the same values.
--
-- What it does, on the Starter, Business and Business+ rows:
--   limits.fileStorageGbPerSeat   250 / 1024 / 1024, the pricing page's 250 GB
--                                 and 1 TB per user, shared by the workspace
--   extras.storage100             EUR 5 a month, excluding VAT (cents)
--   extras.storage500             EUR 20 a month, excluding VAT (cents)
-- `max` (10 of each) limits new orders only. Other keys are kept. Enterprise
-- is per contract and Free sells no extras: neither row is touched. The plans
-- for private people have their own (weldsuite-deploy).
--
-- BOTH WORK AT ONCE, there is no counting-only mode: a workspace over its
-- limit can't add files (402 `STORAGE_FULL`; nothing is deleted), and the
-- extras are on sale. Look first at who would be over (README.md):
--   weldsuite admin storage used --gb-per-seat starter=250,business=1024,business-plus=1024
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   Dry run (the same, but it rolls back):
--   sed 's/^COMMIT;.*/ROLLBACK;/' scripts/pricing/2026-12-eu-storage.sql | kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master
--   For real:
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-storage.sql
-- ============================================================================

BEGIN;

-- 0) What is there now, for the record.
SELECT slug, name, features #> '{limits,fileStorageGbPerSeat}' AS storage_gb,
       features -> 'extras' AS extras, features -> 'priceIncludesVat' AS includes_vat
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

-- 1) The limit and the extras, merged over what a row already has.
UPDATE plans AS p SET
  features   = coalesce(p.features, '{}'::jsonb)
                 || jsonb_build_object(
                      'limits', coalesce(p.features -> 'limits', '{}'::jsonb)
                                  || jsonb_build_object('fileStorageGbPerSeat', v.storage_gb),
                      'extras', coalesce(p.features -> 'extras', '{}'::jsonb)
                                  || '{"storage100": {"price": 500, "max": 10}, "storage500": {"price": 2000, "max": 10}}'::jsonb
                    ),
  updated_at = now()
FROM (VALUES
  ('starter',       250),
  ('business',      1024),
  ('business-plus', 1024)
) AS v(slug, storage_gb)
WHERE p.slug = v.slug
  AND p.deleted_at IS NULL;

-- 2) Verify before COMMIT: read-only. Expect three rows changed, and none of
--    them with `includes_vat` true.
SELECT slug, name, features #> '{limits,fileStorageGbPerSeat}' AS storage_gb,
       features -> 'extras' AS extras, features -> 'priceIncludesVat' AS includes_vat
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

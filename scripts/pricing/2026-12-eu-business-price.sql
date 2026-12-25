-- ============================================================================
-- Business costs €40 per user per month, or €384 per user per year (€32 a
-- month), instead of €39 and €372
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-packages.sql`. Safe to run again.
-- It commits by itself when the check holds, and changes nothing when it fails.
--
-- What it does: sets the list price of the Business row. The pricing page and
-- checkout read it from there, so new subscriptions pay it at once. A running
-- subscription or trial keeps the seat price stored on its billing account
-- (`billing_accounts.unit_amount`) until its plan or billing cycle changes.
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   Dry run (the same, but it rolls back):
--   sed 's/^COMMIT;.*/ROLLBACK;/' scripts/pricing/2026-12-eu-business-price.sql | kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master
--   For real:
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-business-price.sql
-- ============================================================================

BEGIN;

-- What is there now, for the record and a rollback.
SELECT slug, name, price_monthly, price_yearly, price_per_user, currency, is_active
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

UPDATE plans SET
  price_monthly  = 40,
  price_yearly   = 384,
  -- The older hand-set column: kept in step where it is filled in.
  price_per_user = CASE WHEN price_per_user > 0 THEN 40 ELSE price_per_user END,
  updated_at     = now()
WHERE slug = 'business' AND currency = 'EUR' AND deleted_at IS NULL;

DO $$
BEGIN
  IF (SELECT count(*) FROM plans
       WHERE slug = 'business' AND deleted_at IS NULL AND is_active
         AND currency = 'EUR' AND price_monthly = 40 AND price_yearly = 384) <> 1 THEN
    RAISE EXCEPTION 'Business is missing or not as expected. Nothing was changed.';
  END IF;
END $$;

SELECT slug, name, price_monthly, price_yearly, price_per_user, currency, is_active
  FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

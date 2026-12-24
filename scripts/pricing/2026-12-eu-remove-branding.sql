-- ============================================================================
-- Business+ and Enterprise may remove WeldSuite's branding
-- ============================================================================
-- Run ONCE against the EU edition's MASTER database (`weldsuite_master` on the
-- CNPG cluster `master`, namespace `postgres`), after
-- `2026-12-eu-plan-packages.sql`, which creates Business+. Safe to run again.
-- It commits by itself when the check holds, and changes nothing when it fails.
--
-- What it does: sets `plans.remove_branding` on the two rows. The helpdesk
-- widget then hides "Powered by WeldSuite" for workspaces on them, and
-- WeldForms lets them switch off its badge (Settings > Apps > WeldForms).
--
-- EU (from a machine that reaches the cluster):
--   POD=$(kubectl -n postgres get pod -l cnpg.io/cluster=master,cnpg.io/instanceRole=primary -o name)
--   Dry run (the same, but it rolls back):
--   sed 's/^COMMIT;.*/ROLLBACK;/' scripts/pricing/2026-12-eu-remove-branding.sql | kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master
--   For real:
--   kubectl -n postgres exec -i "$POD" -c postgres -- psql -v ON_ERROR_STOP=1 -d weldsuite_master < scripts/pricing/2026-12-eu-remove-branding.sql
-- ============================================================================

BEGIN;

UPDATE plans SET remove_branding = true, updated_at = now()
WHERE slug IN ('business-plus', 'enterprise') AND deleted_at IS NULL;

DO $$
BEGIN
  IF (SELECT count(*) FROM plans
       WHERE remove_branding AND deleted_at IS NULL
         AND slug IN ('business-plus', 'enterprise')) <> 2 THEN
    RAISE EXCEPTION 'Business+ or Enterprise is missing. Nothing was changed.';
  END IF;
END $$;

SELECT slug, name, remove_branding FROM plans WHERE deleted_at IS NULL ORDER BY sort_order;

COMMIT;

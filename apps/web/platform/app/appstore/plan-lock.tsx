/**
 * An app the workspace's plan leaves out (`includedInPlan: false` on the app
 * catalog). The server refuses it either way; the store names the plan that
 * has it and links to the plans instead of offering Install.
 */
import { Button } from '@weldsuite/ui/components/button';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';

/** An older server doesn't send the field: every app is included then. */
export function isOutsidePlan(app: Pick<AvailableApp, 'includedInPlan'>): boolean {
  return app.includedInPlan === false;
}

/** "In Business", or "Not in your plan" when no plan on sale has the app. */
export function usePlanLockLabel(): (app: Pick<AvailableApp, 'availableFrom'>) => string {
  const { t, format } = useI18n();
  const copy = t.navigation.appstore.planLock;
  return (app) => (app.availableFrom ? format(copy.badge, { plan: app.availableFrom.name }) : copy.badgeNoPlan);
}

/** The app page's header: which plan has the app, and the way there for who manages apps. */
export function PlanLockNotice({
  app,
  canManage,
  buttonClassName,
}: Readonly<{ app: AvailableApp; canManage: boolean; buttonClassName?: string }>) {
  const { t, format } = useI18n();
  const copy = t.navigation.appstore.planLock;
  const hint = app.isInstalled ? copy.installedHint : copy.hint;
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="max-w-md text-sm text-muted-foreground">
        {app.availableFrom
          ? format(hint, { app: app.name, plan: app.availableFrom.name })
          : format(copy.hintNoPlan, { app: app.name })}
      </p>
      {canManage && (
        <Button asChild className={buttonClassName}>
          <Link href="/settings/plans">{copy.viewPlans}</Link>
        </Button>
      )}
    </div>
  );
}


import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Loader2, Puzzle } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { usePermissions } from '@weldsuite/permissions/react';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { UserAppConsentDialog } from '@/components/weldapps/user-app-consent-dialog';
import { customFieldKey, declaredCustomFields } from '@/lib/apps/custom-fields';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { cn } from '@/lib/utils';
import {
  useUserAppStore,
  useInstallUserApp,
  useUninstallUserApp,
  useConsentUserAppScopes,
  SubscriptionRequiredError,
  type StoreUserApp,
} from '@/hooks/queries/use-user-apps-queries';
import { isCompleteFilter, userAppMatches, type AppStoreFilter } from './app-search';

function CustomAppIcon({ icon, className = 'h-5 w-5' }: Readonly<{ icon?: string | null; className?: string }>) {
  if (icon && (/^https?:\/\//i.test(icon) || icon.startsWith('/') || icon.startsWith('data:image/'))) {
    return <img src={icon} alt="" className={cn(className, 'object-contain')} />;
  }
  const fallbackIcon = <Puzzle className={className} />;
  if (!icon) return fallbackIcon;
  return <LucideDynamicIcon name={icon} className={className} fallback={fallbackIcon} />;
}

function isInstalled(app: StoreUserApp): boolean {
  return Boolean(app.isInstalled ?? app.installed);
}

function isOfficial(app: StoreUserApp): boolean {
  return app.publisherType === 'weldsuite';
}

function BusyLabel({ isBusy, label }: Readonly<{ isBusy: boolean; label: string }>) {
  return isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <>{label}</>;
}

function UserAppBadges({ app }: Readonly<{ app: StoreUserApp }>) {
  const { t, format } = useI18n();
  const wa = t.weldapps;
  const showPrice = app.pricingType === 'subscription' && app.priceMonthly;
  return (
    <>
      {isOfficial(app) ? (
        <Badge className="shrink-0 bg-blue-100 text-blue-700 border-transparent dark:bg-blue-950 dark:text-blue-400">
          {wa.store.badgeOfficial}
        </Badge>
      ) : (
        <Badge variant="outline" className="shrink-0">
          {app.visibility === 'public' ? wa.store.badgeCommunity : wa.store.badgePrivate}
        </Badge>
      )}
      {showPrice ? (
        <Badge variant="secondary" className="shrink-0">
          {format(wa.store.priceMonthly, { price: `${app.currency ?? 'USD'} ${app.priceMonthly}` })}
        </Badge>
      ) : null}
    </>
  );
}

function UserAppLinks({ app }: Readonly<{ app: StoreUserApp }>) {
  const { t } = useI18n();
  const wa = t.weldapps;
  if (!app.websiteUrl && !app.privacyUrl) return null;
  return (
    <p className="text-xs text-muted-foreground flex gap-3">
      {app.websiteUrl ? (
        <a href={app.websiteUrl} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
          {wa.store.website}
        </a>
      ) : null}
      {app.privacyUrl ? (
        <a href={app.privacyUrl} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
          {wa.store.privacy}
        </a>
      ) : null}
    </p>
  );
}

function UserAppScreenshots({ screenshots }: Readonly<{ screenshots: string[] }>) {
  if (screenshots.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto">
      {screenshots.slice(0, 3).map((src) => (
        <img
          key={src}
          src={src}
          alt=""
          className="h-16 w-24 object-cover rounded-md border border-border shrink-0"
        />
      ))}
    </div>
  );
}

function InstalledAppActions({
  app,
  isBusy,
  canManage,
  needsApproval,
  onApproveUpdate,
  onUninstall,
}: Readonly<{
  app: StoreUserApp;
  isBusy: boolean;
  canManage: boolean;
  needsApproval: boolean;
  onApproveUpdate: (app: StoreUserApp) => void;
  onUninstall: (app: StoreUserApp) => void;
}>) {
  const { t } = useI18n();
  const wa = t.weldapps;
  return (
    <>
      <Button asChild variant="outline" size="sm" className="h-7 text-xs px-2.5">
        <Link href={`/apps/${app.code}`}>{wa.store.open}</Link>
      </Button>
      {canManage && needsApproval && (
        <Button
          size="sm"
          className="h-7 text-xs px-2.5"
          disabled={isBusy}
          onClick={() => onApproveUpdate(app)}
        >
          <BusyLabel isBusy={isBusy} label={wa.store.updateNeedsApproval} />
        </Button>
      )}
      {canManage && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs px-2.5"
          disabled={isBusy}
          onClick={() => onUninstall(app)}
        >
          <BusyLabel isBusy={isBusy} label={wa.store.uninstall} />
        </Button>
      )}
    </>
  );
}

function UserAppActions({
  app,
  isBusy,
  canManage,
  onInstall,
  onApproveUpdate,
  onUninstall,
}: Readonly<{
  app: StoreUserApp;
  isBusy: boolean;
  canManage: boolean;
  onInstall: (app: StoreUserApp) => void;
  onApproveUpdate: (app: StoreUserApp) => void;
  onUninstall: (app: StoreUserApp) => void;
}>) {
  const { t } = useI18n();
  const wa = t.weldapps;
  const installed = isInstalled(app);
  const needsApproval =
    installed && ((app.pendingScopes?.length ?? 0) > 0 || (app.pendingCustomFields?.length ?? 0) > 0);

  return (
    <div className="flex items-center gap-2 mt-auto pt-1">
      {needsApproval && (
        <Badge className="bg-amber-100 text-amber-700 border-transparent dark:bg-amber-950 dark:text-amber-400">
          {wa.store.updateNeedsApproval}
        </Badge>
      )}
      <div className="flex-1" />
      {installed ? (
        <InstalledAppActions
          app={app}
          isBusy={isBusy}
          canManage={canManage}
          needsApproval={needsApproval}
          onApproveUpdate={onApproveUpdate}
          onUninstall={onUninstall}
        />
      ) : (
        canManage && (
          <Button
            size="sm"
            className="h-7 text-xs px-2.5"
            disabled={isBusy}
            onClick={() => onInstall(app)}
          >
            <BusyLabel isBusy={isBusy} label={wa.store.install} />
          </Button>
        )
      )}
    </div>
  );
}

function UserAppCard({
  app,
  isBusy,
  canManage,
  onInstall,
  onApproveUpdate,
  onUninstall,
}: Readonly<{
  app: StoreUserApp;
  isBusy: boolean;
  canManage: boolean;
  onInstall: (app: StoreUserApp) => void;
  onApproveUpdate: (app: StoreUserApp) => void;
  onUninstall: (app: StoreUserApp) => void;
}>) {
  const { t } = useI18n();
  const wa = t.weldapps;
  const screenshots = app.screenshots?.filter(Boolean) ?? [];

  return (
    <div className="bg-card border border-border rounded-xl p-4 relative flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-[0.625rem] bg-white dark:bg-background border border-gray-200 dark:border-border flex items-center justify-center shrink-0">
          <CustomAppIcon icon={app.icon} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 mb-px flex-wrap">
            <h3 className="text-[0.9375rem] font-semibold text-foreground m-0 truncate">{app.name}</h3>
            <UserAppBadges app={app} />
          </div>
          <p className="text-xs text-muted-foreground m-0">{app.category || wa.breadcrumb.title}</p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground m-0 leading-[1.4] line-clamp-2">{app.description}</p>
      <UserAppLinks app={app} />
      <UserAppScreenshots screenshots={screenshots} />
      <UserAppActions
        app={app}
        isBusy={isBusy}
        canManage={canManage}
        onInstall={onInstall}
        onApproveUpdate={onApproveUpdate}
        onUninstall={onUninstall}
      />
    </div>
  );
}

function UserAppStoreGrid({
  apps,
  heading,
  emptyTitle,
  emptyDescription,
  isLoading,
}: Readonly<{
  apps: StoreUserApp[];
  heading: string;
  emptyTitle?: string;
  emptyDescription?: string;
  isLoading: boolean;
}>) {
  const { t, format } = useI18n();
  const wa = t.weldapps;
  const { can, isOwner } = usePermissions();
  const canManageWeldApps = isOwner || can('weldapps:manage');

  const installMutation = useInstallUserApp();
  const uninstallMutation = useUninstallUserApp();
  const consentMutation = useConsentUserAppScopes();

  const [installTarget, setInstallTarget] = useState<StoreUserApp | null>(null);
  const [updateTarget, setUpdateTarget] = useState<StoreUserApp | null>(null);
  const [uninstallTarget, setUninstallTarget] = useState<StoreUserApp | null>(null);
  const [loadingCode, setLoadingCode] = useState<string | null>(null);

  const handleInstall = async () => {
    if (!installTarget) return;
    setLoadingCode(installTarget.code);
    try {
      await installMutation.mutateAsync({
        id: installTarget.id,
        grantedScopes: installTarget.requestedScopes,
        approvedCustomFields: declaredCustomFields(installTarget.manifest).map(customFieldKey),
      });
      toast.success(format(wa.store.installSuccess, { name: installTarget.name }));
      setInstallTarget(null);
    } catch (error) {
      if (error instanceof SubscriptionRequiredError) {
        toast.error(wa.store.subscriptionRequiredDescription);
      } else {
        toast.error(error instanceof Error ? error.message : wa.store.installError);
      }
    } finally {
      setLoadingCode(null);
    }
  };

  const handleApproveUpdate = async () => {
    if (!updateTarget) return;
    setLoadingCode(updateTarget.code);
    try {
      await consentMutation.mutateAsync({
        id: updateTarget.id,
        approvedScopes: updateTarget.pendingScopes ?? [],
        approvedCustomFields: (updateTarget.pendingCustomFields ?? []).map(customFieldKey),
      });
      toast.success(format(wa.store.installSuccess, { name: updateTarget.name }));
      setUpdateTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : wa.store.installError);
    } finally {
      setLoadingCode(null);
    }
  };

  const handleUninstall = async () => {
    if (!uninstallTarget) return;
    setLoadingCode(uninstallTarget.code);
    try {
      await uninstallMutation.mutateAsync(uninstallTarget.id);
      toast.success(format(wa.store.uninstallSuccess, { name: uninstallTarget.name }));
      setUninstallTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : wa.store.uninstallError);
    } finally {
      setLoadingCode(null);
    }
  };

  let gridBody: ReactNode = null;
  if (isLoading) {
    gridBody = (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[0, 1].map((i) => (
          <div key={i} className="bg-card border border-border rounded-xl p-4">
            <div className="flex items-start gap-3">
              <Skeleton className="w-10 h-10 rounded-[0.625rem] shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  } else if (apps.length > 0) {
    gridBody = (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {apps.map((app) => (
          <UserAppCard
            key={app.code}
            app={app}
            isBusy={loadingCode === app.code}
            canManage={canManageWeldApps}
            onInstall={setInstallTarget}
            onApproveUpdate={setUpdateTarget}
            onUninstall={setUninstallTarget}
          />
        ))}
      </div>
    );
  } else if (emptyTitle) {
    gridBody = (
      <div className="flex h-[125px] flex-col items-center justify-center bg-card border border-dashed border-border rounded-xl p-6 text-center">
        <p className="text-sm font-medium text-foreground mb-1">{emptyTitle}</p>
        {emptyDescription ? <p className="text-xs text-muted-foreground">{emptyDescription}</p> : null}
      </div>
    );
  }

  return (
    <div className="scroll-mt-6">
      <h2 className="text-[0.7rem] font-semibold text-muted-foreground tracking-wider mb-4 uppercase">
        {heading}
      </h2>

      {gridBody}

      {installTarget && (
        <UserAppConsentDialog
          open={!!installTarget}
          onOpenChange={(open) => !open && setInstallTarget(null)}
          appName={installTarget.name}
          scopes={installTarget.requestedScopes}
          customFields={declaredCustomFields(installTarget.manifest)}
          mode="install"
          onConfirm={handleInstall}
        />
      )}

      {updateTarget && (
        <UserAppConsentDialog
          open={!!updateTarget}
          onOpenChange={(open) => !open && setUpdateTarget(null)}
          appName={updateTarget.name}
          scopes={updateTarget.pendingScopes ?? []}
          customFields={updateTarget.pendingCustomFields ?? []}
          mode="update"
          onConfirm={handleApproveUpdate}
        />
      )}

      <ConfirmDialog
        open={!!uninstallTarget}
        onOpenChange={(open) => !open && setUninstallTarget(null)}
        title={format(wa.store.uninstallTitle, { name: uninstallTarget?.name ?? '' })}
        description={wa.store.uninstallDescription}
        confirmLabel={wa.store.uninstall}
        variant="destructive"
        onConfirm={handleUninstall}
      />
    </div>
  );
}

/** The App Store's search text and filter pills, which narrow these sections too. */
interface StoreNarrowing {
  query?: string;
  filters?: readonly AppStoreFilter[];
}

/** First-party hosted apps — shown in the main App Store grid with an Official badge. */
export function OfficialHostedAppsSection({ query = '', filters = [] }: Readonly<StoreNarrowing>) {
  const { t } = useI18n();
  const { data: apps, isLoading } = useUserAppStore();
  const official = (apps ?? []).filter((app) => isOfficial(app) && userAppMatches(app, query, filters));
  if (!isLoading && official.length === 0) return null;
  return (
    <div className="mb-8">
      <UserAppStoreGrid apps={official} heading={t.weldapps.store.sectionOfficial} isLoading={isLoading} />
    </div>
  );
}

/**
 * Community / workspace-authored WeldApps (excludes official first-party hosted apps).
 * While searching or filtering, only the matches show, and the section is left
 * out when none match (its "no apps yet" text would read as a search result).
 */
export function CustomAppsSection({ query = '', filters = [] }: Readonly<StoreNarrowing>) {
  const { t } = useI18n();
  const wa = t.weldapps;
  const { data: apps, isLoading } = useUserAppStore();
  const community = (apps ?? []).filter((app) => !isOfficial(app) && userAppMatches(app, query, filters));
  const narrowed = query.trim() !== '' || filters.some(isCompleteFilter);
  if (narrowed && !isLoading && community.length === 0) return null;

  return (
    <div className="scroll-mt-6">
      <div className="border-t border-dashed border-border my-8" />
      <UserAppStoreGrid
        apps={community}
        heading={wa.store.sectionTitle}
        emptyTitle={wa.store.empty}
        emptyDescription={wa.store.emptyDescription}
        isLoading={isLoading}
      />
    </div>
  );
}

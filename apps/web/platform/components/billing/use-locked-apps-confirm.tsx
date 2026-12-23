/**
 * Asks before a plan change that locks apps the workspace has installed: the
 * plan leaves them out (`lockedApps` of `POST /billing/validate-downgrade`).
 */
import { useCallback, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { getFirstPartyAppName } from '@/hooks/use-installed-apps';
import { getAppName } from '@/lib/apps/app-registry';
import { getLocale } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

interface LockedAppsRequest {
  plan: string;
  apps: string[];
  resolve: (confirmed: boolean) => void;
}

export function useLockedAppsConfirm(): {
  /** True when nothing gets locked, or the person goes ahead anyway. */
  confirmLockedApps: (plan: string, appCodes: readonly string[] | undefined) => Promise<boolean>;
  lockedAppsDialog: ReactNode;
} {
  const { t, format } = useI18n();
  const [request, setRequest] = useState<LockedAppsRequest | null>(null);

  const confirmLockedApps = useCallback((plan: string, appCodes: readonly string[] | undefined) => {
    if (!appCodes?.length) return Promise.resolve(true);
    const apps = appCodes.map((code) => getFirstPartyAppName(code) ?? getAppName(code, code));
    return new Promise<boolean>((resolve) => setRequest({ plan, apps, resolve }));
  }, []);

  const settle = (confirmed: boolean) => {
    request?.resolve(confirmed);
    setRequest(null);
  };

  const copy = t.settings.lockedApps;
  const lockedAppsDialog = request && (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && settle(false)}
      title={format(copy.title, { plan: request.plan })}
      description={format(copy.description, {
        plan: request.plan,
        apps: new Intl.ListFormat(getIntlLocale(getLocale())).format(request.apps),
      })}
      confirmLabel={copy.confirm}
      onConfirm={() => settle(true)}
    />
  );

  return { confirmLockedApps, lockedAppsDialog };
}

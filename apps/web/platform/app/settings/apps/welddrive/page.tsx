/**
 * Settings → Apps → WeldDrive: whether files may be shared by a public link,
 * which opens one file without signing in. Turning it off ends every link
 * the workspace has, for good.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { ToggleRow } from '@/app/weldforms/components/prop-controls';
import { useDriveSettings, useUpdateDriveSettings } from '@/hooks/queries/use-drive-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Section } from '../weldforms/settings-section';

export default function WeldDriveSettingsPage() {
  const { t } = useI18n();
  const ts = t.welddrive.settings;
  const canManage = useCan('settings:manage');
  const settings = useDriveSettings();
  const update = useUpdateDriveSettings();
  const [confirmOff, setConfirmOff] = useState(false);

  if (settings.isLoading) return <PageLoader fullScreen={false} />;
  if (settings.error || !settings.data) {
    return <ErrorState message={ts.loadFailed} onRetry={() => void settings.refetch()} retryLabel={ts.retry} />;
  }
  const current = settings.data;

  const save = async (allowPublicLinks: boolean): Promise<void> => {
    try {
      await update.mutateAsync({ allowPublicLinks });
      toast.success(ts.saved);
      setConfirmOff(false);
    } catch {
      toast.error(ts.saveFailed);
    }
  };

  return (
    <div className="min-w-0">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
          <p className="text-muted-foreground">{ts.description}</p>
        </div>
        {!canManage && <InfoBanner variant="info">{ts.readOnly}</InfoBanner>}

        <Section title={ts.sharing}>
          <ToggleRow
            id="drive-public-links"
            label={ts.allowPublicLinks}
            description={ts.allowPublicLinksHint}
            checked={current.allowPublicLinks}
            disabled={!canManage || update.isPending}
            // Turning it off ends every link: ask first. Turning it on brings none back.
            onCheckedChange={(allow) => (allow ? void save(true) : setConfirmOff(true))}
          />
        </Section>
      </div>

      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={ts.turnOffTitle}
        description={ts.turnOffDescription}
        confirmLabel={ts.turnOffConfirm}
        cancelLabel={ts.cancel}
        variant="destructive"
        loading={update.isPending}
        onConfirm={() => save(false)}
      />
    </div>
  );
}

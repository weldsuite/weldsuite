import { toast } from 'sonner';
import { CRM_SIGNAL_KINDS, type CrmSignalKind } from '@weldsuite/app-api-client/schemas/crm-signals';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { usePermissions } from '@weldsuite/permissions/react';
import { useCrmSettings, useUpdateCrmSettings } from '@/hooks/queries/use-crm-settings-queries';
import { useI18n } from '@/lib/i18n/provider';

/**
 * The Inbox tab of Settings → Apps → WeldCRM: which kinds of signal the Inbox
 * shows, for everyone in the workspace. Each switch is saved at once.
 */
export function SignalSettings() {
  const { t } = useI18n();
  const copy = t.crmInbox.settings;
  const { can } = usePermissions();
  const canManage = can('settings:manage');
  const { data, isLoading, isError, refetch } = useCrmSettings();
  const update = useUpdateCrmSettings();

  if (isLoading) return <InlineSpinner />;
  if (isError || !data?.signals) return <ErrorState message={copy.loadFailed} onRetry={() => void refetch()} />;

  const kinds = data.signals.kinds;
  const save = (kind: CrmSignalKind, on: boolean) =>
    update.mutate(
      { signals: { kinds: { [kind]: on } } },
      { onSuccess: () => toast.success(copy.saved), onError: () => toast.error(copy.saveFailed) },
    );

  return (
    <SettingsSection title={copy.title} description={copy.description}>
      {CRM_SIGNAL_KINDS.map((kind) => {
        const id = `crm-signal-kind-${kind}`;
        return (
          <SettingRow key={kind} label={t.crmInbox.kinds[kind]} description={copy.kinds[kind]} htmlFor={id} descriptionId={`${id}-description`}>
            <Switch
              id={id}
              checked={kinds[kind]}
              onCheckedChange={(on) => save(kind, on)}
              disabled={!canManage || update.isPending}
              aria-describedby={`${id}-description`}
            />
          </SettingRow>
        );
      })}
    </SettingsSection>
  );
}

import { toast } from 'sonner';
import type { UpdateCrmSettingsInput } from '@weldsuite/app-api-client/schemas/crm-settings';
import { CRM_SIGNAL_KINDS } from '@weldsuite/app-api-client/schemas/crm-signals';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { usePermissions } from '@weldsuite/permissions/react';
import { useCrmSettings, useUpdateCrmSettings } from '@/hooks/queries/use-crm-settings-queries';
import { useI18n } from '@/lib/i18n/provider';

const PEOPLE_ID = 'crm-signal-usage-people';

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

  const { kinds, usagePeople } = data.signals;
  const save = (signals: UpdateCrmSettingsInput['signals']) =>
    update.mutate(
      { signals },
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
              onCheckedChange={(on) => save({ kinds: { [kind]: on } })}
              disabled={!canManage || update.isPending}
              aria-describedby={`${id}-description`}
            />
          </SettingRow>
        );
      })}
      <SettingRow label={copy.usagePeople} description={copy.usagePeopleHint} htmlFor={PEOPLE_ID} descriptionId={`${PEOPLE_ID}-description`}>
        <Switch
          id={PEOPLE_ID}
          checked={usagePeople && kinds.usage_up}
          onCheckedChange={(on) => save({ usagePeople: on })}
          disabled={!canManage || !kinds.usage_up || update.isPending}
          aria-describedby={`${PEOPLE_ID}-description`}
        />
      </SettingRow>
    </SettingsSection>
  );
}

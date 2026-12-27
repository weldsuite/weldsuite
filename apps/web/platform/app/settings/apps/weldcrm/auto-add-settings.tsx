import { toast } from 'sonner';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@weldsuite/ui/components/field';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  CRM_AUTO_ADD_SOURCES,
  type CrmAutoAddSource,
  type UpdateCrmSettingsInput,
} from '@weldsuite/app-api-client/schemas/crm-settings';
import { useCrmSettings, useUpdateCrmSettings } from '@/hooks/queries/use-crm-settings-queries';
import { AppIcon } from '@/components/app-icon';
import { useI18n } from '@/lib/i18n/provider';

/** The app each source comes from, for the logo before its name. */
const SOURCE_APP: Record<CrmAutoAddSource, string> = {
  email: 'weldmail',
  meetings: 'weldmeet',
  helpdesk: 'welddesk',
  signatures: 'weldsign',
  forms: 'weldforms',
  bookings: 'weldcalendar',
  panel: 'weldpanel',
};

/**
 * The Auto-add tab of Settings → Apps → WeldCRM: whether WeldCRM adds the
 * people the workspace deals with by itself, from which sources, and whether
 * it adds their company too (`/api/crm-settings`, Kubernetes editions only).
 * Each change is saved at once, like the other switches in Settings.
 */
export function AutoAddSettings() {
  const { t } = useI18n();
  const ta = t.crm.settings.autoAdd;
  const { can } = usePermissions();
  const canManage = can('settings:manage');
  const { data, isLoading, isError, refetch } = useCrmSettings();
  const update = useUpdateCrmSettings();

  if (isLoading) return <InlineSpinner />;
  if (isError || !data) return <ErrorState message={ta.loadFailed} onRetry={() => void refetch()} />;

  const settings = data.autoAdd;
  const locked = !canManage || update.isPending;

  const save = (input: UpdateCrmSettingsInput) => {
    update.mutate(input, {
      onSuccess: () => toast.success(ta.saved),
      onError: () => toast.error(ta.saveFailed),
    });
  };
  const saveSource = (source: CrmAutoAddSource, checked: boolean) => save({ autoAdd: { sources: { [source]: checked } } });

  return (
    <SettingsSection title={ta.title} description={ta.description}>
      <SettingRow
        label={ta.enabledLabel}
        description={ta.enabledDescription}
        htmlFor="crm-auto-add-enabled"
        descriptionId="crm-auto-add-enabled-description"
      >
        <Switch
          id="crm-auto-add-enabled"
          checked={settings.enabled}
          onCheckedChange={(enabled) => save({ autoAdd: { enabled } })}
          disabled={locked}
          aria-describedby="crm-auto-add-enabled-description"
        />
      </SettingRow>

      <FieldSet className="rounded-md border p-4" disabled={locked || !settings.enabled}>
        <FieldLegend variant="label" className="px-1">{ta.sourcesLegend}</FieldLegend>
        <FieldGroup data-slot="checkbox-group">
          {CRM_AUTO_ADD_SOURCES.map((source) => {
            const id = `crm-auto-add-source-${source}`;
            return (
              <Field key={source} orientation="horizontal">
                <Checkbox
                  id={id}
                  checked={settings.sources[source]}
                  onCheckedChange={(checked) => saveSource(source, checked === true)}
                  disabled={locked || !settings.enabled}
                  aria-describedby={`${id}-description`}
                />
                <FieldContent className="gap-0">
                  <FieldLabel htmlFor={id}>
                    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
                      <AppIcon icon={SOURCE_APP[source]} className="h-auto max-h-4 w-auto max-w-4 object-contain" />
                    </span>
                    {ta.sources[source].label}
                  </FieldLabel>
                  <FieldDescription id={`${id}-description`}>{ta.sources[source].description}</FieldDescription>
                </FieldContent>
              </Field>
            );
          })}
        </FieldGroup>
      </FieldSet>

      <SettingRow
        label={ta.companiesLabel}
        description={ta.companiesDescription}
        htmlFor="crm-auto-add-companies"
        descriptionId="crm-auto-add-companies-description"
      >
        <Switch
          id="crm-auto-add-companies"
          checked={settings.createCompanies}
          onCheckedChange={(createCompanies) => save({ autoAdd: { createCompanies } })}
          disabled={locked || !settings.enabled}
          aria-describedby="crm-auto-add-companies-description"
        />
      </SettingRow>
    </SettingsSection>
  );
}

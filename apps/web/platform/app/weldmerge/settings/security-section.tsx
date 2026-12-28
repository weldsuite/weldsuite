import { useEffect, useMemo } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ShieldOff } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  MERGE_FINDING_KINDS,
  MERGE_LICENCE_MODES,
  type MergeSecuritySettings,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useFeatureFlagStatus } from '@/hooks/queries/use-feature-flags-queries';
import { useMergeSecuritySettings, useUpdateMergeSecuritySettings } from '@/hooks/queries/use-merge-security-queries';
import { useMergeTeams } from '@/hooks/queries/use-weldmerge-queries';
import { useI18n } from '@/lib/i18n/provider';
import {
  AUTO_ISSUE_OFF,
  AUTO_ISSUE_REPOSITORY_TEAM,
  SLA_SEVERITIES,
  THRESHOLD_SEVERITIES,
  formToInput,
  policyFormSchema,
  settingsToForm,
  type PolicyFormValues,
} from './security-policy-form';

/** A sentinel for the team select: Radix selects reject an empty item value. */
const REPOSITORY_TEAM = '__repository__';

type BooleanField =
  | 'prScans'
  | 'failOnError'
  | 'scanForkPullRequests'
  | 'ignoreDevDependenciesInPr'
  | 'allRepositories'
  | 'storeSnippets';

/**
 * Settings → Apps → WeldMerge → Security: the workspace's security policy.
 * Anyone who can read security scanning sees it; changing it takes
 * `merge_security:manage`. Gated on the `weldmerge-security` flag.
 */
export function SecuritySection() {
  const { t } = useI18n();
  const ts = t.weldmerge.security.settings;
  const flag = useFeatureFlagStatus('weldmerge-security');
  const canRead = useCan('merge_security:read');

  if (flag === undefined) return <PageLoader fullScreen={false} />;
  if (!flag || !canRead) {
    return <EmptyState icon={ShieldOff} title={t.weldmerge.security.settings.title} description={flag ? t.weldmerge.security.noAccess : ts.flagOff} />;
  }
  return <PolicyForm />;
}

function PolicyForm() {
  const { t } = useI18n();
  const settings = useMergeSecuritySettings();

  if (settings.isLoading) return <PageLoader fullScreen={false} />;
  if (settings.isError || !settings.data) {
    return (
      <ErrorState
        message={t.weldmerge.security.settings.loadFailed}
        retryLabel={t.weldmerge.retry}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  return <PolicyFields policy={settings.data} />;
}

/** Mounted once the saved policy is there, so every field starts with a value. */
function PolicyFields({ policy }: Readonly<{ policy: MergeSecuritySettings }>) {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const ts = tm.security.settings;
  const tsec = tm.security;
  const canManage = useCan('merge_security:manage');
  const update = useUpdateMergeSecuritySettings();
  const teams = useMergeTeams();

  const schema = useMemo(
    () => policyFormSchema({ tooManyItems: ts.tooManyItems, itemTooLong: ts.itemTooLong, invalidLicence: ts.invalidLicence }),
    [ts.tooManyItems, ts.itemTooLong, ts.invalidLicence],
  );

  const form = useForm<PolicyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: settingsToForm(policy),
  });

  // The saved policy fills the form again after every save or realtime change.
  const savedAt = policy.updatedAt ?? 'default';
  useEffect(() => {
    form.reset(settingsToForm(policy));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on a new saved policy only
  }, [savedAt]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await update.mutateAsync(formToInput(values));
      toast.success(ts.saved);
    } catch {
      toast.error(ts.saveFailed);
    }
  });

  const switchRow = (name: BooleanField, label: string, hint: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <SettingRow label={label} description={hint} htmlFor={`policy-${name}`} descriptionId={`policy-${name}-hint`}>
          <Switch
            id={`policy-${name}`}
            aria-describedby={`policy-${name}-hint`}
            checked={field.value}
            onCheckedChange={field.onChange}
          />
        </SettingRow>
      )}
    />
  );

  const textareaField = (name: FieldPath<PolicyFormValues>, label: string, hint: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Textarea
              rows={4}
              className="font-mono text-xs"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              name={field.name}
              ref={field.ref}
              onBlur={field.onBlur}
              onChange={field.onChange}
              value={typeof field.value === 'string' ? field.value : ''}
            />
          </FormControl>
          <FormDescription>{hint}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const severityOptions = (items: readonly (typeof THRESHOLD_SEVERITIES)[number][]) =>
    items.map((severity) => (
      <SelectItem key={severity} value={severity}>
        {tsec.severity[severity]}
      </SelectItem>
    ));

  return (
    <Form {...form}>
      <form id="weldmerge-security" onSubmit={onSubmit} className="max-w-2xl space-y-10" aria-label={ts.title}>
        {policy.githubChecks === 'missing' && (
          <InfoBanner variant="warning">{ts.githubChecksMissing}</InfoBanner>
        )}
        {!canManage && <InfoBanner variant="neutral">{ts.readOnly}</InfoBanner>}

        <fieldset disabled={!canManage || update.isPending} className="space-y-10 border-0 p-0">
          <legend className="sr-only">{ts.title}</legend>

          <SettingsSection title={ts.sections.pullRequests}>
            {switchRow('prScans', ts.prScans, ts.prScansHint)}
            <FormField
              control={form.control}
              name="prFailSeverity"
              render={({ field }) => (
                <SettingRow label={ts.prFailSeverity} description={ts.prFailSeverityHint} htmlFor="policy-prFailSeverity" descriptionId="policy-prFailSeverity-hint">
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="policy-prFailSeverity" aria-describedby="policy-prFailSeverity-hint" className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>{severityOptions(THRESHOLD_SEVERITIES)}</SelectContent>
                  </Select>
                </SettingRow>
              )}
            />
            {switchRow('failOnError', ts.failOnError, ts.failOnErrorHint)}
            {switchRow('scanForkPullRequests', ts.scanForkPullRequests, ts.scanForkPullRequestsHint)}
            {switchRow('ignoreDevDependenciesInPr', ts.ignoreDevDependenciesInPr, ts.ignoreDevDependenciesInPrHint)}
            {switchRow('allRepositories', ts.allRepositories, ts.allRepositoriesHint)}
          </SettingsSection>

          <SettingsSection title={ts.sections.kinds} description={ts.enabledKindsHint}>
            <FormField
              control={form.control}
              name="enabledKinds"
              render={({ field }) => (
                <FormItem>
                  <div className="space-y-3">
                    {MERGE_FINDING_KINDS.map((kind) => (
                      <div key={kind} className="flex items-start gap-3">
                        <Checkbox
                          id={`policy-kind-${kind}`}
                          className="mt-0.5"
                          checked={field.value.includes(kind)}
                          onCheckedChange={(checked) =>
                            field.onChange(checked === true ? [...field.value, kind] : field.value.filter((item) => item !== kind))
                          }
                        />
                        <label htmlFor={`policy-kind-${kind}`} className="space-y-0.5">
                          <span className="block text-sm font-medium">{tsec.kind[kind]}</span>
                          <span className="block text-sm text-muted-foreground">{ts.kindHint[kind]}</span>
                        </label>
                      </div>
                    ))}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsSection>

          <SettingsSection title={ts.sections.paths}>
            {textareaField('ignorePaths', ts.ignorePaths, ts.ignorePathsHint)}
            {textareaField('disabledRules', ts.disabledRules, ts.disabledRulesHint)}
          </SettingsSection>

          <SettingsSection title={ts.sections.licences}>
            <FormField
              control={form.control}
              name="licenceMode"
              render={({ field }) => (
                <SettingRow label={ts.licenceMode} description={ts.licenceModeHint} htmlFor="policy-licenceMode" descriptionId="policy-licenceMode-hint">
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="policy-licenceMode" aria-describedby="policy-licenceMode-hint" className="w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MERGE_LICENCE_MODES.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {mode === 'report' ? ts.licenceModeReport : ts.licenceModeFail}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingRow>
              )}
            />
            {textareaField('licenceAllow', ts.licenceAllow, ts.licenceAllowHint)}
            {textareaField('licenceDeny', ts.licenceDeny, ts.licenceDenyHint)}
          </SettingsSection>

          <SettingsSection title={ts.sections.issues}>
            <FormField
              control={form.control}
              name="autoIssueSeverity"
              render={({ field }) => (
                <SettingRow label={ts.autoIssueSeverity} description={ts.autoIssueSeverityHint} htmlFor="policy-autoIssueSeverity" descriptionId="policy-autoIssueSeverity-hint">
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="policy-autoIssueSeverity" aria-describedby="policy-autoIssueSeverity-hint" className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={AUTO_ISSUE_OFF}>{ts.autoIssueSeverityOff}</SelectItem>
                      {severityOptions(THRESHOLD_SEVERITIES)}
                    </SelectContent>
                  </Select>
                </SettingRow>
              )}
            />
            <FormField
              control={form.control}
              name="autoIssueTeamId"
              render={({ field }) => (
                <SettingRow label={ts.autoIssueTeam} description={ts.autoIssueTeamHint} htmlFor="policy-autoIssueTeamId" descriptionId="policy-autoIssueTeamId-hint">
                  <Select
                    value={field.value === AUTO_ISSUE_REPOSITORY_TEAM ? REPOSITORY_TEAM : field.value}
                    onValueChange={(value) => field.onChange(value === REPOSITORY_TEAM ? AUTO_ISSUE_REPOSITORY_TEAM : value)}
                  >
                    <SelectTrigger id="policy-autoIssueTeamId" aria-describedby="policy-autoIssueTeamId-hint" className="w-56">
                      <SelectValue placeholder={ts.autoIssueTeamPlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={REPOSITORY_TEAM}>{ts.autoIssueTeamPlaceholder}</SelectItem>
                      {(teams.data ?? []).map((team) => (
                        <SelectItem key={team.id} value={team.id}>
                          {team.name} ({team.key})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingRow>
              )}
            />
          </SettingsSection>

          <SettingsSection title={ts.sections.sla} description={ts.slaDaysHint}>
            <div className="grid gap-4 sm:grid-cols-2">
              {SLA_SEVERITIES.map((severity) => (
                <FormField
                  key={severity}
                  control={form.control}
                  name={`sla.${severity}`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tsec.severity[severity]}</FormLabel>
                      <div className="flex items-center gap-2">
                        <FormControl>
                          <NumberInput
                            value={field.value}
                            onValueChange={field.onChange}
                            onBlur={field.onBlur}
                            name={field.name}
                            ref={field.ref}
                            min={1}
                            max={3650}
                            placeholder={ts.slaDaysPlaceholder}
                            className="w-32"
                          />
                        </FormControl>
                        <span className="text-sm text-muted-foreground">{ts.slaDaysUnit}</span>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </div>
          </SettingsSection>

          <SettingsSection title={ts.sections.storage}>
            {switchRow('storeSnippets', ts.storeSnippets, ts.storeSnippetsHint)}
          </SettingsSection>
        </fieldset>

        {canManage && (
          <FloatingSaveBar
            formId="weldmerge-security"
            dirty={form.formState.isDirty}
            saving={update.isPending}
            onCancel={() => form.reset()}
            saveLabel={ts.save}
            cancelLabel={ts.reset}
          />
        )}
      </form>
    </Form>
  );
}

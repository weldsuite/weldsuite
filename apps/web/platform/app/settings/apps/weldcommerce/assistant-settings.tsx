/**
 * "What I may do" for WeldCommerce: what a fixed rule does alone, what always
 * waits for a yes, and who gets the questions. Every choice is saved at once.
 */
import { toast } from 'sonner';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { COMMERCE_AREAS, COMMERCE_TASKS, type UpdateCommerceAssistantSettingsInput } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useAskableMembers } from '@/components/accounting/questions/ask-question-dialog';
import { AssistantPeopleCard, AssistantSettingsCard } from '@/components/app-assistant/settings-card';
import { useCommerceAssistantSettings, useUpdateCommerceAssistantSettings } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { errorMessage, fill } from '@/app/weldcommerce/lib/text';

const DAYS = [0, 1, 2, 3, 5, 7];

export function AssistantSettings() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.settings;
  const permissions = usePermissionsMaybe();
  const canRead = permissions?.can('commerce_settings:read') ?? false;
  const canEdit = permissions?.can('commerce_settings:update') ?? false;
  const query = useCommerceAssistantSettings(canRead);
  const update = useUpdateCommerceAssistantSettings();
  const members = useAskableMembers(canRead);

  if (!canRead) return null;
  if (query.isError && !query.data) return <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  const settings = query.data;
  if (!settings) return <div className="h-48 animate-pulse rounded-2xl bg-muted" aria-hidden="true" />;

  const save = (patch: UpdateCommerceAssistantSettingsInput) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(errorMessage(error, copy.saveFailed)),
    });
  const overLimit = settings.limits.overLimit;

  return (
    <div className="max-w-3xl space-y-6">
      <AssistantSettingsCard
        title={copy.title}
        description={copy.description}
        labels={{ justDoIt: copy.justDoIt, askMe: copy.askMe, alwaysTitle: copy.alwaysTitle, asksEveryTime: copy.asksEveryTime }}
        canEdit={canEdit}
        onModeChange={(key, mode) => save({ tasks: { [key]: mode } })}
        tasks={COMMERCE_TASKS.map((key) => ({
          key,
          title: copy.tasks[key].title,
          hint: fill(copy.tasks[key].hint, { percent: overLimit }),
          mode: settings.tasks[key],
          extra:
            key === 'goodCustomers' && canEdit ? (
              <label className="flex items-center gap-2 pt-1 text-[13px]">
                {copy.limit}
                <Input
                  key={overLimit}
                  type="number"
                  min={0}
                  max={50}
                  inputMode="numeric"
                  defaultValue={overLimit}
                  className="h-8 w-20"
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (event.target.value !== '' && value >= 0 && value <= 50 && value !== overLimit) save({ limits: { overLimit: value } });
                  }}
                />
              </label>
            ) : undefined,
        }))}
        always={(['money', 'price', 'live'] as const).map((key) => ({ key, ...copy.always[key] }))}
      />
      <AssistantPeopleCard
        title={copy.whoTitle}
        areas={COMMERCE_AREAS.map((key) => ({ key, label: copy.areas[key] }))}
        people={settings.people}
        members={members.map((member) => ({ value: member.userId, label: member.name }))}
        placeholder={copy.everyone}
        searchPlaceholder={copy.searchPeople}
        canEdit={canEdit}
        onPeopleChange={(key, ids) => save({ people: { [key]: ids } })}
        fallback={{
          label: copy.fallback,
          value: settings.fallbackDays,
          options: [...new Set([...DAYS, settings.fallbackDays])]
            .sort((a, b) => a - b)
            .map((value) => ({ value, label: value === 0 ? copy.sameDay : plural(value, copy.days, getLocale()) })),
          onChange: (value) => save({ fallbackDays: value }),
        }}
      />
    </div>
  );
}

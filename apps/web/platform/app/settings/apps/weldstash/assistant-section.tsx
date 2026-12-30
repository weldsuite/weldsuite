/** "What I may do": the assistant's rules, what always needs a person, and who gets the questions. */
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import type { StashArea, StashTask, UpdateStashAssistantSettingsInput } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { useAskableMembers } from '@/components/accounting/questions/ask-question-dialog';
import { AssistantPeopleCard, AssistantSettingsCard } from '@/components/app-assistant/settings-card';
import { fill } from '@/components/weldagent/visuals/fill';
import { useStashAssistantSettings, useUpdateStashAssistantSettings } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useStashFormat } from '@/app/weldstash/assistant/format';

/** The days after which a question goes to everyone; 0 is at once. */
const FALLBACK_DAYS = [0, 1, 2, 3, 5, 7];
const TASKS: StashTask[] = ['smallCounts', 'oldestFirst'];
const AREAS: StashArea[] = ['stock', 'buying', 'shipping'];

export function AssistantSection() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.settings;
  const format = useStashFormat();
  const { can } = usePermissions();
  const canEdit = can('inventory:manage');
  const query = useStashAssistantSettings();
  const update = useUpdateStashAssistantSettings();
  const members = useAskableMembers(true);

  if (!query.data) {
    if (query.isError) return <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={() => void query.refetch()} />;
    return <SectionCardSkeleton />;
  }
  const settings = query.data;
  const save = (patch: UpdateStashAssistantSettingsInput) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(copy.saveFailed, { description: error.message }),
    });
  const amount = format.money(settings.limits.countValue, settings.currency);
  const days = FALLBACK_DAYS.includes(settings.fallbackDays) ? FALLBACK_DAYS : [...FALLBACK_DAYS, settings.fallbackDays].sort((a, b) => a - b);

  return (
    <div className="space-y-4">
      <AssistantSettingsCard
        title={copy.title}
        description={copy.description}
        canEdit={canEdit}
        labels={{ justDoIt: copy.justDoIt, askMe: copy.askMe, alwaysTitle: copy.alwaysTitle, asksEveryTime: copy.asksEveryTime }}
        tasks={TASKS.map((key) => ({
          key,
          title: copy.tasks[key].title,
          hint: fill(copy.tasks[key].hint, { amount }),
          mode: settings.tasks[key],
          extra:
            key === 'smallCounts' ? (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                {copy.limit}
                <Input
                  // Remounts with the saved value.
                  key={settings.limits.countValue}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1000}
                  step="any"
                  disabled={!canEdit}
                  defaultValue={settings.limits.countValue}
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (event.target.value === '' || !(value >= 0 && value <= 1000) || value === settings.limits.countValue) return;
                    save({ limits: { countValue: value } });
                  }}
                  className="h-8 w-24"
                />
                {settings.currency}
              </label>
            ) : undefined,
        }))}
        onModeChange={(key, mode) => save({ tasks: { [key as StashTask]: mode } })}
        always={[
          { key: 'order', ...copy.always.order },
          { key: 'writeOff', title: fill(copy.always.writeOff.title, { amount }), hint: copy.always.writeOff.hint },
          { key: 'cancel', title: copy.always.cancel.title },
        ]}
      />
      <AssistantPeopleCard
        title={copy.peopleTitle}
        areas={AREAS.map((key) => ({ key, label: copy.areas[key] }))}
        people={settings.people}
        members={members.map((member) => ({ value: member.userId, label: member.name }))}
        placeholder={copy.everyone}
        searchPlaceholder={copy.pickPeople}
        canEdit={canEdit}
        onPeopleChange={(key, ids) => save({ people: { [key as StashArea]: ids } })}
        fallback={{
          label: copy.fallback,
          value: settings.fallbackDays,
          options: days.map((count) => ({ value: count, label: count === 0 ? copy.fallbackSame : format.plural(count, copy.fallbackDays) })),
          onChange: (value) => save({ fallbackDays: value }),
        }}
      />
    </div>
  );
}

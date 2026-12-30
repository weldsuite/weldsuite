/**
 * "What I may do" (Settings → Entities → (entity) → WeldBooks, edition feature
 * `books-assistant`): what is booked without asking, what always asks, what
 * the assistant was taught, and who gets which question. Every choice is saved
 * as it is made.
 */
import { useId, useMemo } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { AppIcon } from '@/components/app-icon';
import { useAskableMembers } from '@/components/accounting/questions/ask-question-dialog';
import { useDeleteReconciliationRule, useReconciliationRules } from '@/hooks/queries/use-accounting-queries';
import { useAssistantSettings, useUpdateAssistantSettings } from '@/hooks/queries/use-weldbooks-assistant-queries';
import { isSepaBatchesAvailable } from '@/hooks/queries/use-weldbooks-receipts-queries';
import type { AssistantArea, AssistantSettings, AssistantSettingsPatch, AssistantTask } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { fill } from '../../today/question-model';

const TASKS = ['matchDocuments', 'applyRules', 'transfers', 'taxPayments'] as const satisfies readonly AssistantTask[];
/** What a person always decides; shown so the list is complete, never as a choice. */
const ALWAYS_ASKS = ['payBills', 'fileVat'] as const;
const AREAS = ['sales', 'purchases', 'bank'] as const satisfies readonly AssistantArea[];
const FALLBACK_DAYS = [0, 1, 2, 3, 5, 7, 14] as const;
const TWO_PEOPLE_FROM = [500, 1000, 2500, 5000, 10_000] as const;
const KEEP_AT_LEAST = [1000, 2500, 5000, 10_000, 25_000, 50_000] as const;
/** A select has no empty value. */
const NO_AMOUNT = 'none';

function errorText(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

function TaughtRules({ canForget }: Readonly<{ canForget: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.settings;
  const { data } = useReconciliationRules();
  const forget = useDeleteReconciliationRule();
  const rules = data?.data ?? [];
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{copy.taught}</h3>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.taughtEmpty}</p>
      ) : (
        <ul className="divide-y border-y">
          {rules.map((rule) => (
            <li key={rule.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm">{rule.name}</p>
                <p className="text-xs text-muted-foreground">{plural(rule.matchCount, copy.taughtUsed, getLocale())}</p>
              </div>
              {canForget ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={forget.isPending}
                  aria-label={fill(copy.forgetLabel, { name: rule.name })}
                  onClick={() =>
                    forget.mutate(rule.id, {
                      onSuccess: () => toast.success(copy.forgotten),
                      onError: (error) => toast.error(copy.forgetFailed, { description: errorText(error) }),
                    })
                  }
                >
                  {copy.forget}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function People({
  settings,
  canEdit,
  save,
}: Readonly<{ settings: AssistantSettings; canEdit: boolean; save: (patch: AssistantSettingsPatch) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.settings;
  const members = useAskableMembers(true);
  const fallbackId = useId();
  const options = useMemo(() => members.map((member) => ({ value: member.userId, label: member.name })), [members]);
  // A number set through the API that is not in the list still shows.
  const days = [...new Set([...FALLBACK_DAYS, settings.fallbackDays])].sort((a, b) => a - b);
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h3 className="text-sm font-medium">{copy.whoTitle}</h3>
        <p className="text-xs text-muted-foreground">{copy.whoDescription}</p>
      </div>
      {AREAS.map((area) => (
        <div key={area} className="grid items-center gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <span className="text-sm">{copy.areas[area]}</span>
          <MultiSelect
            aria-label={copy.areas[area]}
            options={options}
            value={settings.people[area]}
            placeholder={copy.everyone}
            searchPlaceholder={copy.pickPeople}
            disabled={!canEdit}
            onChange={(people) => save({ people: { [area]: people } })}
          />
        </div>
      ))}
      <div className="grid items-center gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <Label htmlFor={fallbackId} className="font-normal">
          {copy.fallback}
        </Label>
        <Select value={String(settings.fallbackDays)} disabled={!canEdit} onValueChange={(value) => save({ fallbackDays: Number(value) })}>
          <SelectTrigger id={fallbackId} className="sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {days.map((count) => (
              <SelectItem key={count} value={String(count)}>
                {count === 0 ? copy.sameDay : plural(count, copy.days, getLocale())}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}

/** One amount of the entity, picked from a few; one set through the API that is not among them still shows. */
function AmountSelect({
  label,
  hint,
  none,
  choices,
  value,
  disabled,
  onChange,
}: Readonly<{
  label: string;
  hint: string;
  /** What `null` means. */
  none: string;
  choices: readonly number[];
  value: number | null;
  disabled: boolean;
  onChange: (value: number | null) => void;
}>) {
  const id = useId();
  const { formatMoney } = useWeldbooksFormat();
  const amounts = [...new Set([...choices, ...(value === null ? [] : [value])])].sort((a, b) => a - b);
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      </div>
      <Select
        value={value === null ? NO_AMOUNT : String(value)}
        disabled={disabled}
        onValueChange={(next) => onChange(next === NO_AMOUNT ? null : Number(next))}
      >
        <SelectTrigger id={id} aria-describedby={`${id}-hint`} className="sm:w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_AMOUNT}>{none}</SelectItem>
          {amounts.map((amount) => (
            <SelectItem key={amount} value={String(amount)}>
              {formatMoney(amount)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Amounts({
  settings,
  canEdit,
  save,
}: Readonly<{ settings: AssistantSettings; canEdit: boolean; save: (patch: AssistantSettingsPatch) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.settings.amounts;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{copy.title}</h3>
      {isSepaBatchesAvailable() ? (
        <AmountSelect
          label={copy.twoPeople}
          hint={copy.twoPeopleHint}
          none={copy.never}
          choices={TWO_PEOPLE_FROM}
          value={settings.twoPeopleFrom}
          disabled={!canEdit}
          onChange={(twoPeopleFrom) => save({ twoPeopleFrom })}
        />
      ) : null}
      <AmountSelect
        label={copy.keep}
        hint={copy.keepHint}
        none={copy.noMinimum}
        choices={KEEP_AT_LEAST}
        value={settings.keepAtLeast}
        disabled={!canEdit}
        onChange={(keepAtLeast) => save({ keepAtLeast })}
      />
    </section>
  );
}

function AssistantForm({ settings, vatPayments }: Readonly<{ settings: AssistantSettings; vatPayments: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.settings;
  const canEdit = useCan('accounts:update');
  const canForget = useCan('banking:delete');
  const update = useUpdateAssistantSettings();
  const save = (patch: AssistantSettingsPatch) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(copy.saveFailed, { description: errorText(error) }),
    });
  const modes = [
    { value: 'auto', label: copy.auto },
    { value: 'ask', label: copy.ask },
  ] as const;

  return (
    <CardContent className="space-y-6">
      <ul className="divide-y border-y">
        {TASKS.filter((task) => task !== 'taxPayments' || vatPayments).map((task) => (
          <li key={task} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-sm font-medium">{copy.tasks[task].title}</p>
              <p className="text-xs text-muted-foreground">{copy.tasks[task].hint}</p>
            </div>
            {canEdit ? (
              <SegmentedControl
                ariaLabel={copy.tasks[task].title}
                options={modes}
                value={settings.tasks[task]}
                onChange={(mode) => save({ tasks: { [task]: mode } })}
              />
            ) : (
              <span className="text-sm text-muted-foreground">{copy[settings.tasks[task]]}</span>
            )}
          </li>
        ))}
        {ALWAYS_ASKS.map((task) => (
          <li key={task} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-sm font-medium">{copy.tasks[task].title}</p>
              <p className="text-xs text-muted-foreground">{copy.tasks[task].hint}</p>
            </div>
            <span className="text-sm text-muted-foreground">{copy.always}</span>
          </li>
        ))}
      </ul>
      <TaughtRules canForget={canForget} />
      <Amounts settings={settings} canEdit={canEdit} save={save} />
      <People settings={settings} canEdit={canEdit} save={save} />
    </CardContent>
  );
}

/** `vatPayments`: whether this country's tax payments are recognised (the Netherlands). */
export function AssistantCard({ vatPayments }: Readonly<{ vatPayments: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.settings;
  const query = useAssistantSettings();
  let body;
  if (query.data) {
    body = <AssistantForm settings={query.data} vatPayments={vatPayments} />;
  } else if (query.isError) {
    body = (
      <CardContent>
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </CardContent>
    );
  } else {
    body = (
      <CardContent>
        <InlineSpinner />
      </CardContent>
    );
  }
  return (
    <Card data-testid="assistant-settings-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-5" />
          </span>
          {copy.title}
        </CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      {body}
    </Card>
  );
}

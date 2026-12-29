/**
 * The Dutch small-business scheme of one entity (Settings → Entities →
 * (entity) → WeldBooks): when it starts and ends, its turnover limit, and how
 * far the calendar year's turnover is.
 */

import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Progress } from '@weldsuite/ui/components/progress';
import { Switch } from '@weldsuite/ui/components/switch';
import { useKorStatus, useUpdateKor } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { KorPatch, KorStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

interface Draft {
  enabled: boolean;
  startDate: string;
  endDate: string;
  limit: string;
}

const toDraft = (kor: KorStatus): Draft => ({
  enabled: kor.enabled,
  startDate: kor.startDate ?? '',
  endDate: kor.endDate ?? '',
  limit: kor.turnoverLimit === null ? '' : String(kor.turnoverLimit),
});

type Problem = 'startMissing' | 'endBeforeStart' | 'limitInvalid';

/** What stops the settings from being saved, or null. */
export function korProblem(draft: Draft): Problem | null {
  if (draft.enabled && !draft.startDate) return 'startMissing';
  if (draft.startDate && draft.endDate && draft.endDate < draft.startDate) return 'endBeforeStart';
  const limit = draft.limit.trim() ? Number(draft.limit) : null;
  if (limit !== null && (Number.isNaN(limit) || limit <= 0)) return 'limitInvalid';
  return null;
}

/** The bar's colour when the turnover is close to the limit or over it. */
const LEVEL_COLOR: Record<KorStatus['level'], string | undefined> = {
  ok: undefined,
  near: 'bg-amber-500',
  over: 'bg-destructive',
};

/** The year's turnover against the limit, and what to do when it is close or passed. */
function KorTurnover({ kor }: Readonly<{ kor: KorStatus }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.kor;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const labelId = useId();
  const amount = copy.turnoverOf.replace('{turnover}', formatMoney(kor.turnover, 'EUR')).replace('{limit}', formatMoney(kor.limit, 'EUR'));
  const share = Math.min(100, Math.max(0, (kor.turnover / kor.limit) * 100));
  return (
    <div className="space-y-2" data-testid="kor-turnover">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span id={labelId} className="font-medium">
          {copy.turnoverTitle.replace('{year}', String(kor.year))}
        </span>
        <span className="tabular-nums">{amount}</span>
      </div>
      <Progress
        value={share}
        aria-labelledby={labelId}
        getValueLabel={() => amount}
        indicatorClassName={LEVEL_COLOR[kor.level]}
      />
      <p className="text-xs text-muted-foreground">{copy.turnoverHint}</p>
      {kor.active && kor.level === 'near' ? <InfoBanner variant="warning">{copy.near}</InfoBanner> : null}
      {kor.active && kor.level === 'over' ? (
        <InfoBanner variant="danger" title={copy.overTitle}>
          {kor.crossedBy
            ? copy.over
                .replace('{number}', kor.crossedBy.invoiceNumber ?? '')
                .replaceAll('{date}', formatDate(kor.crossedBy.issueDate))
            : null}
        </InfoBanner>
      ) : null}
    </div>
  );
}

function KorForm({ kor }: Readonly<{ kor: KorStatus }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.kor;
  const { formatMoney } = useWeldbooksFormat();
  const canEdit = useCan('accounts:update');
  const save = useUpdateKor();
  const [draft, setDraft] = useState<Draft>(() => toDraft(kor));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(kor));
  const problem = korProblem(draft);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (problem || !dirty) return;
    const patch: KorPatch = {
      enabled: draft.enabled,
      startDate: draft.startDate || null,
      endDate: draft.endDate || null,
      turnoverLimit: draft.limit.trim() ? Number(draft.limit) : null,
    };
    save.mutate(patch, {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(copy.saveFailed, { description: error instanceof Error ? error.message : undefined }),
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="kor-enabled">{copy.enable}</Label>
          <Switch id="kor-enabled" checked={draft.enabled} disabled={!canEdit} onCheckedChange={(enabled) => set({ enabled })} />
        </div>
        {draft.enabled ? (
          <fieldset className="grid gap-4 sm:grid-cols-2" disabled={!canEdit}>
            <div className="space-y-1.5">
              <Label htmlFor="kor-start">{copy.startDate}</Label>
              <Input id="kor-start" type="date" aria-describedby="kor-start-hint" value={draft.startDate} onChange={(event) => set({ startDate: event.target.value })} />
              <p id="kor-start-hint" className="text-xs text-muted-foreground">{copy.startHint}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kor-end">{copy.endDate}</Label>
              <Input id="kor-end" type="date" aria-describedby="kor-end-hint" min={draft.startDate || undefined} value={draft.endDate} onChange={(event) => set({ endDate: event.target.value })} />
              <p id="kor-end-hint" className="text-xs text-muted-foreground">{copy.endHint}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kor-limit">{copy.limit}</Label>
              <Input
                id="kor-limit"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                placeholder={String(kor.defaultLimit)}
                aria-describedby="kor-limit-hint"
                value={draft.limit}
                onChange={(event) => set({ limit: event.target.value })}
              />
              <p id="kor-limit-hint" className="text-xs text-muted-foreground">
                {copy.limitHint.replace('{amount}', formatMoney(kor.defaultLimit, 'EUR'))}
              </p>
            </div>
          </fieldset>
        ) : null}
        <KorTurnover kor={kor} />
        {problem && dirty ? <InfoBanner variant="warning">{copy.problems[problem]}</InfoBanner> : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!dirty || problem !== null || save.isPending}>
              {save.isPending ? copy.saving : copy.save}
            </Button>
            {dirty ? (
              <Button type="button" variant="ghost" onClick={() => setDraft(toDraft(kor))}>
                {copy.discard}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </form>
  );
}

function KorBody() {
  const { t } = useI18n();
  const query = useKorStatus();
  if (query.isError) {
    return (
      <CardContent>
        <ErrorState message={t.weldbooksNl.kor.loadFailed} onRetry={() => void query.refetch()} />
      </CardContent>
    );
  }
  // After a save the server's answer replaces the form's starting point.
  if (query.data) return <KorForm key={JSON.stringify(toDraft(query.data))} kor={query.data} />;
  return (
    <CardContent>
      <InlineSpinner />
    </CardContent>
  );
}

export function KorCard() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.kor;
  return (
    <Card data-testid="kor-settings-card">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <KorBody />
    </Card>
  );
}

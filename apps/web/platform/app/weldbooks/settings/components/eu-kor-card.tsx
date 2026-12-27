/**
 * The small-business scheme in other EU countries (EU-KOR) of one entity
 * (Settings → Entities → (entity) → WeldBooks): the countries it is used in,
 * each with its own limit, and the year's turnover in the whole EU.
 */

import { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { Progress } from '@weldsuite/ui/components/progress';
import { LEVEL_COLOR } from '@/app/weldbooks/vat/components/quarter-report';
import { useEuKorStatus, useUpdateEuKor } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { EuKorStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { EU_MEMBER_STATES } from '@/lib/weldbooks/contact-id-labels';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

interface Draft {
  startDate: string;
  endDate: string;
  countries: { country: string; limit: string }[];
}

const toDraft = (scheme: EuKorStatus): Draft => ({
  startDate: scheme.startDate ?? '',
  endDate: scheme.endDate ?? '',
  countries: scheme.countries
    .filter((row) => row.exempt)
    .map((row) => ({ country: row.country, limit: row.limit === null ? '' : String(row.limit) })),
});

type Problem = 'startMissing' | 'countryMissing' | 'endBeforeStart' | 'limitInvalid';

/** What stops the settings from being saved, or null. */
export function euKorProblem(draft: Draft): Problem | null {
  if (!draft.startDate && (draft.endDate || draft.countries.length > 0)) return 'startMissing';
  if (draft.startDate && draft.countries.length === 0) return 'countryMissing';
  if (draft.endDate && draft.endDate < draft.startDate) return 'endBeforeStart';
  const invalid = draft.countries.some(({ limit }) => limit.trim() && (Number.isNaN(Number(limit)) || Number(limit) <= 0));
  return invalid ? 'limitInvalid' : null;
}

/** The year's turnover in the whole EU against its limit, and the countries that are close to theirs. */
function EuKorTurnover({ scheme, limit: euLimit }: Readonly<{ scheme: EuKorStatus; limit: number }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const countryLabel = useCountryLabel();
  const labelId = useId();
  const amountOf = (turnover: number, limit: number | null) =>
    limit === null
      ? formatMoney(turnover, 'EUR')
      : copy.turnoverOf.replace('{turnover}', formatMoney(turnover, 'EUR')).replace('{limit}', formatMoney(limit, 'EUR'));
  const total = amountOf(scheme.turnover, euLimit);
  const pressing = scheme.countries.filter((row) => row.level !== 'ok');
  return (
    <div className="space-y-2" data-testid="eu-kor-turnover">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span id={labelId} className="font-medium">
          {copy.turnoverTitle.replace('{year}', String(scheme.year))}
        </span>
        <span className="tabular-nums">{total}</span>
      </div>
      <Progress
        value={Math.min(100, Math.max(0, (scheme.turnover / euLimit) * 100))}
        aria-labelledby={labelId}
        getValueLabel={() => total}
        indicatorClassName={LEVEL_COLOR[scheme.level]}
      />
      <ul className="divide-y divide-border text-sm">
        {scheme.countries.map((row) => (
          <li key={row.country} className="flex justify-between gap-4 py-1.5">
            <span>{countryLabel(row.country)}</span>
            <span className="tabular-nums">{amountOf(row.turnover, row.limit)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{copy.turnoverHint}</p>
      {scheme.level === 'near' ? <InfoBanner variant="warning">{copy.near}</InfoBanner> : null}
      {scheme.level === 'over' ? (
        <InfoBanner variant="danger" title={copy.overTitle}>
          {copy.over
            .replace('{number}', scheme.crossedBy?.invoiceNumber ?? '')
            .replace('{date}', scheme.crossedBy ? formatDate(scheme.crossedBy.issueDate) : '')}
        </InfoBanner>
      ) : null}
      {pressing.map((row) => (
        <InfoBanner key={row.country} variant={row.level === 'over' ? 'danger' : 'warning'}>
          {(row.level === 'over' ? copy.countryOver : copy.countryNear).replaceAll('{country}', countryLabel(row.country))}
        </InfoBanner>
      ))}
      <Link href="/weldbooks/vat/eu-kor" className="inline-block text-sm font-medium underline underline-offset-2">
        {copy.statement.open}
      </Link>
    </div>
  );
}

interface CountriesProps {
  rows: Draft['countries'];
  onChange: (rows: Draft['countries']) => void;
}

/** The countries the scheme is used in, each with the limit it has there. */
function EuKorCountries({ rows, onChange }: Readonly<CountriesProps>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor;
  const countryLabel = useCountryLabel();
  const id = useId();
  const options = EU_MEMBER_STATES.filter((code) => code !== 'NL' && !rows.some((row) => row.country === code))
    .map((code) => ({ code, name: countryLabel(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={row.country} className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`${id}-${row.country}`} className="min-w-32 flex-1">
              {copy.countryLimit.replace('{country}', countryLabel(row.country))}
            </Label>
            <Input
              id={`${id}-${row.country}`}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              className="w-40"
              aria-describedby={`${id}-hint`}
              value={row.limit}
              onChange={(event) => onChange(rows.with(index, { ...row, limit: event.target.value }))}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={copy.removeCountry.replace('{country}', countryLabel(row.country))}
              onClick={() => onChange(rows.filter((other) => other !== row))}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <div className="space-y-1.5 sm:w-64">
        <Label htmlFor={`${id}-add`}>{copy.addCountry}</Label>
        <NativeSelect
          id={`${id}-add`}
          value=""
          onChange={(event) => onChange([...rows, { country: event.target.value, limit: '' }])}
        >
          <option value="" disabled>
            {copy.chooseCountry}
          </option>
          {options.map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{copy.limitHint}</p>
    </div>
  );
}

function EuKorForm({ scheme }: Readonly<{ scheme: EuKorStatus }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor;
  const canEdit = useCan('accounts:update');
  const save = useUpdateEuKor();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => toDraft(scheme));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(scheme));
  const problem = euKorProblem(draft);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (problem || !dirty) return;
    save.mutate(
      {
        startDate: draft.startDate || null,
        endDate: draft.endDate || null,
        countries: draft.countries.map(({ country, limit }) => ({ country, limit: limit.trim() ? Number(limit) : null })),
      },
      {
        onSuccess: () => toast.success(copy.saved),
        onError: (error) => toast.error(copy.saveFailed, { description: error instanceof Error ? error.message : undefined }),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <CardContent className="space-y-5">
        <fieldset className="space-y-4" disabled={!canEdit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-start`}>{copy.startDate}</Label>
              <Input id={`${id}-start`} type="date" value={draft.startDate} onChange={(event) => set({ startDate: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-end`}>{copy.endDate}</Label>
              <Input
                id={`${id}-end`}
                type="date"
                min={draft.startDate || undefined}
                aria-describedby={`${id}-end-hint`}
                value={draft.endDate}
                onChange={(event) => set({ endDate: event.target.value })}
              />
              <p id={`${id}-end-hint`} className="text-xs text-muted-foreground">{copy.endHint}</p>
            </div>
          </div>
          <EuKorCountries rows={draft.countries} onChange={(countries) => set({ countries })} />
        </fieldset>
        {scheme.startDate && scheme.limit !== null ? <EuKorTurnover scheme={scheme} limit={scheme.limit} /> : null}
        {problem && dirty ? <InfoBanner variant="warning">{copy.problems[problem]}</InfoBanner> : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!dirty || problem !== null || save.isPending}>
              {save.isPending ? t.weldbooksNl.kor.saving : t.weldbooksNl.kor.save}
            </Button>
            {dirty ? (
              <Button type="button" variant="ghost" onClick={() => setDraft(toDraft(scheme))}>
                {t.weldbooksNl.kor.discard}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </form>
  );
}

function EuKorBody() {
  const { t } = useI18n();
  const query = useEuKorStatus();
  if (query.isError) {
    return (
      <CardContent>
        <ErrorState message={t.weldbooksNl.euKor.loadFailed} onRetry={() => void query.refetch()} />
      </CardContent>
    );
  }
  // After a save the server's answer replaces the form's starting point.
  if (query.data) return <EuKorForm key={JSON.stringify(toDraft(query.data))} scheme={query.data} />;
  return (
    <CardContent>
      <InlineSpinner />
    </CardContent>
  );
}

export function EuKorCard() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor;
  return (
    <Card data-testid="eu-kor-settings-card">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <EuKorBody />
    </Card>
  );
}

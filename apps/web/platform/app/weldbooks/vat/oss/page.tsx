/**
 * The quarterly One-Stop Shop (OSS) return: sales to consumers in other EU
 * countries with the VAT of their country, ready to copy into the tax
 * authority's form, and how close those sales are to the EU threshold.
 */

import { useId, useState } from 'react';
import { ArrowLeft, Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import { Progress } from '@weldsuite/ui/components/progress';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';
import { useMarkOssFiled, useOssReturn, useOssStatus } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { OssReturn, OssStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { ossReturnText, quarterOf } from '@/lib/weldbooks/oss';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

/** The current quarter and the three years a return can still be corrected in. */
const QUARTERS_LISTED = 13;

const LEVEL_COLOR: Record<OssStatus['level'], string | undefined> = {
  ok: undefined,
  near: 'bg-amber-500',
  over: 'bg-destructive',
};

const CELL = 'px-3 py-2 text-left align-top font-normal';
const AMOUNT = 'px-3 py-2 text-right align-top tabular-nums';
const HEAD = 'font-medium';

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

function RegisterLink({ entityId }: Readonly<{ entityId: string }>) {
  const { t } = useI18n();
  return (
    <Link href={`/settings/legal-entities/${entityId}`} className="font-medium underline underline-offset-2">
      {t.weldbooksNl.oss.register}
    </Link>
  );
}

/** The year's sales to consumers in other EU countries against the threshold; it no longer matters once registered. */
function OssThreshold({ oss }: Readonly<{ oss: OssStatus }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { formatMoney } = useWeldbooksFormat();
  const labelId = useId();
  const amount = copy.thresholdOf
    .replace('{turnover}', formatMoney(oss.turnover, 'EUR'))
    .replace('{limit}', formatMoney(oss.limit, 'EUR'));
  const overBefore = oss.previousTurnover > oss.limit && oss.turnover <= oss.limit;
  return (
    <section className="max-w-2xl space-y-2" data-testid="oss-threshold">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <h2 id={labelId} className="font-medium">
          {copy.thresholdTitle.replace('{year}', String(oss.year))}
        </h2>
        <span className="tabular-nums">{amount}</span>
      </div>
      <Progress
        value={Math.min(100, Math.max(0, (oss.turnover / oss.limit) * 100))}
        aria-labelledby={labelId}
        getValueLabel={() => amount}
        indicatorClassName={LEVEL_COLOR[oss.level]}
      />
      <p className="text-xs text-muted-foreground">{copy.thresholdHint}</p>
      {oss.level === 'near' ? <InfoBanner variant="warning">{copy.near}</InfoBanner> : null}
      {oss.level === 'over' ? (
        <InfoBanner variant="danger">
          {overBefore ? `${copy.overPrevious} ` : null}
          {copy.over} <RegisterLink entityId={oss.entityId} />
        </InfoBanner>
      ) : null}
    </section>
  );
}

/** A table that scrolls sideways on a narrow screen, with the keyboard too. */
function ReportTable({ labelId, children }: Readonly<{ labelId: string; children: React.ReactNode }>) {
  return (
    <div role="region" aria-labelledby={labelId} tabIndex={0} className="overflow-x-auto rounded-md border border-border">
      <table aria-labelledby={labelId} className="w-full min-w-[34rem] text-sm">
        {children}
      </table>
    </div>
  );
}

function OssLines({ data, labelId }: Readonly<{ data: OssReturn; labelId: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const countryLabel = useCountryLabel();
  const { formatMoney, formatNumber } = useWeldbooksFormat();
  if (data.lines.length === 0) return <p className="text-sm text-muted-foreground">{copy.empty}</p>;
  return (
    <ReportTable labelId={labelId}>
      <thead className="border-b border-border bg-muted/40 text-muted-foreground">
        <tr>
          <th scope="col" className={cn(CELL, HEAD)}>{copy.columns.country}</th>
          <th scope="col" className={cn(CELL, HEAD)}>{copy.columns.supply}</th>
          <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.columns.rate}</th>
          <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.columns.taxable}</th>
          <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.columns.tax}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {data.lines.map((line) => (
          <tr key={`${line.country}-${line.supply}-${line.rate}`}>
            <th scope="row" className={CELL}>{countryLabel(line.country)}</th>
            <td className={CELL}>{copy.supply[line.supply]}</td>
            <td className={AMOUNT}>{formatNumber(line.rate)}%</td>
            <td className={AMOUNT}>{formatMoney(line.taxable, data.currency)}</td>
            <td className={AMOUNT}>{formatMoney(line.tax, data.currency)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t border-border font-medium">
        <tr>
          <th scope="row" colSpan={3} className="px-3 py-2 text-left font-medium">{copy.total}</th>
          <td className={AMOUNT}>{formatMoney(data.totals.taxable, data.currency)}</td>
          <td className={AMOUNT}>{formatMoney(data.totals.tax, data.currency)}</td>
        </tr>
      </tfoot>
    </ReportTable>
  );
}

/** What the quarter changes about earlier ones: the return asks for it apart. */
function OssCorrections({ data }: Readonly<{ data: OssReturn }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const countryLabel = useCountryLabel();
  const { formatMoney } = useWeldbooksFormat();
  const labelId = useId();
  if (data.corrections.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 id={labelId} className="text-sm font-semibold">{copy.corrections}</h2>
      <p className="text-sm text-muted-foreground">{copy.correctionsHint}</p>
      <ReportTable labelId={labelId}>
        <thead className="border-b border-border bg-muted/40 text-muted-foreground">
          <tr>
            <th scope="col" className={cn(CELL, HEAD)}>{copy.correctionQuarter}</th>
            <th scope="col" className={cn(CELL, HEAD)}>{copy.columns.country}</th>
            <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.columns.taxable}</th>
            <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.correctionTax}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.corrections.map((row) => (
            <tr key={`${row.year}-${row.quarter}-${row.country}`}>
              <th scope="row" className={CELL}>
                {copy.quarterName.replace('{quarter}', String(row.quarter)).replace('{year}', String(row.year))}
              </th>
              <td className={CELL}>{countryLabel(row.country)}</td>
              <td className={AMOUNT}>{formatMoney(row.taxable, data.currency)}</td>
              <td className={AMOUNT}>{formatMoney(row.tax, data.currency)}</td>
            </tr>
          ))}
        </tbody>
      </ReportTable>
    </section>
  );
}

function OssReport({ data, today }: Readonly<{ data: OssReturn; today: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { formatDate, formatMoney } = useWeldbooksFormat();
  const canFile = useCan('reports:update');
  const mark = useMarkOssFiled();
  const labelId = useId();
  const hasFigures = data.lines.length > 0 || data.corrections.length > 0;

  const copyFigures = async () => {
    const text = ossReturnText(data, {
      columns: Object.values(copy.columns),
      supply: copy.supply,
      corrections: copy.corrections,
      correctionColumns: [copy.correctionQuarter, copy.columns.country, copy.columns.taxable, copy.correctionTax],
    });
    try {
      await navigator.clipboard.writeText(text);
      toast.success(copy.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  };

  const setFiled = (filed: boolean) =>
    mark.mutate(
      { year: data.year, quarter: data.quarter, filed },
      {
        onSuccess: () => toast.success(filed ? copy.markedFiled : copy.markedOpen),
        onError: (error) => toast.error(copy.markFailed, { description: errorText(error) }),
      },
    );

  return (
    <div className="space-y-6">
      {data.registered ? (
        <InfoBanner variant={data.filed ? 'success' : 'info'}>
          {data.filed ? copy.filed : copy.due.replace('{date}', formatDate(data.dueDate))}
        </InfoBanner>
      ) : (
        <InfoBanner variant="info" title={copy.notRegisteredTitle}>
          {copy.notRegistered} <RegisterLink entityId={data.entityId} />
        </InfoBanner>
      )}
      {data.missingInvoices.length > 0 ? (
        <InfoBanner variant="warning">
          {copy.missing.replace('{numbers}', data.missingInvoices.map((invoice) => invoice.invoiceNumber ?? invoice.id).join(', '))}
        </InfoBanner>
      ) : null}
      {data.foreignCurrencies.length > 0 ? (
        <InfoBanner variant="warning">{copy.foreign.replace('{currencies}', data.foreignCurrencies.join(', '))}</InfoBanner>
      ) : null}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={labelId} className="text-sm font-semibold">
            {copy.quarterName.replace('{quarter}', String(data.quarter)).replace('{year}', String(data.year))}
          </h2>
          <div className="flex flex-wrap gap-2">
            {hasFigures ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void copyFigures()}>
                <Copy className="h-4 w-4" aria-hidden />
                {copy.copy}
              </Button>
            ) : null}
            {canFile && data.registered && data.periodEnd < today ? (
              <Button type="button" variant="outline" size="sm" disabled={mark.isPending} onClick={() => setFiled(!data.filed)}>
                {data.filed ? null : <Check className="h-4 w-4" aria-hidden />}
                {data.filed ? copy.markOpen : copy.markFiled}
              </Button>
            ) : null}
          </div>
        </div>
        <OssLines data={data} labelId={labelId} />
      </section>
      <OssCorrections data={data} />
      {data.corrections.length > 0 ? (
        <p className="flex justify-between gap-4 text-sm font-semibold">
          <span>{copy.toPay}</span>
          <span className="tabular-nums">{formatMoney(data.totals.tax + data.correctionTax, data.currency)}</span>
        </p>
      ) : null}
    </div>
  );
}

export default function OssReturnPage() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { today } = useWeldbooksFormat();
  const day = today();
  const [back, setBack] = useState(1);
  const { year, quarter } = quarterOf(day, back);
  const report = useOssReturn(year, quarter);
  const status = useOssStatus();
  const selectId = useId();

  const body = () => {
    if (report.isError) {
      return (
        <InfoBanner variant="danger" title={copy.loadFailed}>
          {errorText(report.error)}
        </InfoBanner>
      );
    }
    return report.data ? <OssReport data={report.data} today={day} /> : <WeldbooksListSkeleton />;
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-4 sm:px-6">
        <Link href="/weldbooks/vat" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {copy.back}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-lg font-semibold">{copy.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{copy.description}</p>
          </div>
          <div className="w-full space-y-1.5 sm:w-56">
            <Label htmlFor={selectId}>{copy.quarter}</Label>
            <NativeSelect id={selectId} value={back} onChange={(event) => setBack(Number(event.target.value))}>
              {Array.from({ length: QUARTERS_LISTED }, (_, index) => {
                const option = quarterOf(day, index);
                return (
                  <option key={index} value={index}>
                    {copy.quarterName.replace('{quarter}', String(option.quarter)).replace('{year}', String(option.year))}
                  </option>
                );
              })}
            </NativeSelect>
          </div>
        </div>
        {body()}
        {status.data?.available && !status.data.registered ? <OssThreshold oss={status.data} /> : null}
      </div>
    </div>
  );
}

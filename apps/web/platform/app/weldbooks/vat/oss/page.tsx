/**
 * The quarterly One-Stop Shop (OSS) return: sales to consumers in other EU
 * countries with the VAT of their country, ready to copy into the tax
 * authority's form, and how close those sales are to the EU threshold.
 */

import { useId } from 'react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Progress } from '@weldsuite/ui/components/progress';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';
import { useMarkOssFiled, useOssReturn, useOssStatus } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { OssReturn, OssStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { ossReturnText, type Quarter } from '@/lib/weldbooks/oss';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import {
  AMOUNT,
  CELL,
  DueBanner,
  errorText,
  HEAD,
  LEVEL_COLOR,
  QuarterReportPage,
  ReportHeading,
  ReportTable,
  useQuarterName,
} from '../components/quarter-report';

function RegisterLink({ entityId }: Readonly<{ entityId: string }>) {
  const { t } = useI18n();
  return (
    <Link href={`/settings/legal-entities/${entityId}`} className="font-medium underline underline-offset-2">
      {t.weldbooksNl.oss.register}
    </Link>
  );
}

/** The year's sales to consumers in other EU countries against the threshold; it no longer matters once registered. */
function OssThreshold({ oss, limit }: Readonly<{ oss: OssStatus; limit: number }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { formatMoney } = useWeldbooksFormat();
  const labelId = useId();
  const amount = copy.thresholdOf
    .replace('{turnover}', formatMoney(oss.turnover, 'EUR'))
    .replace('{limit}', formatMoney(limit, 'EUR'));
  const overBefore = oss.previousTurnover > limit && oss.turnover <= limit;
  return (
    <section className="max-w-2xl space-y-2" data-testid="oss-threshold">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <h2 id={labelId} className="font-medium">
          {copy.thresholdTitle.replace('{year}', String(oss.year))}
        </h2>
        <span className="tabular-nums">{amount}</span>
      </div>
      <Progress
        value={Math.min(100, Math.max(0, (oss.turnover / limit) * 100))}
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
  const quarterName = useQuarterName();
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
                {quarterName(row)}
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

function OssReport({ data }: Readonly<{ data: OssReturn }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { formatMoney } = useWeldbooksFormat();
  const mark = useMarkOssFiled();
  const labelId = useId();
  const hasFigures = data.lines.length > 0 || data.corrections.length > 0;
  const text = () =>
    ossReturnText(data, {
      columns: Object.values(copy.columns),
      supply: copy.supply,
      corrections: copy.corrections,
      correctionColumns: [copy.correctionQuarter, copy.columns.country, copy.columns.taxable, copy.correctionTax],
    });

  return (
    <div className="space-y-6">
      {data.registered ? (
        <DueBanner report={data} dueText={copy.due} />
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
        <ReportHeading id={labelId} report={data} text={hasFigures ? text() : null} isMarking={mark.isPending} onMark={mark.mutate} />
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

function OssQuarter({ year, quarter }: Readonly<Quarter>) {
  const { t } = useI18n();
  const report = useOssReturn(year, quarter);
  if (report.isError) {
    return (
      <InfoBanner variant="danger" title={t.weldbooksNl.oss.loadFailed}>
        {errorText(report.error)}
      </InfoBanner>
    );
  }
  return report.data ? <OssReport data={report.data} /> : <WeldbooksListSkeleton />;
}

export default function OssReturnPage() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const status = useOssStatus();
  return (
    <QuarterReportPage title={copy.title} description={copy.description}>
      {(quarter) => (
        <>
          <OssQuarter {...quarter} />
          {status.data?.available && !status.data.registered && status.data.limit !== null ? <OssThreshold oss={status.data} limit={status.data.limit} /> : null}
        </>
      )}
    </QuarterReportPage>
  );
}

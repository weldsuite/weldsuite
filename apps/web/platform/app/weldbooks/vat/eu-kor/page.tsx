/**
 * The quarterly turnover statement of the small-business scheme in other EU
 * countries (EU-KOR): what was sold per country, ready to copy into the tax
 * authority's form.
 */

import { useId } from 'react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';
import { useEuKorStatement, useMarkEuKorFiled } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { EuKorStatement } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { euKorStatementText } from '@/lib/weldbooks/eu-kor';
import type { Quarter } from '@/lib/weldbooks/oss';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { AMOUNT, CELL, DueBanner, errorText, HEAD, QuarterReportPage, ReportHeading, ReportTable } from '../components/quarter-report';

function Statement({ data }: Readonly<{ data: EuKorStatement }>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor;
  const countryLabel = useCountryLabel();
  const { formatMoney } = useWeldbooksFormat();
  const mark = useMarkEuKorFiled();
  const labelId = useId();
  return (
    <div className="space-y-6">
      {data.registered ? (
        <DueBanner report={data} dueText={copy.statement.due} />
      ) : (
        <InfoBanner variant="info" title={copy.statement.notInTitle}>
          {copy.statement.notIn}{' '}
          <Link href={`/settings/entities/${data.entityId}`} className="font-medium underline underline-offset-2">
            {copy.statement.settings}
          </Link>
        </InfoBanner>
      )}
      {data.foreignCurrencies.length > 0 ? (
        <InfoBanner variant="warning">{copy.statement.foreign.replace('{currencies}', data.foreignCurrencies.join(', '))}</InfoBanner>
      ) : null}
      <section className="space-y-2">
        <ReportHeading
          id={labelId}
          report={data}
          text={euKorStatementText(data, [copy.statement.country, copy.statement.turnover])}
          isMarking={mark.isPending}
          onMark={mark.mutate}
        />
        <ReportTable labelId={labelId}>
          <thead className="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th scope="col" className={cn(CELL, HEAD)}>{copy.statement.country}</th>
              <th scope="col" className={cn(AMOUNT, HEAD)}>{copy.statement.turnover}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.lines.map((line) => (
              <tr key={line.country}>
                <th scope="row" className={CELL}>{countryLabel(line.country)}</th>
                <td className={AMOUNT}>{formatMoney(line.turnover, data.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border font-medium">
            <tr>
              <th scope="row" className="px-3 py-2 text-left font-medium">{t.weldbooksNl.oss.total}</th>
              <td className={AMOUNT}>{formatMoney(data.total, data.currency)}</td>
            </tr>
          </tfoot>
        </ReportTable>
        <p className="text-sm text-muted-foreground">{copy.statement.hint}</p>
      </section>
    </div>
  );
}

function StatementQuarter({ year, quarter }: Readonly<Quarter>) {
  const { t } = useI18n();
  const report = useEuKorStatement(year, quarter);
  if (report.isError) {
    return (
      <InfoBanner variant="danger" title={t.weldbooksNl.euKor.statement.loadFailed}>
        {errorText(report.error)}
      </InfoBanner>
    );
  }
  return report.data ? <Statement data={report.data} /> : <WeldbooksListSkeleton />;
}

export default function EuKorStatementPage() {
  const { t } = useI18n();
  const copy = t.weldbooksNl.euKor.statement;
  return (
    <QuarterReportPage title={copy.title} description={copy.description}>
      {(quarter) => <StatementQuarter {...quarter} />}
    </QuarterReportPage>
  );
}

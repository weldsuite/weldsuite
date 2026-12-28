/**
 * The campaign report: counters and rates, opens and clicks per hour, the
 * links, the receiving domains and the recipients. While mail is going out
 * the report polls (only while the person is active, `useIdleAwareRefetchInterval`);
 * once the campaign is not live the poll stops and the realtime events keep it current.
 */

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, Ban, CheckCheck, Eye, MailX, MousePointerClick, Send, UserMinus } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { BoundCampaignReportSkeleton } from '@/app/weldbound/skeletons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { boundKeys, useBoundCampaign, useBoundCampaignReport } from '@/hooks/queries/use-bound-queries';
import { useReachFormat } from '@/lib/reach/format';
import { Link, useParams } from '@/lib/router';
import { CampaignStatusBadge, isLiveCampaign } from '../campaigns/status-badge';
import { RecipientsTable } from './recipients-table';
import { reportRates } from './rates';
import { TimelineChart } from './timeline-chart';

const POLL_MS = 15_000;

function Section({ id, title, children }: Readonly<{ id: string; title: string; children: React.ReactNode }>) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function WeldBoundCampaignReportPage() {
  const t = useTranslations();
  const format = useReachFormat();
  const { campaignId } = useParams<{ campaignId: string }>();
  const canRead = useCan('bound_campaigns:read');
  const campaignQuery = useBoundCampaign(campaignId);
  const campaign = campaignQuery.data;

  const refetchMs = useIdleAwareRefetchInterval(boundKeys.campaignReport(campaignId ?? ''), POLL_MS, { active: isLiveCampaign(campaign?.status) });
  const reportQuery = useBoundCampaignReport(campaignId, refetchMs);
  const report = reportQuery.data;

  // The status (sending to sent) is not in the report: when the live report changes, look at the campaign again.
  const queryClient = useQueryClient();
  const live = isLiveCampaign(campaign?.status);
  useEffect(() => {
    if (live && report && campaignId) void queryClient.invalidateQueries({ queryKey: boundKeys.campaign(campaignId), exact: true });
  }, [live, report, campaignId, queryClient]);

  useBreadcrumbs([
    { label: t('weldbound.title'), href: '/weldbound' },
    { label: t('weldbound.nav.campaigns'), href: '/weldbound/campaigns' },
    { label: campaign?.name ?? t('weldbound.pages.campaignReport') },
  ]);

  if (!canRead) return <InfoBanner variant="neutral" className="m-6">{t('weldbound.noAccess')}</InfoBanner>;
  if (campaignQuery.isLoading || reportQuery.isLoading) return <BoundCampaignReportSkeleton />;
  if (campaignQuery.isError || !campaign) {
    return (
      <div className="p-6">
        <ErrorState message={t('weldbound.campaigns.loadOneFailed')} onRetry={() => void campaignQuery.refetch()} />
      </div>
    );
  }
  if (reportQuery.isError || !report) {
    return (
      <div className="p-6">
        <ErrorState message={t('weldbound.report.failed')} onRetry={() => void reportQuery.refetch()} />
      </div>
    );
  }

  const { counters } = report;
  const rates = reportRates(counters);
  const pct = format.percent;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1280px] space-y-8 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="truncate text-2xl font-semibold">{campaign.name}</h1>
              <CampaignStatusBadge status={campaign.status} />
            </div>
            <p className="truncate text-sm text-muted-foreground">{campaign.subject}</p>
            {live && <p className="text-xs text-muted-foreground" role="status">{t('weldbound.report.live')}</p>}
          </div>
          <Button asChild variant="outline">
            <Link href={`/weldbound/campaigns/${campaign.id}`}>
              <ArrowUpRight aria-hidden />
              {t('weldbound.report.manage')}
            </Link>
          </Button>
        </div>

        {campaign.status === 'paused' && (
          <InfoBanner variant="warning">
            {campaign.pauseReason ? t('weldbound.campaigns.statusPanel.pausedBecause', { reason: campaign.pauseReason }) : t('weldbound.campaigns.statusPanel.pausedPlain')}
          </InfoBanner>
        )}

        <KpiGrid>
          <KpiCard label={t('weldbound.report.kpi.recipients')} icon={Send} value={format.number(counters.recipientsTotal)} hint={t('weldbound.report.kpi.skipped', { count: format.number(counters.skippedCount) })} />
          <KpiCard label={t('weldbound.report.kpi.delivered')} icon={CheckCheck} value={format.number(counters.deliveredCount)} hint={t('weldbound.report.kpi.rate', { rate: pct(rates.delivery) })} />
          <KpiCard label={t('weldbound.report.kpi.opened')} icon={Eye} value={format.number(counters.openedCount)} hint={t('weldbound.report.kpi.rate', { rate: pct(rates.open) })} />
          <KpiCard label={t('weldbound.report.kpi.clicked')} icon={MousePointerClick} value={format.number(counters.clickedCount)} hint={`${t('weldbound.report.kpi.rate', { rate: pct(rates.click) })} · ${t('weldbound.report.kpi.automatedClicks', { count: format.number(counters.machineClickTotal) })}`} />
          <KpiCard label={t('weldbound.report.kpi.unsubscribed')} icon={UserMinus} value={format.number(counters.unsubscribedCount)} hint={t('weldbound.report.kpi.rate', { rate: pct(rates.unsubscribe) })} />
          <KpiCard label={t('weldbound.report.kpi.complained')} icon={AlertTriangle} tone={counters.complainedCount > 0 ? 'danger' : 'default'} value={format.number(counters.complainedCount)} hint={t('weldbound.report.kpi.rate', { rate: pct(rates.complaint) })} />
          <KpiCard label={t('weldbound.report.kpi.bounced')} icon={MailX} tone={rates.bounce > 0.05 ? 'warning' : 'default'} value={format.number(counters.bouncedCount)} hint={t('weldbound.report.kpi.bounceHint', { rate: pct(rates.bounce), soft: format.number(counters.softBouncedCount) })} />
          <KpiCard label={t('weldbound.report.kpi.failed')} icon={Ban} value={format.number(counters.failedCount)} />
        </KpiGrid>

        <Section id="weldbound-timeline-title" title={t('weldbound.report.timeline.title')}>
          {report.timeline.length === 0 ? <EmptyText>{t('weldbound.report.timeline.empty')}</EmptyText> : <TimelineChart timeline={report.timeline} />}
        </Section>

        <div className="grid gap-8 lg:grid-cols-2">
          <Section id="weldbound-links-title" title={t('weldbound.report.links.title')}>
            {report.links.length === 0 ? (
              <EmptyText>{t('weldbound.report.links.empty')}</EmptyText>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('weldbound.report.links.url')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.links.total')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.links.unique')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.links.map((link) => (
                      <TableRow key={link.idx}>
                        <TableCell className="max-w-72 truncate">
                          <a href={link.url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline" title={link.url}>
                            {link.url}
                          </a>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(link.clickTotal)}</TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(link.clickUnique)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>

          <Section id="weldbound-domains-title" title={t('weldbound.report.domains.title')}>
            {report.domains.length === 0 ? (
              <EmptyText>{t('weldbound.report.domains.empty')}</EmptyText>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('weldbound.report.domains.domain')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.domains.delivered')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.domains.bounced')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.domains.opened')}</TableHead>
                      <TableHead className="text-right">{t('weldbound.report.domains.clicked')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.domains.map((entry) => (
                      <TableRow key={entry.domain}>
                        <TableCell className="font-medium">{entry.domain}</TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(entry.delivered)}</TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(entry.bounced)}</TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(entry.opened)}</TableCell>
                        <TableCell className="text-right tabular-nums">{format.number(entry.clicked)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>
        </div>

        <RecipientsTable campaignId={campaign.id} />
      </div>
    </div>
  );
}

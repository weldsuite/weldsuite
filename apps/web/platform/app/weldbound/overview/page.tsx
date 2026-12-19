import { CalendarClock, FileText, Mail, Send, Users } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import type { BoundCampaignStatus } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { BoundOverviewSkeleton } from '@/app/weldbound/skeletons';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useBoundOverview } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { BoundSettingsLink } from '../components/settings-link';
import { fill, useBoundFormat } from '../lib/format';

const STATUS_TONES: Record<BoundCampaignStatus, SoftTone> = {
  draft: 'neutral',
  scheduled: 'warning',
  sending: 'warning',
  paused: 'warning',
  sent: 'success',
  cancelled: 'neutral',
  failed: 'danger',
};

/**
 * WeldBound overview: subscribers per topic, campaigns by status, the last 30
 * days and the latest campaigns. A workspace with no contacts and no campaigns
 * sees the first-run steps instead.
 */
export default function WeldBoundOverviewPage() {
  const { t } = useI18n();
  const to = t.weldbound.overview;
  const format = useBoundFormat();
  const canRead = useCan('bound_campaigns:read');
  const canCreateCampaign = useCan('bound_campaigns:create');
  const canCreateContact = useCan('bound_contacts:create');
  const overview = useBoundOverview();

  if (!canRead) {
    return <EmptyState icon={Mail} title={t.weldbound.noAccess} className="h-full" />;
  }
  if (overview.isPending) return <BoundOverviewSkeleton />;
  if (overview.isError) {
    return <ErrorState message={to.loadFailed} onRetry={() => void overview.refetch()} />;
  }

  const data = overview.data;
  const totalSubscribed = data.subscribedByTopic.reduce((sum, topic) => sum + topic.count, 0);
  const totalCampaigns =
    data.campaigns.draft + data.campaigns.scheduled + data.campaigns.sending + data.campaigns.sent;
  const firstRun = totalSubscribed === 0 && totalCampaigns === 0 && data.recentCampaigns.length === 0;
  const maxCount = Math.max(1, ...data.subscribedByTopic.map((topic) => topic.count));

  const newCampaign = canCreateCampaign ? (
    <Button asChild size="sm">
      <Link to="/weldbound/campaigns/new">{to.campaigns.new}</Link>
    </Button>
  ) : undefined;

  if (firstRun) {
    return (
      <DashboardPage title={t.weldbound.pages.overview} description={to.description}>
        <SectionCard title={to.setup.title} description={to.setup.description} contentClassName="space-y-5">
          <ol className="space-y-4">
            <li className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{to.setup.senderTitle}</p>
                <p className="text-sm text-muted-foreground">{to.setup.senderDescription}</p>
              </div>
              <BoundSettingsLink tab="general">{to.setup.openSettings}</BoundSettingsLink>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{to.setup.topicsTitle}</p>
                <p className="text-sm text-muted-foreground">{to.setup.topicsDescription}</p>
              </div>
              <BoundSettingsLink tab="topics">{to.setup.openSettings}</BoundSettingsLink>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{to.setup.contactsTitle}</p>
                <p className="text-sm text-muted-foreground">{to.setup.contactsDescription}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canCreateContact && (
                  <>
                    <Button asChild variant="outline" size="sm">
                      <Link to="/weldbound/contacts">{to.setup.addContacts}</Link>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link to="/weldbound/imports/new">{to.setup.importContacts}</Link>
                    </Button>
                  </>
                )}
              </div>
            </li>
          </ol>
        </SectionCard>
      </DashboardPage>
    );
  }

  const tiles = [
    { key: 'draft', label: to.campaigns.draft, value: data.campaigns.draft, icon: FileText },
    { key: 'scheduled', label: to.campaigns.scheduled, value: data.campaigns.scheduled, icon: CalendarClock },
    { key: 'sending', label: to.campaigns.sending, value: data.campaigns.sending, icon: Send },
    { key: 'sent', label: to.campaigns.sent, value: data.campaigns.sent, icon: Mail },
  ] as const;

  const last30 = [
    { key: 'sent', label: to.last30.sent, value: data.last30Days.sent },
    { key: 'delivered', label: to.last30.delivered, value: data.last30Days.delivered },
    { key: 'opened', label: to.last30.opened, value: data.last30Days.opened },
    { key: 'clicked', label: to.last30.clicked, value: data.last30Days.clicked },
    { key: 'unsubscribed', label: to.last30.unsubscribed, value: data.last30Days.unsubscribed },
    { key: 'complained', label: to.last30.complained, value: data.last30Days.complained },
  ] as const;

  return (
    <DashboardPage title={t.weldbound.pages.overview} description={to.description} actions={newCampaign}>
      <KpiGrid>
        {tiles.map((tile) => (
          <Link key={tile.key} to="/weldbound/campaigns" className="block rounded-xl">
            <KpiCard interactive label={tile.label} value={format.number(tile.value)} icon={tile.icon} />
          </Link>
        ))}
      </KpiGrid>

      <section aria-labelledby="bound-last-30" className="space-y-3">
        <h2 id="bound-last-30" className="text-base font-semibold">
          {to.last30.title}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {last30.map((tile) => (
            <KpiCard
              key={tile.key}
              label={tile.label}
              value={format.number(tile.value)}
              tone={tile.key === 'complained' && tile.value > 0 ? 'danger' : 'default'}
            />
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title={to.subscribers.title}
          description={to.subscribers.description}
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/weldbound/contacts">
                <Users className="mr-1.5 h-4 w-4" />
                {t.weldbound.nav.contacts}
              </Link>
            </Button>
          }
          contentClassName="space-y-4"
        >
          {data.subscribedByTopic.length === 0 ? (
            <p className="text-sm text-muted-foreground">{to.subscribers.empty}</p>
          ) : (
            <ul className="space-y-3">
              {data.subscribedByTopic.map((topic) => (
                <li key={topic.topicId} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium">{topic.name}</span>
                    <span className="tabular-nums text-muted-foreground">{format.number(topic.count)}</span>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-primary/15"
                    role="img"
                    aria-label={`${topic.name}: ${format.number(topic.count)}`}
                  >
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(topic.count / maxCount) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">{fill(to.subscribers.total, { count: format.number(totalSubscribed) })}</p>
        </SectionCard>

        <SectionCard
          title={to.recent.title}
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/weldbound/campaigns">{to.campaigns.viewAll}</Link>
            </Button>
          }
        >
          {data.recentCampaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">{to.recent.empty}</p>
          ) : (
            <ul className="divide-y">
              {data.recentCampaigns.map((campaign) => (
                <li key={campaign.id}>
                  <Link
                    to="/weldbound/campaigns/$campaignId"
                    params={{ campaignId: campaign.id }}
                    className="flex items-center justify-between gap-3 rounded-md py-3 transition-colors hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{campaign.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {campaign.subject || to.recent.noSubject}
                        {campaign.recipientsTotal > 0 &&
                          ` · ${fill(to.recent.recipients, { count: format.number(campaign.recipientsTotal) })}`}
                      </span>
                    </span>
                    <SoftBadge tone={STATUS_TONES[campaign.status]}>{to.statuses[campaign.status]}</SoftBadge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </DashboardPage>
  );
}

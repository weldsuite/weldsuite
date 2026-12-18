/**
 * "Product usage" on a WeldCRM company (ADR PANEL-017): the WeldPanel groups
 * that belong with it, linked by hand or matched on their type's WeldCRM
 * match property, each with its events and people over the last 30 days,
 * its recent activity and its most active people, linking into WeldPanel.
 *
 * The tab is only listed where WeldPanel is installed, the edition has
 * analytics and the member may read WeldPanel profiles (`useCompanyTabList`).
 */

import { Building2 } from 'lucide-react';
import type { PanelCrmCompanyGroupDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { panelGroupHref } from '@/components/objects/panel-group/panel-group-tabs';
import { panelPersonHref } from '@/components/objects/panel-person/panel-person-tabs';
import { useWeldPanelCrmCompanyActivity } from '@/hooks/queries/use-weldpanel-crm-links-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

const DAYS = 30;
const RECENT_EVENTS = 5;
const ACTIVE_MEMBERS = 5;

/** `$pageview` reads as its path; custom events by their name. */
function eventLabel(event: { name: string; path: string | null }): string {
  if (event.name === '$pageview') return event.path ?? event.name;
  return event.name.startsWith('$') ? event.name.slice(1) : event.name;
}

function GroupCard({ entry, showProject }: Readonly<{ entry: PanelCrmCompanyGroupDto; showProject: boolean }>) {
  const { t, language, format } = useI18n();
  const tu = t.crm.productUsage;
  const number = new Intl.NumberFormat(language);
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const { group } = entry;
  const name = group.name?.trim() || group.groupKey;
  const about = [entry.typeName, showProject ? entry.projectName : null, tu.source[entry.source]].filter(Boolean).join(' · ');

  return (
    <li className="space-y-3 rounded-lg border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium">{name}</h3>
          <p className="truncate text-xs text-muted-foreground">{about}</p>
        </div>
        <Link
          href={panelGroupHref(entry.projectId, group.groupType, group.groupKey)}
          className="shrink-0 text-xs font-medium underline underline-offset-4"
        >
          {tu.openInWeldPanel}
        </Link>
      </div>

      <p className="text-xs text-muted-foreground">
        {[
          format(tu.events, { count: number.format(entry.eventCount) }),
          format(tu.members, { count: number.format(entry.memberCount) }),
          group.lastSeen ? format(tu.lastSeen, { date: day.format(new Date(group.lastSeen)) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>

      <div className="grid gap-3 @md:grid-cols-2">
        <section>
          <h4 className="mb-1 text-xs font-medium text-muted-foreground">{tu.recentEvents}</h4>
          {entry.recentEvents.length === 0 ? (
            <p className="text-xs text-muted-foreground">{tu.noEvents}</p>
          ) : (
            <ul className="space-y-1">
              {entry.recentEvents.slice(0, RECENT_EVENTS).map((event) => (
                <li key={event.eventId} className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate">{eventLabel(event)}</span>
                  <span className="shrink-0 text-muted-foreground">{day.format(new Date(event.ts))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {entry.members.length > 0 && (
          <section>
            <h4 className="mb-1 text-xs font-medium text-muted-foreground">{tu.activeMembers}</h4>
            <ul className="space-y-1">
              {entry.members.slice(0, ACTIVE_MEMBERS).map((member) => (
                <li key={member.distinctId} className="flex items-baseline justify-between gap-2 text-xs">
                  <Link href={panelPersonHref(entry.projectId, member.distinctId)} className="min-w-0 truncate underline underline-offset-4">
                    {member.distinctId}
                  </Link>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{number.format(member.eventCount)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </li>
  );
}

export function CompanyUsageTab({ companyId }: Readonly<{ companyId: string }>) {
  const { t, format } = useI18n();
  const tu = t.crm.productUsage;
  const query = useWeldPanelCrmCompanyActivity(companyId, DAYS);

  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={tu.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return <InlineSpinner />;
  const { groups, days } = query.data;
  if (groups.length === 0) {
    return (
      <div className="p-4">
        <EmptyState icon={Building2} title={tu.empty} description={tu.emptyHint} />
      </div>
    );
  }
  const projects = new Set(groups.map((entry) => entry.projectId));
  return (
    <div className="@container space-y-3 p-4">
      <p className="text-sm text-muted-foreground">{format(tu.description, { days })}</p>
      <ul className="space-y-3">
        {groups.map((entry) => (
          <GroupCard key={`${entry.projectId}:${entry.group.groupType}:${entry.group.groupKey}`} entry={entry} showProject={projects.size > 1} />
        ))}
      </ul>
    </div>
  );
}

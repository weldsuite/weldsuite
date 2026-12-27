/**
 * "Product usage" on a WeldCRM person (ADR PANEL-017): how the WeldPanel
 * users that belong with this person used the product over the last 26 weeks:
 * a square per day, when they were first and last seen, their most viewed
 * pages and most used events, and their latest visits with the recordings.
 *
 * The tab is only listed where WeldPanel's data can be shown
 * (`useProductUsageAccess`).
 */

import { useMemo } from 'react';
import { ChartLine } from 'lucide-react';
import type { PanelCrmPersonUsageProfileDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { plural } from '@weldsuite/i18n/plural';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FieldGrid } from '@weldsuite/ui/components/field-grid';
import { Heatmap } from '@weldsuite/ui/components/heatmap';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { panelPersonHref } from '@/components/objects/panel-person/panel-person-tabs';
import { formatDuration } from '@/app/weldpanel/lib/format';
import { useWeldPanelCrmPersonUsage } from '@/hooks/queries/use-weldpanel-crm-links-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { usageGrid } from './usage-grid';
import { recordingHref } from './visits';

const LATEST_VISITS = 10;
/** Monday, Wednesday and Friday, as on a contribution chart. */
const NAMED_WEEKDAYS = [0, 2, 4];

function CountList({ title, empty, items }: Readonly<{ title: string; empty: string; items: { name: string; count: number }[] }>) {
  const { language } = useI18n();
  const number = new Intl.NumberFormat(language);
  return (
    <section>
      <h4 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.name} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 truncate" title={item.name}>
                {item.name}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{number.format(item.count)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ProfileCard({ entry, showProject }: Readonly<{ entry: PanelCrmPersonUsageProfileDto; showProject: boolean }>) {
  const { t, language } = useI18n();
  const tu = t.crm.personUsage;
  const number = new Intl.NumberFormat(language);
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const moment = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const grid = useMemo(() => usageGrid(entry, language), [entry, language]);
  const { person } = entry;
  const name = person.name?.trim() || person.email || person.userId;
  const about = [showProject ? entry.projectName : null, t.crm.productUsage.source[entry.source]].filter(Boolean).join(' · ');

  return (
    <li className="space-y-4 rounded-lg border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium">{name}</h3>
          <p className="truncate text-xs text-muted-foreground">{about}</p>
        </div>
        <Link href={panelPersonHref(entry.projectId, person.userId)} className="shrink-0 text-xs font-medium underline underline-offset-4">
          {t.crm.productUsage.openInWeldPanel}
        </Link>
      </div>

      <Heatmap
        squares
        className="max-w-xl"
        caption={tu.eventsPerDay}
        rows={grid.rows}
        rowTicks={NAMED_WEEKDAYS}
        columns={grid.columns}
        columnTicks={grid.columnTicks}
        values={grid.values}
        max={grid.max}
        valueLabel={tu.events}
        formatValue={(value) => number.format(value)}
        cellTitle={grid.dayTitle}
        legend={{ less: tu.less, more: tu.more }}
      />

      <FieldGrid
        className="grid-cols-2 gap-y-3"
        fields={[
          { label: tu.firstSeen, value: day.format(new Date(person.firstSeen)) },
          { label: tu.lastSeen, value: moment.format(new Date(person.lastSeen)) },
          { label: tu.visits, value: number.format(entry.sessionCount) },
          { label: tu.events, value: number.format(entry.eventCount) },
        ]}
      />

      <div className="grid gap-3 @md:grid-cols-2">
        <CountList title={tu.topPages} empty={tu.noPages} items={entry.topPages.map((page) => ({ name: page.path, count: page.count }))} />
        <CountList title={tu.topEvents} empty={tu.noEvents} items={entry.topEvents} />
      </div>

      <section>
        <h4 className="mb-1 text-xs font-medium text-muted-foreground">{tu.latestVisits}</h4>
        {entry.visits.length === 0 ? (
          <p className="text-xs text-muted-foreground">{tu.noVisits}</p>
        ) : (
          <ul className="space-y-1">
            {entry.visits.slice(0, LATEST_VISITS).map((visit) => (
              <li key={visit.sessionId} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate">
                  {moment.format(new Date(visit.startedAt))}
                  <span className="text-muted-foreground">
                    {' · '}
                    {[plural(visit.pageviews, tu.pageCount, language), formatDuration(visit.durationSeconds)].join(' · ')}
                  </span>
                </span>
                {visit.hasRecording && (
                  <Link href={recordingHref(entry.projectId, visit.sessionId)} className="shrink-0 underline underline-offset-4">
                    {tu.watchRecording}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </li>
  );
}

export function PersonUsageTab({ personId }: Readonly<{ personId: string }>) {
  const { t } = useI18n();
  const tu = t.crm.personUsage;
  const query = useWeldPanelCrmPersonUsage(personId);

  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={tu.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return <InlineSpinner />;
  const { people } = query.data;
  if (people.length === 0) {
    return (
      <div className="p-4">
        <EmptyState icon={ChartLine} title={tu.empty} description={tu.emptyHint} />
      </div>
    );
  }
  const projects = new Set(people.map((entry) => entry.projectId));
  return (
    <div className="@container space-y-3 p-4">
      <p className="text-sm text-muted-foreground">{tu.description}</p>
      <ul className="space-y-3">
        {people.map((entry) => (
          <ProfileCard key={`${entry.projectId}:${entry.person.userId}`} entry={entry} showProject={projects.size > 1} />
        ))}
      </ul>
    </div>
  );
}

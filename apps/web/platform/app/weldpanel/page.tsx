import { useMemo, useState, type ReactNode } from 'react';
import { ChartSpline, Code, Filter, Pencil, Plus, PlayCircle } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import {
  PANEL_WEB_PANELS,
  type PanelBreakdownRow,
  type PanelChannel,
  type PanelFilter,
  type PanelFilterColumn,
  type PanelScreenSize,
  type PanelWebGoal,
  type PanelWebResult,
  type PanelWebSpec,
} from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';
import { RankedBars, RankedBarsColumnHeadings } from '@weldsuite/ui/components/ranked-bars';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { ToolbarSelect } from '@weldsuite/ui/components/toolbar-select';
import { CountryFlag } from '@/components/country-flag';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useWeldPanelLive, useWeldPanelWeb } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter, useSearchParams } from '@/lib/router';
import { AnalyticsPage } from './components/analytics-page';
import { CreateProjectDialog } from './components/create-project-dialog';
import { DeviceIcon } from './components/device-icon';
import { DASHBOARD_LIST_GRID, DashboardShell } from './components/dashboard-shell';
import { DateRangePicker } from './components/date-range-picker';
import { PanelDefinitionsProvider } from './components/definitions';
import { FilterBuilder } from './components/filter-builder';
import { InstallStatus } from './components/install-status';
import { QueryErrorState } from './components/query-error-state';
import { ReferrerIcon } from './components/referrer-icon';
import { GoalsDialog, GoalsTable, parseGoalsParam } from './components/results/web-goals';
import { WebChart, WebKpis } from './components/results/web-result';
import { browserTimezone, useDateRange } from './lib/date-range';
import { countryName, formatNumber } from './lib/format';
import { toggleColumnFilter } from './lib/filters';
import { searchHref } from './lib/links';
import { isAnalyticsUnavailable } from './lib/query-error';
import { useCurrentProject } from './lib/use-current-project';
import { PanelOverviewSkeleton } from './skeletons';

type PagesTab = 'top' | 'entry' | 'exit' | 'hostnames';
type SourcesTab = 'channels' | 'referrers' | 'utmSource' | 'utmMedium' | 'utmCampaign';
type LocationsTab = 'countries' | 'regions' | 'cities';
type DevicesTab = 'devices' | 'browsers' | 'operatingSystems' | 'screenSizes';

/** Which column a row of each list filters on; lists without one (channels, screen sizes) are not clickable. */
const SOURCE_COLUMN: Partial<Record<SourcesTab, PanelFilterColumn>> = {
  referrers: 'referrer_host',
  utmSource: 'utm_source',
  utmMedium: 'utm_medium',
  utmCampaign: 'utm_campaign',
};
const LOCATION_COLUMN: Record<LocationsTab, PanelFilterColumn> = { countries: 'country', regions: 'region', cities: 'city' };
const DEVICE_COLUMN: Partial<Record<DevicesTab, PanelFilterColumn>> = { devices: 'device_type', browsers: 'browser', operatingSystems: 'os' };

/** A row of a breakdown: the value a filter would use, what is shown, and its numbers. */
interface BreakdownRow {
  key: string;
  label: string;
  primary: number;
  secondary?: number;
}

function selectedValues(filters: readonly PanelFilter[], field: PanelFilterColumn | undefined): string[] {
  if (!field) return [];
  return filters.flatMap((f) => (f.source === 'column' && f.field === field && f.operator === 'eq' && typeof f.value === 'string' ? [f.value] : []));
}

/** `NL / Noord-Holland` → `Noord-Holland`: the region (or city) column value a row filters on. */
function placePart(value: string): string {
  const at = value.indexOf(' / ');
  return at === -1 ? value : value.slice(at + 3);
}

/** The country of a region or city row (`NL / Noord-Holland` is NL), for its flag. */
function countryPart(value: string): string {
  const at = value.indexOf(' / ');
  return at === -1 ? '' : value.slice(0, at);
}

type ToggleFilter = (field: PanelFilterColumn, value: string) => void;

/** A list's row click: toggles a filter on `field`. Lists without a column are not clickable. */
function filterPicker(onToggle: ToggleFilter, field: PanelFilterColumn | undefined, transform: (value: string) => string = (v) => v) {
  return field
    ? (value: string) => {
        if (value !== '') onToggle(field, transform(value));
      }
    : undefined;
}

function toBreakdownRows(rows: PanelBreakdownRow[] | undefined, label: (value: string) => string): BreakdownRow[] {
  return (rows ?? []).map((row) => ({ key: row.value, label: label(row.value), primary: row.visitors, secondary: row.events }));
}

/** Rows of a list that filters on a column, labelled for it: country names, device names, "Direct" for no referrer. */
function useColumnRows(): (rows: PanelBreakdownRow[] | undefined, field: PanelFilterColumn) => BreakdownRow[] {
  const { t, language } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const unknown = t.weldpanel.analytics.common.unknown;
  const labelFor = (field: PanelFilterColumn, value: string): string => {
    if (value === '') return field === 'referrer_host' ? to.sources.direct : unknown;
    if (field === 'country') return countryName(value, language);
    if (field === 'device_type' && (value === 'desktop' || value === 'mobile' || value === 'tablet')) return to.devices[value];
    return value;
  };
  return (rows, field) => toBreakdownRows(rows, (v) => labelFor(field, v));
}

function LiveVisitors({ projectId }: Readonly<{ projectId: string }>) {
  const { t, format } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const { data } = useWeldPanelLive(projectId);
  if (!data) return null;
  const online = data.visitors > 0;
  return (
    <Link href="/weldpanel/live" className="flex h-8 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted" title={to.liveHint}>
      <span className={online ? 'size-2 animate-pulse rounded-full bg-emerald-500' : 'size-2 rounded-full bg-muted-foreground/40'} aria-hidden />
      <span>{online ? format(to.live, { count: data.visitors }) : to.liveNone}</span>
    </Link>
  );
}

function GoalsSection({ goals, result, loading, onEdit }: Readonly<{ goals: PanelWebGoal[]; result: PanelWebResult | undefined; loading: boolean; onEdit: () => void }>) {
  const { t } = useI18n();
  const tx = t.weldpanel.explore.overview;
  const hasGoals = goals.length > 0;
  return (
    <ChartSection
      title={tx.goals.title}
      actions={
        <Button type="button" variant="outline" size="sm" className="h-7" onClick={onEdit}>
          {hasGoals ? <Pencil /> : <Plus />}
          {hasGoals ? tx.goals.edit : tx.goals.add}
        </Button>
      }
    >
      {loading && hasGoals ? <Skeleton className="h-24 w-full" /> : <GoalsTable goals={hasGoals ? result?.goals : undefined} />}
    </ChartSection>
  );
}

interface BreakdownSectionProps<T extends string> {
  /** The block's name, for the list's accessible name. */
  title: string;
  /** The lists the block switches between, picked in its title. */
  tabs: { value: T; label: string }[];
  tab: T;
  onTabChange: (tab: T) => void;
  rows: BreakdownRow[];
  loading: boolean;
  /** Over the numbers that size the bars, and over the second numbers when there are any. */
  primaryLabel: string;
  secondaryLabel?: string;
  /** Rows the page is filtered on are outlined. */
  selectedKeys: readonly string[];
  /** Clicking a row filters the page on it; absent for a list that cannot filter. */
  onSelect?: (key: string) => void;
  /** Under the list (the geolocation credit). */
  footer?: ReactNode;
  /** A logo in front of each row, from its key (the referrers' and UTM sources' site logos). */
  iconFor?: (key: string) => ReactNode;
}

/** One list of the overview: a picker of its lists as the title, the rows as ranked bars. */
function BreakdownSection<T extends string>({ title, tabs, tab, onTabChange, rows, loading, primaryLabel, secondaryLabel, selectedKeys, onSelect, footer, iconFor }: Readonly<BreakdownSectionProps<T>>) {
  const { t, language } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const items = rows.map((row) => ({
    key: row.key,
    label: row.label,
    value: row.primary,
    display: formatNumber(row.primary, language),
    secondary: row.secondary === undefined ? undefined : formatNumber(row.secondary, language),
    selected: selectedKeys.includes(row.key),
    icon: iconFor?.(row.key),
  }));
  const columns = { value: primaryLabel, secondary: secondaryLabel };
  return (
    <ChartSection
      title={<MetricPicker options={tabs} value={tab} onValueChange={onTabChange} />}
      actions={<RankedBarsColumnHeadings columns={columns} />}
    >
      <RankedBars
        items={items}
        columns={columns}
        hideHeadings
        loading={loading}
        emptyText={t.weldpanel.analytics.common.noData}
        onSelect={onSelect ? (item) => onSelect(item.key) : undefined}
        itemLabel={(item) => to.filterRow.replace('{value}', item.label)}
        label={title}
      />
      {footer}
    </ChartSection>
  );
}

/** What every list of the overview gets: the result, its own tab and the page's filters. */
interface ListProps<T extends string> {
  result: PanelWebResult | undefined;
  loading: boolean;
  tab: T;
  onTabChange: (tab: T) => void;
  filters: readonly PanelFilter[];
  onToggle: ToggleFilter;
}

function PagesSection({ result, loading, tab, onTabChange, filters, onToggle }: Readonly<ListProps<PagesTab>>) {
  const { t } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const unknown = t.weldpanel.analytics.common.unknown;
  const rows: BreakdownRow[] = useMemo(() => {
    if (!result) return [];
    if (tab === 'top') return result.topPages.map((r) => ({ key: r.value, label: r.value, primary: r.visitors, secondary: r.events }));
    if (tab === 'hostnames') return (result.hostnames ?? []).map((r) => ({ key: r.value, label: r.value || unknown, primary: r.visitors, secondary: r.events }));
    return result.entryExitPages
      .filter((r) => (tab === 'entry' ? r.entries > 0 : r.exits > 0))
      .sort((a, b) => (tab === 'entry' ? b.entries - a.entries : b.exits - a.exits))
      .map((r) => ({ key: r.value, label: r.value, primary: tab === 'entry' ? r.entries : r.exits }));
  }, [result, tab, unknown]);
  const column: PanelFilterColumn = tab === 'hostnames' ? 'host' : 'path';

  return (
    <BreakdownSection
      title={to.pages.title}
      tabs={[
        { value: 'top', label: to.pages.top },
        { value: 'entry', label: to.pages.entry },
        { value: 'exit', label: to.pages.exit },
        { value: 'hostnames', label: t.weldpanel.explore.overview.hostnames },
      ]}
      tab={tab}
      onTabChange={onTabChange}
      rows={rows}
      loading={loading}
      primaryLabel={{ top: to.columns.visitors, entry: to.pages.entries, exit: to.pages.exits, hostnames: to.columns.visitors }[tab]}
      secondaryLabel={tab === 'top' || tab === 'hostnames' ? to.columns.pageviews : undefined}
      selectedKeys={selectedValues(filters, column)}
      onSelect={filterPicker(onToggle, column)}
    />
  );
}

function SourcesSection({ result, loading, tab, onTabChange, filters, onToggle }: Readonly<ListProps<SourcesTab>>) {
  const { t } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const tx = t.weldpanel.explore.overview;
  const columnRows = useColumnRows();
  const channelLabel = (value: string) => (value in tx.channelNames ? tx.channelNames[value as PanelChannel] : value || t.weldpanel.analytics.common.unknown);
  const data = result ? { channels: result.channels ?? [], referrers: result.sources, utmSource: result.utmSources, utmMedium: result.utmMediums, utmCampaign: result.utmCampaigns }[tab] : undefined;
  const rows = tab === 'channels' ? toBreakdownRows(data, channelLabel) : columnRows(data, SOURCE_COLUMN[tab]!);
  const column = SOURCE_COLUMN[tab];
  // Sites get their logo; no referrer is a direct visit, no UTM source just an empty slot.
  let iconFor: ((key: string) => ReactNode) | undefined;
  if (tab === 'referrers') iconFor = (key) => <ReferrerIcon value={key} />;
  else if (tab === 'utmSource') iconFor = (key) => <ReferrerIcon value={key} blankWhenEmpty />;

  return (
    <BreakdownSection
      title={to.sources.title}
      tabs={[
        { value: 'referrers', label: to.sources.referrers },
        { value: 'channels', label: tx.channels },
        { value: 'utmSource', label: to.sources.utmSource },
        { value: 'utmMedium', label: to.sources.utmMedium },
        { value: 'utmCampaign', label: to.sources.utmCampaign },
      ]}
      tab={tab}
      onTabChange={onTabChange}
      rows={rows}
      loading={loading}
      primaryLabel={to.columns.visitors}
      secondaryLabel={to.columns.pageviews}
      selectedKeys={selectedValues(filters, column)}
      onSelect={filterPicker(onToggle, column)}
      iconFor={iconFor}
    />
  );
}

function LocationsSection({ result, loading, tab, onTabChange, filters, onToggle }: Readonly<ListProps<LocationsTab>>) {
  const { t } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const tx = t.weldpanel.explore.overview;
  const columnRows = useColumnRows();
  const data = result ? { countries: result.countries, regions: result.regions ?? [], cities: result.cities ?? [] }[tab] : undefined;
  const rows = tab === 'countries' ? columnRows(data, 'country') : toBreakdownRows(data, (v) => v || t.weldpanel.analytics.common.unknown);
  const column = LOCATION_COLUMN[tab];
  // Region and city rows read `NL / Noord-Holland` but filter on the part after the country.
  const selectedKeys = tab === 'countries' ? selectedValues(filters, 'country') : rows.filter((r) => selectedValues(filters, column).includes(placePart(r.key))).map((r) => r.key);
  // Each row gets its country's flag: a region or city that of the country before its name.
  const flagFor = (key: string) => <CountryFlag code={tab === 'countries' ? key : countryPart(key)} />;

  return (
    <BreakdownSection
      title={tx.locations}
      tabs={[
        { value: 'countries', label: tx.countries },
        { value: 'regions', label: tx.regions },
        { value: 'cities', label: tx.cities },
      ]}
      tab={tab}
      onTabChange={onTabChange}
      rows={rows}
      loading={loading}
      primaryLabel={to.columns.visitors}
      secondaryLabel={to.columns.pageviews}
      selectedKeys={selectedKeys}
      onSelect={filterPicker(onToggle, column, tab === 'countries' ? undefined : placePart)}
      iconFor={flagFor}
      footer={
        // The server places visitors with DB-IP's free City Lite database (CC BY 4.0), which asks for this link.
        <p className="mt-3 text-xs text-muted-foreground">
          <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">
            {tx.geoAttribution}
          </a>
        </p>
      }
    />
  );
}

function DevicesSection({ result, loading, tab, onTabChange, filters, onToggle }: Readonly<ListProps<DevicesTab>>) {
  const { t } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const tx = t.weldpanel.explore.overview;
  const columnRows = useColumnRows();
  const screenLabel = (value: string) => (value in tx.screenSizeNames ? tx.screenSizeNames[value as PanelScreenSize] : value || t.weldpanel.analytics.common.unknown);
  const data = result ? { devices: result.devices, browsers: result.browsers, operatingSystems: result.operatingSystems, screenSizes: result.screenSizes ?? [] }[tab] : undefined;
  const rows = tab === 'screenSizes' ? toBreakdownRows(data, screenLabel) : columnRows(data, DEVICE_COLUMN[tab]!);
  const column = DEVICE_COLUMN[tab];

  return (
    <BreakdownSection
      title={to.devices.title}
      tabs={[
        { value: 'devices', label: to.devices.devices },
        { value: 'browsers', label: to.devices.browsers },
        { value: 'operatingSystems', label: to.devices.operatingSystems },
        { value: 'screenSizes', label: tx.screenSizes },
      ]}
      tab={tab}
      onTabChange={onTabChange}
      rows={rows}
      loading={loading}
      primaryLabel={to.columns.visitors}
      secondaryLabel={to.columns.pageviews}
      selectedKeys={selectedValues(filters, column)}
      onSelect={filterPicker(onToggle, column)}
      iconFor={(key) => <DeviceIcon list={tab} value={key} />}
    />
  );
}

function Overview({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t } = useI18n();
  const to = t.weldpanel.analytics.overview;
  const params = useSearchParams();
  const router = useRouter();
  const [range, setRange] = useDateRange();
  const [filters, setFilters] = useState<PanelFilter[]>([]);
  const [compare, setCompare] = useState(true);
  // The tabs live here, not in the lists, so they survive an error or an empty state.
  const [pagesTab, setPagesTab] = useState<PagesTab>('top');
  const [sourcesTab, setSourcesTab] = useState<SourcesTab>('referrers');
  const [locationsTab, setLocationsTab] = useState<LocationsTab>('countries');
  const [devicesTab, setDevicesTab] = useState<DevicesTab>('devices');
  const [editingGoals, setEditingGoals] = useState(false);
  const goalsParam = params.get('goals');
  const goals = useMemo(() => parseGoalsParam(goalsParam), [goalsParam]);

  const spec = useMemo<PanelWebSpec>(
    () => ({
      kind: 'web',
      projectId: project.id,
      dateRange: range,
      filters,
      compare,
      limit: 10,
      timezone: browserTimezone(),
      // Every list, so switching a tab needs no new query.
      panels: [...PANEL_WEB_PANELS],
      ...(goals.length > 0 ? { goals } : {}),
    }),
    [project.id, range, filters, compare, goals],
  );
  const { data, error, isLoading, isFetching, refetch } = useWeldPanelWeb(spec);
  const result = data?.result;

  const noTraffic = result !== undefined && result.totals.pageviews === 0 && result.totals.visitors === 0;
  const unavailable = isAnalyticsUnavailable(error);

  const setGoals = (next: PanelWebGoal[]) => {
    const search: Record<string, unknown> = Object.fromEntries(params.entries());
    if (next.length > 0) search.goals = JSON.stringify(next);
    else delete search.goals;
    router.replace(searchHref('/weldpanel', search));
  };

  const toggleFilter: ToggleFilter = (field, value) => setFilters((current) => toggleColumnFilter(current, field, value));

  const tr = t.weldpanel.analytics.range;
  // On the left of the toolbar, as on the WeldBooks dashboard: the period, the comparison, then the filters.
  const rangePicker = <DateRangePicker value={range} onChange={setRange} align="start" />;
  const liveVisitors = <LiveVisitors projectId={project.id} />;

  if (unavailable) {
    return (
      <DashboardShell title={to.title} toolbar={<ListToolbar wrapOnMobile leading={rangePicker} actionButtons={liveVisitors} />}>
        <QueryErrorState error={error} />
        <InstallStatus projectId={project.id} paused={project.status === 'paused'} showLink />
      </DashboardShell>
    );
  }

  // A project that never received an event: the install instructions, not a page of zeros.
  if (noTraffic && filters.length === 0 && !isFetching) {
    return (
      <DashboardShell title={to.title} toolbar={<ListToolbar wrapOnMobile leading={rangePicker} actionButtons={liveVisitors} />}>
        <InstallStatus projectId={project.id} paused={project.status === 'paused'} showLink />
        <EmptyState icon={ChartSpline} title={to.waitingTitle} description={to.waitingDescription} />
      </DashboardShell>
    );
  }

  const listProps = { result, loading: isLoading, filters, onToggle: toggleFilter };
  const toolbar = (
    <ListToolbar wrapOnMobile
      leading={
        <>
          {rangePicker}
          <ToolbarSelect
            label={tr.compareLabel}
            value={compare ? 'previous' : 'off'}
            options={[
              { value: 'previous', label: tr.comparePrevious },
              { value: 'off', label: tr.compareOff },
            ]}
            onValueChange={(choice) => setCompare(choice === 'previous')}
            display={compare ? tr.comparedToPrevious : tr.compareOff}
          />
          <FilterBuilder projectId={project.id} filters={filters} onChange={setFilters} />
        </>
      }
      actionButtons={liveVisitors}
    />
  );

  return (
    <DashboardShell title={to.title} toolbar={toolbar}>
      {error ? (
        <QueryErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <WebChart result={result} loading={isLoading} />
          <WebKpis result={result} loading={isLoading} />

          <div className={DASHBOARD_LIST_GRID}>
            <PagesSection {...listProps} tab={pagesTab} onTabChange={setPagesTab} />
            <SourcesSection {...listProps} tab={sourcesTab} onTabChange={setSourcesTab} />
            <LocationsSection {...listProps} tab={locationsTab} onTabChange={setLocationsTab} />
            <DevicesSection {...listProps} tab={devicesTab} onTabChange={setDevicesTab} />
          </div>

          <GoalsSection goals={goals} result={result} loading={isLoading} onEdit={() => setEditingGoals(true)} />
        </>
      )}

      <GoalsDialog projectId={project.id} goals={goals} open={editingGoals} onOpenChange={setEditingGoals} onApply={setGoals} />
    </DashboardShell>
  );
}

/**
 * WeldPanel home: the Overview, a Plausible-style web analytics dashboard for
 * the current project. Without a project it offers to create one.
 */
export default function WeldPanelHome() {
  const { t } = useI18n();
  const th = t.weldpanel.home;
  const canCreate = useCan('panel_projects:create');
  const { projects, isLoading, isError, refetch } = useCurrentProject();
  const [creating, setCreating] = useState(false);
  useBreadcrumbs([{ label: t.weldpanel.breadcrumb.home, href: '/weldpanel' }, { label: t.weldpanel.analytics.overview.title }]);

  if (isLoading) return <PanelOverviewSkeleton />;

  if (isError) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-3 p-10">
        <ErrorState message={th.loadFailed} onRetry={refetch} retryLabel={t.weldpanel.retry} />
      </div>
    );
  }

  if (projects.length > 0) {
    return (
      // Bare: the Overview lays out its own page, as the WeldBooks dashboard does (`DashboardShell`).
      <AnalyticsPage title={t.weldpanel.analytics.overview.title} skeleton={<PanelOverviewSkeleton />} description={t.weldpanel.analytics.overview.description} bare>
        {(project) => (
          <PanelDefinitionsProvider key={project.id} projectId={project.id}>
            <Overview project={project} />
          </PanelDefinitionsProvider>
        )}
      </AnalyticsPage>
    );
  }

  const steps = [
    { icon: Code, ...th.steps.install },
    { icon: Filter, ...th.steps.analyse },
    { icon: PlayCircle, ...th.steps.watch },
  ];

  const newProjectButton = canCreate && (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus />
      {th.newProject}
    </Button>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t.weldpanel.analytics.overview.title}</h1>
        <p className="text-sm text-muted-foreground">{th.description}</p>
      </div>

      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-16 text-center">
        <ChartSpline className="size-8 text-muted-foreground" />
        <p className="font-medium">{th.emptyTitle}</p>
        <p className="max-w-md text-sm text-muted-foreground">{th.emptyDescription}</p>
        {canCreate ? <div className="mt-2">{newProjectButton}</div> : <p className="max-w-md text-sm text-muted-foreground">{th.emptyNoCreate}</p>}
      </div>

      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex gap-3 rounded-lg border bg-card p-4">
            <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">{title}</p>
              <p className="text-sm text-muted-foreground">{description}</p>
            </div>
          </li>
        ))}
      </ol>

      <CreateProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

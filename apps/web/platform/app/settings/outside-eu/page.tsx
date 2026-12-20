import { useMemo, useState } from 'react';
import type { OutsideEuServices } from '@weldsuite/app-api-client/schemas/outside-eu-services';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { hasOutsideEuServices, useOutsideEuServices } from '@/hooks/queries/use-outside-eu-queries';
import { hasAiSettings } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import {
  SERVICE_CATEGORIES,
  categoryOf,
  groupByCategory,
  matchesServiceFilter,
  matchesServiceSearch,
} from './outside-eu-view';
import { OutsideEuServiceCard } from './service-card';
import { SettingsStepsSkeleton } from '@/app/settings/skeletons';

/**
 * Settings > Services outside the EU (the EU edition, ADR OPS-026): every
 * service outside the EU the platform can call for the workspace, each off
 * until a workspace owner or admin (`settings:manage`) switches it on behind
 * an acknowledgement. The backend refuses calls to a service that is off.
 * AI providers have their own switches in the AI settings (ADR AI-012).
 */
export default function OutsideEuSettingsPage() {
  const { t } = useI18n();
  const to = t.settings.outsideEu;
  const available = hasOutsideEuServices();
  const { data, isLoading, isError, refetch } = useOutsideEuServices();

  const header = (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">{to.title}</h1>
      <p className="text-muted-foreground">{to.description}</p>
    </div>
  );

  if (!available) {
    return (
      <div className="max-w-4xl space-y-6">
        {header}
        <InfoBanner variant="neutral">{to.notEnforcedNotice}</InfoBanner>
      </div>
    );
  }

  if (isLoading) {
    return <SettingsStepsSkeleton />;
  }

  if (isError || !data) {
    return <ErrorState message={to.loadFailed} onRetry={() => void refetch()} retryLabel={to.retry} />;
  }

  return (
    <div className="max-w-4xl space-y-8">
      {header}

      {!data.enforced && <InfoBanner variant="neutral">{to.notEnforcedNotice}</InfoBanner>}
      {!data.canManage && <InfoBanner variant="neutral">{to.readOnlyNotice}</InfoBanner>}
      {hasAiSettings() && (
        <InfoBanner
          variant="neutral"
          action={
            <Link href="/settings/ai" className="text-sm font-medium underline underline-offset-4">
              {to.aiLink}
            </Link>
          }
        >
          {to.aiNote}
        </InfoBanner>
      )}

      <ServiceList data={data} />

      <p className="text-sm text-muted-foreground">{to.disabledNote}</p>
    </div>
  );
}

/**
 * The services as separate cards, grouped by category, with filters (status,
 * whose account, category) and a search over name, company, data and uses.
 */
function ServiceList({ data }: Readonly<{ data: OutsideEuServices }>) {
  const { t } = useI18n();
  const to = t.settings.outsideEu;
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const [search, setSearch] = useState('');

  const filterConfigs = useMemo<FilterConfig[]>(() => {
    const present = new Set(data.services.map(categoryOf));
    return [
      {
        field: 'status',
        label: to.filters.status,
        filterType: 'select',
        options: [
          { value: 'on', label: to.statusOn },
          { value: 'off', label: to.statusOff },
        ],
      },
      {
        field: 'account',
        label: to.filters.account,
        filterType: 'select',
        options: [
          { value: 'weldsuite', label: to.account.weldsuite },
          { value: 'workspace', label: to.account.workspace },
        ],
      },
      {
        field: 'category',
        label: to.filters.category,
        filterType: 'select',
        options: SERVICE_CATEGORIES.filter((c) => present.has(c)).map((c) => ({ value: c, label: to.categories[c] })),
      },
    ];
  }, [data.services, to]);

  const groups = useMemo(
    () =>
      groupByCategory(
        data.services.filter(
          (service) =>
            filters.every((filter) => matchesServiceFilter(service, filter)) &&
            matchesServiceSearch(to, service, search),
        ),
      ),
    [data.services, filters, search, to],
  );

  return (
    <>
      <search className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FilterPills filters={filters} filterConfigs={filterConfigs} maxFilters={3} onFiltersChange={setFilters} />
        </div>
        <ExpandingSearchInput value={search} onChange={setSearch} placeholder={to.searchPlaceholder} />
      </search>

      {groups.length === 0 ? (
        <EmptyState
          title={to.noMatchTitle}
          description={to.noMatchDescription}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFilters([]);
                setSearch('');
              }}
            >
              {to.clearFilters}
            </Button>
          }
        />
      ) : (
        groups.map(({ category, services }) => (
          <SettingsSection key={category} title={to.categories[category]}>
            <div className="space-y-3">
              {services.map((service) => (
                <OutsideEuServiceCard key={service.id} service={service} canManage={data.canManage} />
              ))}
            </div>
          </SettingsSection>
        ))
      )}
    </>
  );
}

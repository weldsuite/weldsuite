/**
 * Settings → Workspace → Legal entities: the workspace's companies, shared by
 * WeldBooks and WeldHR. Docs: weldsuite-documentation/plans/legal-entities.md ("Platform UI").
 */

import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Lock, Plus, Scale } from 'lucide-react';
import type { LegalEntity } from '@weldsuite/app-api-client/schemas/legal-entities';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Badge } from '@weldsuite/ui/components/badge';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { useLegalEntities } from '@/hooks/queries/use-legal-entities-queries';
import { useI18n } from '@/lib/i18n/provider';
import { CreateLegalEntityDialog } from './create-dialog';
import { useLegalFormLabel } from './legal-forms';
import { SettingsTableBodySkeleton } from '@/app/settings/skeletons';

export default function LegalEntitiesSettingsPage() {
  const { t } = useI18n();
  const tl = t.settings.legalEntities;
  const navigate = useNavigate();
  const canRead = useCan('legal_entities:read');
  const canCreate = useCan('legal_entities:create');
  // The Status filter: none (or "is Active") lists the active entities, "is
  // Archived" (or "is not Active") fetches the archived ones too and lists only those.
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const statusFilter = activeFilters.find((filter) => filter.field === 'status' && filter.value);
  const includeArchived =
    !!statusFilter && (statusFilter.value === 'archived') === (statusFilter.operator === 'is');
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const legalFormLabel = useLegalFormLabel();
  const { data, isLoading, error, refetch } = useLegalEntities({ includeArchived, enabled: canRead });
  const byStatus = includeArchived ? (data ?? []).filter((entity) => !entity.isActive) : (data ?? []);
  // The search matches the name, legal name, legal form, country and currency.
  const query = search.trim().toLowerCase();
  const rows = query
    ? byStatus.filter((entity) =>
        [
          entity.name,
          entity.legalName,
          entity.entityType ? legalFormLabel(entity.entityType) : null,
          entity.jurisdictionCode,
          entity.baseCurrency,
        ].some((text) => text?.toLowerCase().includes(query)),
      )
    : byStatus;
  const filterConfigs: FilterConfig[] = [
    {
      field: 'status',
      label: tl.filters.status,
      filterType: 'select',
      options: [
        { value: 'active', label: tl.filters.active },
        { value: 'archived', label: tl.filters.archived },
      ],
    },
  ];
  const appLabels = tl.apps as Record<string, string>;

  const columns: ListTableColumn<LegalEntity>[] = [
    {
      id: 'name',
      header: tl.columns.name,
      width: 'min-w-[200px] flex-1',
      cell: (entity) => (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{entity.name}</p>
            {entity.legalName && entity.legalName !== entity.name && (
              <p className="truncate text-xs text-muted-foreground">{entity.legalName}</p>
            )}
          </div>
          {entity.isDefault && <SoftBadge tone="success">{tl.badges.default}</SoftBadge>}
          {!entity.isActive && <SoftBadge tone="neutral">{tl.badges.archived}</SoftBadge>}
          {entity.accessRestricted && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label={tl.badges.restricted} />
              </TooltipTrigger>
              <TooltipContent>{tl.badges.restricted}</TooltipContent>
            </Tooltip>
          )}
        </div>
      ),
    },
    {
      id: 'legalForm',
      header: tl.columns.legalForm,
      width: 'w-[180px]',
      cell: (entity) => (
        <span className="truncate text-sm">{entity.entityType ? legalFormLabel(entity.entityType) : '-'}</span>
      ),
    },
    {
      id: 'country',
      header: tl.columns.country,
      width: 'w-[80px]',
      accessor: (entity) => entity.jurisdictionCode,
    },
    {
      id: 'currency',
      header: tl.columns.currency,
      width: 'w-[80px]',
      accessor: (entity) => entity.baseCurrency,
    },
    {
      id: 'usedBy',
      header: tl.columns.usedBy,
      width: 'w-[180px]',
      cell: (entity) => (
        <div className="flex flex-wrap gap-1">
          {entity.enabledApps.map((app) => (
            <Badge key={app} variant="outline">
              {appLabels[app] ?? app}
            </Badge>
          ))}
        </div>
      ),
    },
  ];

  // A search that finds nothing offers to clear it; otherwise the list is empty
  // (or has no archived entities) and the add button is offered.
  const emptyState = () => {
    if (query) {
      return {
        title: tl.empty.archivedTitle,
        description: tl.empty.noMatchDescription,
        action: { label: tl.clearSearch, onClick: () => setSearch('') },
      };
    }
    if (includeArchived) return { title: tl.empty.archivedTitle, description: tl.empty.archivedDescription };
    return {
      title: tl.empty.title,
      description: tl.empty.description,
      action: canCreate ? { label: tl.add, onClick: () => setCreating(true) } : undefined,
    };
  };

  let content;
  if (!canRead) {
    content = <EmptyState icon={Lock} title={tl.noAccess} />;
  } else if (isLoading) {
    content = <SettingsTableBodySkeleton />;
  } else if (error) {
    content = <ErrorState message={tl.loadFailed} onRetry={() => refetch()} retryLabel={tl.retry} />;
  } else {
    content = (
      <ListTable
        columns={columns}
        data={rows}
        // Framed like the other settings lists; the last row's divider would
        // double the bottom edge, so it goes. Left off for the empty state,
        // which draws its own block.
        className={rows.length ? 'overflow-clip rounded-lg border [&>*:last-child]:border-b-0' : undefined}
        rowKey={(entity) => entity.id}
        rowLabel={(entity) => entity.name}
        onRowClick={(entity) => navigate({ to: '/settings/legal-entities/$id', params: { id: entity.id } })}
        emptyState={{
          icon: <Scale className="h-8 w-8" />,
          ...emptyState(),
        }}
      />
    );
  }

  return (
    <DashboardPage
      title={tl.title}
      description={tl.description}
      className="max-w-5xl"
    >
      {/* Toolbar right above the list, as on the other settings lists: the
          Filter button on the left, the add button on the right. */}
      <div className="space-y-3">
        {canRead && (
          <div className="flex items-center justify-between gap-2">
            <FilterPills
              filters={activeFilters}
              filterConfigs={filterConfigs}
              maxFilters={1}
              onFiltersChange={setActiveFilters}
            />
            <div className="flex items-center gap-2">
              <ExpandingSearchInput value={search} onChange={setSearch} placeholder={tl.searchPlaceholder} />
              {canCreate && (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus />
                  {tl.add}
                </Button>
              )}
            </div>
          </div>
        )}
        {content}
      </div>
      <CreateLegalEntityDialog
        open={creating}
        onOpenChange={setCreating}
        isFirst={(data ?? []).length === 0 && !includeArchived}
        onCreated={(entity) => navigate({ to: '/settings/legal-entities/$id', params: { id: entity.id } })}
      />
    </DashboardPage>
  );
}

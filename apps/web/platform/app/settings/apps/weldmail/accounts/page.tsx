
import { useMemo, useState } from 'react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { getTranslations } from '@/lib/i18n';
import { EmailAccountsList } from './email-accounts-list';
import { SetupAddAccount } from '@/app/weldmail/setup/setup-add-account';
import {
  FilterPills,
  type ActiveFilter,
  type FilterConfig,
} from '@/components/entity-list';
import { useMailAppSettings } from '@/hooks/queries/use-app-settings-queries';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { SettingsTabTableSkeleton } from '../../skeletons';

type MailAccount = NonNullable<ReturnType<typeof useMailAppSettings>['data']>['accounts'][number];

function matchesSearch(account: MailAccount, query: string): boolean {
  if (!query) return true;
  return (
    account.email.toLowerCase().includes(query) ||
    (account.displayName ?? '').toLowerCase().includes(query)
  );
}

function matchesFilter(account: MailAccount, filter: ActiveFilter): boolean {
  if (!filter.value) return true;
  switch (filter.field) {
    case 'provider':
      return account.provider === filter.value;
    case 'status':
      return account.status === filter.value;
    case 'isShared':
      return !!account.isShared === (filter.value === 'true');
    default:
      return true;
  }
}

export default function EmailAccountsSettingsPage() {
  const { data, isLoading, isError, refetch } = useMailAppSettings();
  const ts = getTranslations('settings');
  const ta = ts.weldmail.accounts;
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

  const accounts = data?.accounts || [];
  const usage = data?.usage;
  const canAddMore = !usage?.emailAccounts?.limit || (usage?.emailAccounts?.current ?? 0) < usage.emailAccounts.limit;

  const filterConfigs: FilterConfig[] = useMemo(
    () => [
      {
        field: 'provider',
        label: ta.filterProvider,
        filterType: 'select',
        options: [
          { value: 'gmail', label: 'Gmail' },
          { value: 'outlook', label: 'Outlook' },
          { value: 'mailcow', label: 'WeldMail' },
        ],
      },
      {
        field: 'status',
        label: ta.filterStatus,
        filterType: 'select',
        options: [
          { value: 'active', label: ta.statusActive },
          { value: 'inactive', label: ta.statusInactive },
          { value: 'error', label: ta.statusError },
          { value: 'suspended', label: ta.statusSuspended },
          { value: 'quota_exceeded', label: ta.statusQuotaExceeded },
        ],
      },
      {
        field: 'isShared',
        label: ta.filterShared,
        filterType: 'boolean',
        options: [],
      },
    ],
    [ta],
  );

  if (isLoading) return <SettingsTabTableSkeleton />;
  if (isError && !data) return <ErrorState onRetry={() => void refetch()} />;

  const q = searchQuery.trim().toLowerCase();
  const filteredAccounts = accounts.filter(
    (a) => matchesSearch(a, q) && activeFilters.every((f) => matchesFilter(a, f)),
  );

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FilterPills
            filters={activeFilters}
            filterConfigs={filterConfigs}
            maxFilters={5}
            onFiltersChange={setActiveFilters}
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ExpandingSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={ta.searchPlaceholder} />
          <SetupAddAccount disabled={!canAddMore} />
        </div>
      </div>

      <EmailAccountsList
        accounts={filteredAccounts}
        emptyMessage={accounts.length === 0 ? ta.noAccounts : undefined}
      />
    </div>
  );
}

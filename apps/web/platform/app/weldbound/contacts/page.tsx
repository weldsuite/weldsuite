import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Loader2, Plus, Upload, Users } from 'lucide-react';
import {
  BOUND_SUBSCRIPTION_STATUSES,
  type BoundContact,
  type BoundSubscriptionStatus,
} from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { BoundContactsBodySkeleton } from '@/app/weldbound/skeletons';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useBoundContacts, useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useBoundFormat } from '../lib/format';
import { AddContactDialog } from './add-contact-dialog';
import { SuppressionsSection } from './suppressions-section';

const STATUS_TONES: Record<BoundSubscriptionStatus, SoftTone> = {
  subscribed: 'success',
  pending: 'warning',
  unsubscribed: 'neutral',
  cleaned: 'danger',
  complained: 'danger',
};

type ContactsTab = 'contacts' | 'suppressions';

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** WeldBound contacts: people with at least one subscription, and the suppression list. */
export default function WeldBoundContactsPage() {
  const { t } = useI18n();
  const tc = t.weldbound.contacts;
  const canRead = useCan('bound_contacts:read');
  const canCreate = useCan('bound_contacts:create');
  const [tab, setTab] = useState<ContactsTab>('contacts');
  const [addOpen, setAddOpen] = useState(false);

  if (!canRead) {
    return <EmptyState icon={Users} title={t.weldbound.noAccess} className="h-full" />;
  }

  const tabs: PageTab[] = [
    { id: 'contacts', label: tc.tabs.contacts },
    { id: 'suppressions', label: tc.tabs.suppressions },
  ];

  const actions = canCreate ? (
    <>
      <Button asChild variant="outline" size="sm">
        <Link to="/weldbound/imports/new">
          <Upload className="mr-1.5 h-4 w-4" />
          {t.weldbound.imports.new}
        </Link>
      </Button>
      <Button size="sm" onClick={() => setAddOpen(true)}>
        <Plus className="mr-1.5 h-4 w-4" />
        {tc.add.button}
      </Button>
    </>
  ) : undefined;

  return (
    <DashboardPage title={t.weldbound.pages.contacts} description={tc.description} actions={actions}>
      <PageTabs tabs={tabs} activeTab={tab} onTabChange={(id) => setTab(id as ContactsTab)} />
      {tab === 'contacts' ? <ContactsList onAdd={canCreate ? () => setAddOpen(true) : undefined} /> : <SuppressionsSection />}
      <AddContactDialog open={addOpen} onOpenChange={setAddOpen} />
    </DashboardPage>
  );
}

function ContactsList({ onAdd }: Readonly<{ onAdd?: () => void }>) {
  const { t } = useI18n();
  const tc = t.weldbound.contacts;
  const format = useBoundFormat();
  const [search, setSearch] = useState('');
  const [topicId, setTopicId] = useState<string | undefined>();
  const [status, setStatus] = useState<BoundSubscriptionStatus | undefined>();
  const debouncedSearch = useDebounced(search.trim(), 300);
  const topics = useBoundTopics();

  const contacts = useBoundContacts({
    search: debouncedSearch || undefined,
    topicId,
    status,
  });
  const rows = useMemo(() => contacts.data?.pages.flatMap((page) => page.data) ?? [], [contacts.data]);

  const topicNames = useMemo(() => new Map((topics.data ?? []).map((topic) => [topic.id, topic.name])), [topics.data]);
  const topicOptions = useMemo(
    () => (topics.data ?? []).filter((topic) => !topic.archivedAt).map((topic) => ({ value: topic.id, label: topic.name })),
    [topics.data],
  );
  const statusOptions = BOUND_SUBSCRIPTION_STATUSES.map((value) => ({ value, label: tc.statuses[value] }));
  const filtered = Boolean(debouncedSearch || topicId || status);

  return (
    <div className="space-y-4">
      <search className="flex flex-wrap items-center gap-2">
        <SearchInput
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={tc.searchPlaceholder}
          aria-label={tc.searchLabel}
          autoComplete="off"
          className="w-full sm:w-72"
        />
        <FilterSelect
          value={topicId}
          onChange={setTopicId}
          options={topicOptions}
          allLabel={tc.filters.allTopics}
          ariaLabel={tc.filters.topic}
        />
        <FilterSelect
          value={status}
          onChange={(value) => setStatus(value as BoundSubscriptionStatus | undefined)}
          options={statusOptions}
          allLabel={tc.filters.allStatuses}
          ariaLabel={tc.filters.status}
        />
      </search>

      {contacts.isPending && <BoundContactsBodySkeleton />}
      {contacts.isError && <ErrorState message={tc.loadFailed} onRetry={() => void contacts.refetch()} />}
      {contacts.isSuccess && rows.length === 0 && (
        <EmptyState
          icon={Users}
          title={filtered ? tc.emptyFiltered.title : tc.empty.title}
          description={filtered ? tc.emptyFiltered.description : tc.empty.description}
          action={
            !filtered && onAdd ? (
              <Button size="sm" onClick={onAdd}>
                <Plus className="mr-1.5 h-4 w-4" />
                {tc.add.button}
              </Button>
            ) : undefined
          }
        />
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tc.columns.contact}</TableHead>
                <TableHead>{tc.columns.topics}</TableHead>
                <TableHead className="whitespace-nowrap">{tc.columns.lastOpened}</TableHead>
                <TableHead className="whitespace-nowrap">{tc.columns.lastClicked}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((contact) => (
                <ContactRow key={contact.personId} contact={contact} topicNames={topicNames} date={format.date} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {contacts.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            disabled={contacts.isFetchingNextPage}
            onClick={() => void contacts.fetchNextPage()}
          >
            {contacts.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {tc.loadMore}
          </Button>
        </div>
      )}
    </div>
  );
}

function ContactRow({
  contact,
  topicNames,
  date,
}: Readonly<{
  contact: BoundContact;
  topicNames: ReadonlyMap<string, string>;
  date: (value: string | null | undefined) => string;
}>) {
  const { t } = useI18n();
  const tc = t.weldbound.contacts;
  const name = contact.name.trim();
  return (
    <TableRow>
      <TableCell className="min-w-56">
        <Link
          to="/weldbound/contacts/$personId"
          params={{ personId: contact.personId }}
          className="block rounded-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {name || tc.noName}
        </Link>
        <span className="block truncate text-sm text-muted-foreground">{contact.email}</span>
        {contact.inCrm && (
          <SoftBadge tone="neutral" className="mt-1">
            {tc.inCrm}
          </SoftBadge>
        )}
      </TableCell>
      <TableCell>
        <ul className="flex flex-wrap gap-1.5">
          {contact.subscriptions.map((subscription) => (
            <li key={subscription.id}>
              <SoftBadge tone={STATUS_TONES[subscription.status]}>
                {topicNames.get(subscription.topicId) ?? tc.unknownTopic}
                {/* In words too: the colour alone says nothing to many people. */}
                <span className="font-normal">: {tc.statuses[subscription.status]}</span>
              </SoftBadge>
            </li>
          ))}
        </ul>
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
        {date(contact.lastOpenedAt) || tc.never}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
        {date(contact.lastClickedAt) || tc.never}
      </TableCell>
    </TableRow>
  );
}

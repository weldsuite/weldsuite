import { useCallback, useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useTranslations } from '@weldsuite/i18n/client';
import { EntityList, type HeaderColumn } from '@/components/entity-list';
import { ConversationsIllustration, TAB_EMPTY_STATE_TABLE_CLASS } from '@/components/objects/_shared/tab-empty-state';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import { useCompanyPeople, type Company } from '@/components/objects/company/use-company-data';
import { deskKeys, type DeskConversation } from '@/hooks/queries/use-desk-queries';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { formatShortDate } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { openInNewTab } from '@/lib/open-in-new-tab';

/** How many addresses of a company are looked up in the helpdesk. */
const MAX_ADDRESSES = 4;
const PER_ADDRESS = 25;

const COLUMN = { subject: 'min-w-0 flex-1', date: 'w-[70px]' };

type ConversationItem = DeskConversation & { subject: string };

const lastActivity = (row: DeskConversation) => row.lastMessageAt ?? row.createdAt;

/** The company's own address and those of the people who work there. */
function useCompanyAddresses(company: Company): { addresses: string[]; isLoading: boolean } {
  const { data, isLoading } = useCompanyPeople(company.id);
  const addresses = useMemo(() => {
    const people = (data?.data ?? []).flatMap((row) => (row.person && !row.endedAt ? [row.person.email] : []));
    const given = [company.email, ...people].flatMap((email) => (email ? [email.toLowerCase()] : []));
    return [...new Set(given)].slice(0, MAX_ADDRESSES);
  }, [company.email, data]);
  return { addresses, isLoading };
}

/** WeldDesk conversations with the company, as a tab of its record panel. A row opens the conversation in a tab. */
export function ConversationsTab({ company }: Readonly<{ company: Company }>) {
  const t = useTranslations();
  const { t: messages, language } = useI18n();
  const texts = messages.browserPanel.customer;
  const { getClient } = useAppApiClient();
  const { addresses, isLoading } = useCompanyAddresses(company);
  const results = useQueries({
    queries: addresses.map((email) => ({
      queryKey: [...deskKeys.conversations(), 'browser-panel', email],
      queryFn: async () => {
        const client = await getClient();
        const query = new URLSearchParams({ email, sort: 'newest', limit: String(PER_ADDRESS) });
        return client.get<{ data: DeskConversation[] }>(`/desk/conversations?${query.toString()}`);
      },
    })),
  });

  // The newest first over the addresses, each conversation once.
  const found = new Map(results.flatMap((result) => result.data?.data ?? []).map((row) => [row.id, row]));
  const items = [...found.values()]
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)))
    .map((row): ConversationItem => ({ ...row, subject: row.title || row.name || `#${row.conversationNumber}` }));
  const failed = results.length > 0 && results.every((result) => result.isError);

  const headerColumns = useMemo<HeaderColumn[]>(
    () => [
      { id: 'subject', header: t('sweep.entities.fieldSubject'), width: COLUMN.subject },
      { id: 'date', header: t('sweep.entities.fieldDate'), width: COLUMN.date },
    ],
    [t],
  );

  const renderRow = useCallback(
    (row: ConversationItem) => (
      <TabListRow key={row.id} label={row.subject} onOpen={() => openInNewTab(`/welddesk/inbox/${row.id}`)}>
        <div className={COLUMN.subject}>
          <span className="block truncate text-sm font-medium text-foreground">{row.subject}</span>
          {row.lastMessagePreview && (
            <span className="block truncate text-xs text-muted-foreground">{row.lastMessagePreview}</span>
          )}
        </div>
        <span className={`${COLUMN.date} whitespace-nowrap text-sm tabular-nums`}>
          {formatShortDate(lastActivity(row), language)}
        </span>
      </TabListRow>
    ),
    [language],
  );

  return (
    <TabListScope>
      <EntityList<ConversationItem>
        items={items}
        isLoading={items.length === 0 && (isLoading || results.some((result) => result.isLoading))}
        error={failed ? results[0]!.error : null}
        onRetry={() => results.forEach((result) => void result.refetch())}
        filters={[]}
        hideFilter
        headerColumns={headerColumns}
        renderRow={renderRow}
        searchPlaceholder={texts.searchTickets}
        searchFields={['subject', 'lastMessagePreview']}
        emptyStateClassName={TAB_EMPTY_STATE_TABLE_CLASS}
        emptyState={{
          icon: <ConversationsIllustration />,
          title: texts.noTickets,
          description: texts.noTicketsBody,
        }}
        noResultsState={{ title: texts.noTicketsFound, description: texts.noTicketsFoundBody }}
      />
    </TabListScope>
  );
}

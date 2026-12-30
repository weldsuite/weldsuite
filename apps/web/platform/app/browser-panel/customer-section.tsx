import { useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { isApiError } from '@weldsuite/api-client/client';
import { normalizeLogoDomain } from '@weldsuite/app-api-client/schemas/company-logos';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState, EmptyText } from '@weldsuite/ui/components/empty-state';
import type { Opportunity } from '@/components/customer-detail/types';
import {
  useCompanies,
  useCompanyPeople,
  type Company,
} from '@/components/objects/company/use-company-data';
import { useCustomerDeals } from '@/hooks/queries/use-customer-deals-queries';
import { deskKeys, type DeskConversation } from '@/hooks/queries/use-desk-queries';
import { mailKeys } from '@/hooks/queries/use-mail-queries';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useAppApi, useAppApiClient } from '@/lib/api/use-app-api';
import { useCompanyLogo } from '@/lib/crm/company-logo';
import { formatShortDate, getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { publicLink } from '@/lib/workspace-url-rewrite';
import { AddCompanyForm } from './add-company-form';
import { hostOf } from './lib';
import { PanelRowsSkeleton } from './skeletons';
import type { PanelPage } from './use-panel';

/** How many addresses of a company are looked up in the mail and the helpdesk. */
const MAX_ADDRESSES = 4;
const ROWS = 5;

/** Who the website belongs to in WeldCRM, or a form to add them. */
export function CustomerSection({ page }: Readonly<{ page: PanelPage }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.customer;
  const { data: installedApps } = useInstalledApps();
  const host = hostOf(page.url)?.replace(/^www\./, '') ?? '';

  if (!installedApps) return <PanelRowsSkeleton />;
  if (!installedApps.some((app) => app.appCode === 'weldcrm')) return <EmptyText>{texts.unavailable}</EmptyText>;
  // Not the site of one company: a mail provider, an address without a name.
  if (!normalizeLogoDomain(host)) return <EmptyText>{texts.publicSite}</EmptyText>;
  return <SiteCompany key={host} host={host} page={page} />;
}

function SiteCompany({ host, page }: Readonly<{ host: string; page: PanelPage }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.customer;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const { data, error, isLoading, refetch } = useCompanies({ limit: ROWS, domain: host });

  if (isLoading) return <PanelRowsSkeleton />;
  if (error) {
    const forbidden = isApiError(error) && error.status === 403;
    return <EmptyText>{forbidden ? texts.unavailable : texts.failed}</EmptyText>;
  }
  if (adding) {
    return (
      <AddCompanyForm
        page={page}
        onCancel={() => setAdding(false)}
        onAdded={() => {
          setAdding(false);
          void refetch();
        }}
      />
    );
  }

  const companies = data?.data ?? [];
  if (companies.length === 0) {
    return (
      <EmptyState
        title={<span className="wrap-anywhere">{format(texts.noneTitle, { host })}</span>}
        description={texts.noneBody}
        action={
          <Button size="sm" onClick={() => setAdding(true)}>
            {texts.add}
          </Button>
        }
      />
    );
  }

  const company = companies.find((each) => each.id === chosen) ?? companies[0]!;
  return (
    <div className="space-y-6">
      {companies.length > 1 && (
        <div role="group" aria-label={texts.several} className="flex flex-wrap gap-1.5">
          {companies.map((each) => (
            <Button
              key={each.id}
              size="sm"
              variant={each.id === company.id ? 'secondary' : 'outline'}
              aria-pressed={each.id === company.id}
              className="h-7 max-w-full"
              onClick={() => setChosen(each.id)}
            >
              <span className="truncate">{each.displayName}</span>
            </Button>
          ))}
        </div>
      )}
      <CompanyCard key={company.id} company={company} />
    </div>
  );
}

function CompanyCard({ company }: Readonly<{ company: Company }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.customer;
  const logo = useCompanyLogo(company.avatarUrl ? null : company.website || company.email);
  const { data: installedApps } = useInstalledApps();
  const has = (code: string) => installedApps?.some((app) => app.appCode === code) ?? false;
  const people = useCompanyPeople(company.id);
  const persons = (people.data?.data ?? []).flatMap((row) => (row.person && !row.endedAt ? [row.person] : []));
  const addresses = [company.email, ...persons.map((person) => person.email)]
    .flatMap((email) => (email ? [email.toLowerCase()] : []))
    .filter((email, index, all) => all.indexOf(email) === index)
    .slice(0, MAX_ADDRESSES);
  const settled = !people.isLoading;

  return (
    <>
      <div className="flex items-center gap-3">
        <Avatar className="size-10 rounded-lg">
          <AvatarImage src={company.avatarUrl || logo} alt="" className="object-contain" />
          <AvatarFallback className="rounded-lg">{company.displayName.slice(0, 1).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{company.displayName}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[company.industry, company.email].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <Button asChild variant="outline" size="sm" className="w-full">
        <a href={publicLink(`/weldcrm/companies?stack=company:${company.id}:panel`)} target="_blank" rel="noreferrer">
          {texts.openCompany}
          <ArrowUpRight />
        </a>
      </Button>
      <CardList
        title={texts.people}
        empty={texts.noPeople}
        loading={people.isLoading}
        failed={people.isError}
        rows={persons.slice(0, ROWS).map((person) => ({
          id: person.id,
          href: `/weldcrm/people?stack=person:${person.id}:panel`,
          title: person.displayName,
          detail: person.email,
        }))}
      />
      <Deals companyId={company.id} />
      {has('welddesk') && settled && <Conversations addresses={addresses} />}
      {has('weldmail') && settled && <Emails addresses={addresses} />}
    </>
  );
}

interface CardRow {
  id: string;
  href: string;
  title: string;
  detail?: string | null;
  aside?: string | null;
}

/** One part of the customer card: its rows open in a WeldSuite tab. */
function CardList({
  title,
  empty,
  loading,
  failed,
  rows,
}: Readonly<{ title: string; empty: string; loading: boolean; failed: boolean; rows: readonly CardRow[] }>) {
  const { t } = useI18n();
  let content: ReactNode = <p className="text-sm text-muted-foreground">{empty}</p>;
  if (loading) content = <PanelRowsSkeleton rows={2} />;
  else if (failed) content = <p className="text-sm text-muted-foreground">{t.browserPanel.customer.sectionFailed}</p>;
  else if (rows.length > 0) {
    content = (
      <ul className="-mx-2">
        {rows.map((row) => (
          <li key={row.id}>
            <a
              href={publicLink(row.href)}
              target="_blank"
              rel="noreferrer"
              className="block rounded-md px-2 py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{row.title}</span>
                {row.aside && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.aside}</span>}
              </span>
              {row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}
            </a>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {content}
    </section>
  );
}

function Deals({ companyId }: Readonly<{ companyId: string }>) {
  const { t, language } = useI18n();
  const texts = t.browserPanel.customer;
  const { data, isLoading, isError } = useCustomerDeals(companyId);
  const deals = (data?.data ?? []) as Opportunity[];
  const amount = (deal: Opportunity) => {
    const value = Number(deal.amount ?? deal.value ?? Number.NaN);
    if (!Number.isFinite(value)) return null;
    try {
      return new Intl.NumberFormat(getIntlLocale(language), {
        style: 'currency',
        currency: deal.currency || 'EUR',
        maximumFractionDigits: 0,
      }).format(value);
    } catch {
      return String(value);
    }
  };
  return (
    <CardList
      title={texts.deals}
      empty={texts.noDeals}
      loading={isLoading}
      failed={isError}
      rows={deals.slice(0, ROWS).map((deal) => ({
        id: deal.id,
        href: `/weldcrm/companies?stack=opportunity:${deal.id}:panel`,
        title: deal.name,
        aside: amount(deal),
      }))}
    />
  );
}

/** The newest first over several addresses, each once. */
function newest<T extends { id: string }>(lists: readonly (readonly T[] | undefined)[], at: (row: T) => string | null): T[] {
  const byId = new Map(lists.flatMap((list) => list ?? []).map((row) => [row.id, row]));
  return [...byId.values()].sort((a, b) => (at(b) ?? '').localeCompare(at(a) ?? '')).slice(0, ROWS);
}

function Conversations({ addresses }: Readonly<{ addresses: readonly string[] }>) {
  const { t, language } = useI18n();
  const texts = t.browserPanel.customer;
  const { getClient } = useAppApiClient();
  const results = useQueries({
    queries: addresses.map((email) => ({
      queryKey: [...deskKeys.conversations(), 'browser-panel', email],
      queryFn: async () => {
        const client = await getClient();
        const query = new URLSearchParams({ email, sort: 'newest', limit: String(ROWS) });
        return client.get<{ data: DeskConversation[] }>(`/desk/conversations?${query.toString()}`);
      },
    })),
  });
  const at = (row: DeskConversation) => row.lastMessageAt ?? row.createdAt;
  const rows = newest(results.map((result) => result.data?.data), at);
  return (
    <CardList
      title={texts.tickets}
      empty={texts.noTickets}
      loading={rows.length === 0 && results.some((result) => result.isLoading)}
      failed={results.length > 0 && results.every((result) => result.isError)}
      rows={rows.map((row) => ({
        id: row.id,
        href: `/welddesk/inbox/${row.id}`,
        title: row.title || row.name || `#${row.conversationNumber}`,
        detail: row.lastMessagePreview,
        aside: formatShortDate(at(row), language),
      }))}
    />
  );
}

function Emails({ addresses }: Readonly<{ addresses: readonly string[] }>) {
  const { t, language } = useI18n();
  const texts = t.browserPanel.customer;
  const { mailMessages } = useAppApi();
  const results = useQueries({
    queries: addresses.map((counterparty) => ({
      queryKey: mailKeys.messages({ counterpartyEmail: counterparty, limit: ROWS }),
      queryFn: () => mailMessages.list({ counterparty, limit: ROWS }),
      // Mail is not kept on the device.
      meta: { persist: false },
    })),
  });
  type Row = NonNullable<(typeof results)[number]['data']>['data'][number];
  const at = (row: Row) => row.receivedDate ?? row.sentDate;
  const rows = newest<Row>(results.map((result) => result.data?.data), at);
  return (
    <CardList
      title={texts.emails}
      empty={texts.noEmails}
      loading={rows.length === 0 && results.some((result) => result.isLoading)}
      failed={results.length > 0 && results.every((result) => result.isError)}
      rows={rows.map((row) => {
        const date = at(row);
        return {
          id: row.id,
          href: `/weldmail/unified/inbox/${row.id}`,
          title: row.subject || texts.noSubject,
          detail: row.from?.name || row.from?.email,
          aside: date ? formatShortDate(date, language) : null,
        };
      })}
    />
  );
}

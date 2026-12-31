import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MessagesSquare } from 'lucide-react';
import { isApiError } from '@weldsuite/api-client/client';
import { normalizeLogoDomain } from '@weldsuite/app-api-client/schemas/company-logos';
import { useTranslations } from '@weldsuite/i18n/client';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { EntityList, type HeaderColumn } from '@/components/entity-list';
import { ObjectPanelHost, useObjectPanel, type ObjectPanelExtraTab } from '@/components/object-panel';
import { serializeStack } from '@/components/object-panel/stack-url';
import type { ObjectPanelRef } from '@/components/object-panel/types';
import { CompaniesIllustration, TabEmptyState, tabBodyClassName } from '@/components/objects/_shared/tab-empty-state';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import { useCompanies, type Company } from '@/components/objects/company/use-company-data';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { logoDomainForCompany, useRowsWithCompanyLogos } from '@/lib/crm/company-logo';
import { useI18n } from '@/lib/i18n/provider';
import { openInNewTab } from '@/lib/open-in-new-tab';
import { AddCompanyForm } from './add-company-form';
import { ConversationsTab } from './conversations-tab';
import { hostOf } from './lib';
import { closePanel, PanelFrame } from './panel-frame';
import { RecordPanelProviders } from './record-panel-providers';
import { CompanyPanelSkeleton } from './skeletons';
import type { PanelPage } from './use-panel';

const CompanyPanel = lazy(() =>
  import('@/components/objects/company/company-panel').then((m) => ({ default: m.CompanyPanel })),
);

/** How many companies with the same website can be chosen from. */
const MAX_COMPANIES = 25;

/** Who the website belongs to in WeldCRM, in WeldCRM's own company panel, or a form to add them. */
export function CustomerSection({ page }: Readonly<{ page: PanelPage }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.customer;
  const { data: installedApps } = useInstalledApps();
  const host = hostOf(page.url)?.replace(/^www\./, '') ?? '';

  if (!installedApps) return <CompanyPanelSkeleton />;
  if (!installedApps.some((app) => app.appCode === 'weldcrm')) return <Message>{texts.unavailable}</Message>;
  // Not the site of one company: a mail provider, an address without a name.
  if (!normalizeLogoDomain(host)) return <Message>{texts.publicSite}</Message>;
  return (
    <RecordPanelProviders>
      <SiteCompany key={host} host={host} page={page} />
    </RecordPanelProviders>
  );
}

function Message({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useI18n();
  return (
    <PanelFrame title={t.browserPanel.sections.customer}>
      <EmptyText>{children}</EmptyText>
    </PanelFrame>
  );
}

/** The panel has no room to grow, so a record's expand button opens it full size in a tab. */
function openFullSize({ type, id }: ObjectPanelRef): void {
  openInNewTab(`/weldcrm/companies?stack=${serializeStack([{ type, id, mode: 'fullscreen', depth: 0 }])}`);
}

const RECORD_PAGE = { onClose: closePanel, onExpand: openFullSize };

function SiteCompany({ host, page }: Readonly<{ host: string; page: PanelPage }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.customer;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const { data, error, isLoading, refetch } = useCompanies({ limit: MAX_COMPANIES, domain: host });
  // Records opened from the company (a person, a deal) come in its place, and go with it.
  const { stack, closeAll } = useObjectPanel();
  useEffect(() => {
    closeAll();
    return closeAll;
  }, [closeAll]);

  if (isLoading) return <CompanyPanelSkeleton />;
  if (error) {
    const forbidden = isApiError(error) && error.status === 403;
    return <Message>{forbidden ? texts.unavailable : texts.failed}</Message>;
  }
  if (adding) {
    return (
      <PanelFrame title={texts.form.title} onBack={() => setAdding(false)}>
        <AddCompanyForm
          page={page}
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void refetch();
          }}
        />
      </PanelFrame>
    );
  }

  const companies = data?.data ?? [];
  if (companies.length === 0) {
    return (
      <PanelFrame title={t.browserPanel.sections.customer} bodyClassName={tabBodyClassName('panel')}>
        <TabEmptyState
          bare
          illustration={<CompaniesIllustration />}
          title={format(texts.noneTitle, { host })}
          description={texts.noneBody}
          action={{ label: texts.add, onClick: () => setAdding(true) }}
        />
      </PanelFrame>
    );
  }
  if (stack.length > 0) return <ObjectPanelHost page={RECORD_PAGE} />;

  const several = companies.length > 1;
  const company = several ? companies.find((each) => each.id === chosen) : companies[0];
  if (!company) return <CompanyChoice companies={companies} onChoose={setChosen} />;
  return <CompanyRecord key={company.id} company={company} onBack={several ? () => setChosen(null) : undefined} />;
}

/** WeldCRM's company panel, with the company's WeldDesk conversations as one more tab. */
function CompanyRecord({ company, onBack }: Readonly<{ company: Company; onBack?: () => void }>) {
  const { t } = useI18n();
  const label = t.browserPanel.customer.tickets;
  const { data: installedApps } = useInstalledApps();
  const hasDesk = installedApps?.some((app) => app.appCode === 'welddesk') ?? false;
  const extraTabs = useMemo<ObjectPanelExtraTab[] | undefined>(
    () =>
      hasDesk
        ? [{ id: 'conversations', label, icon: MessagesSquare, content: <ConversationsTab company={company} /> }]
        : undefined,
    [hasDesk, label, company],
  );
  return (
    <Suspense fallback={<CompanyPanelSkeleton />}>
      <CompanyPanel
        id={company.id}
        isOpen
        onClose={closePanel}
        onBack={onBack}
        mode="panel"
        onModeChange={() => openFullSize({ type: 'company', id: company.id })}
        extraTabs={extraTabs}
      />
    </Suspense>
  );
}

const CHOICE_COLUMN = { name: 'min-w-0 flex-1', email: 'w-[150px]' };

/** Several companies have this website: which one is it? */
function CompanyChoice({ companies, onChoose }: Readonly<{ companies: Company[]; onChoose: (id: string) => void }>) {
  const { t } = useI18n();
  const st = useTranslations();
  const items = useRowsWithCompanyLogos<Company & { logoUrl?: string }>(companies, logoDomainForCompany);
  const headerColumns = useMemo<HeaderColumn[]>(
    () => [
      { id: 'name', header: st('sweep.entities.fieldName'), width: CHOICE_COLUMN.name },
      { id: 'email', header: st('sweep.entities.fieldEmail'), width: CHOICE_COLUMN.email },
    ],
    [st],
  );
  const renderRow = useCallback(
    (company: Company & { logoUrl?: string }) => (
      <TabListRow key={company.id} label={company.displayName} menuGutter={false} onOpen={() => onChoose(company.id)}>
        <div className={`${CHOICE_COLUMN.name} flex items-center gap-2`}>
          <Avatar className="size-[18px] shrink-0">
            <AvatarImage src={company.avatarUrl || company.logoUrl} alt="" className="object-cover" />
            <AvatarFallback className="bg-gray-200 text-[9px] font-medium text-gray-600 dark:bg-accent dark:text-muted-foreground">
              {(company.displayName.trim()[0] ?? '#').toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="truncate text-sm font-medium text-foreground">{company.displayName}</span>
        </div>
        <span className={`${CHOICE_COLUMN.email} truncate text-sm text-muted-foreground`}>{company.email || '—'}</span>
      </TabListRow>
    ),
    [onChoose],
  );
  return (
    <PanelFrame title={t.browserPanel.customer.several} bodyClassName="p-0">
      <TabListScope>
        <EntityList
          items={items}
          isLoading={false}
          filters={[]}
          hideTopBar
          headerColumns={headerColumns}
          renderRow={renderRow}
        />
      </TabListScope>
    </PanelFrame>
  );
}

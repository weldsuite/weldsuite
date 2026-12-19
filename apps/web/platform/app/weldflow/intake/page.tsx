import { useState } from 'react';
import { usePermissions } from '@weldsuite/permissions/react';
import type { ProjectRequest } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useIntakeFunnel, useIntakeSettings, useMemberNames, useProjectRequest, useProjectRequests } from '@/hooks/queries/use-flow-portfolio-queries';
import { InboxEmptyPane } from '@/app/weldflow/components/inbox-parts';
import { CreateProjectDialog, RequestFormDialog } from './_components/request-dialogs';
import { RequestDetail } from './_components/request-detail';
import { RequestList, filterRequests, requestGroups, type StatusFilter } from './_components/request-list';

/** Intake, laid out as WeldMail's inbox: the requests by status on the left, the selected one in the reading pane; the scoring model is in the Filter menu. */
export default function IntakePage() {
  const i18n = useI18n();
  const { t } = i18n;
  const copy = t.flowPortfolio.intake;
  const { can } = usePermissions();
  const { userId } = useAuth();
  const canManage = can('portfolio:manage');
  const requests = useProjectRequests();
  const funnel = useIntakeFunnel();
  const settings = useIntakeSettings();
  const { nameOf, pictureOf, options } = useMemberNames();
  const [filter, setFilter] = useState<StatusFilter>('open');
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; request: ProjectRequest | null }>({ open: false, request: null });
  const [converting, setConverting] = useState<ProjectRequest | null>(null);
  const detail = useProjectRequest(selected);

  const groups = requestGroups(filterRequests(requests.data ?? [], filter), nameOf, pictureOf, i18n);
  const onBoard = !!userId && (settings.data?.portfolioBoardIds ?? []).includes(userId);
  const paneOpen = selected !== null;
  const select = (id: string | null) => setSelected(id);

  let pane = <InboxEmptyPane title={copy.detail.selectTitle} description={copy.detail.select} />;
  if (selected) {
    pane = (
      <RequestDetail
        request={detail.data}
        isLoading={detail.isLoading}
        isError={detail.isError}
        settings={settings.data}
        canScore={canManage || onBoard}
        canChange={(requestedBy) => canManage || requestedBy === userId}
        nameOf={nameOf}
        onClose={() => select(null)}
        onEdit={(request) => setForm({ open: true, request })}
        onCreateProject={setConverting}
        onDeleted={() => select(null)}
      />
    );
  }

  return (
    <div className="-mx-3 -mt-3 flex min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-background md:-mx-4 md:-mt-4" data-testid="intake">
      <h1 className="sr-only">{copy.title}</h1>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            'w-full flex-shrink-0 overflow-hidden border-gray-200 dark:border-border md:block md:w-[420px] md:border-r',
            paneOpen ? 'hidden' : 'block',
          )}
        >
          <RequestList
            filter={filter}
            onFilterChange={setFilter}
            funnel={funnel.data}
            groups={groups}
            state={requests}
            selectedId={selected}
            onSelect={select}
            settings={settings.data}
            isSettingsError={settings.isError}
            onRetrySettings={() => void settings.refetch()}
            canEditModel={canManage}
            nameOf={nameOf}
            people={options}
            onNewRequest={() => setForm({ open: true, request: null })}
          />
        </div>
        <div className={cn('flex-1 overflow-hidden bg-white dark:bg-background md:block', paneOpen ? 'block' : 'hidden')}>{pane}</div>
      </div>

      <RequestFormDialog open={form.open} request={form.request} onClose={() => setForm({ open: false, request: null })} onSaved={select} />
      <CreateProjectDialog request={converting} onClose={() => setConverting(null)} />
    </div>
  );
}

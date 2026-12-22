/**
 * WeldDesk approvals: the service request steps waiting for a decision, the
 * caller's own, or everyone's for someone who manages the catalogue. Laid out
 * as WeldFlow's My reviews: the list on the left, the selected step in the
 * reading pane with Approve / Reject.
 */

import { useMemo, useState } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useUser } from '@/lib/auth';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';
import { useDeskPendingApprovals, type DeskApprovalScope } from '@/hooks/queries/use-desk-catalog-queries';
import { DeskEmptyPane } from '../components/desk-empty-pane';
import { ApprovalDetail } from './approval-detail';
import { ApprovalList, approvalGroups } from './approval-list';

export function ApprovalsPage() {
  const t = getTranslations('deskCatalog').approvals;
  const { t: i18n } = useI18n();
  const canSeeAll = useCan('welddesk:settings:update');
  const { user } = useUser();
  const me = user?.id ?? null;
  const [scope, setScope] = useState<DeskApprovalScope>('mine');
  const [item, setItem] = useState<string | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const effective: DeskApprovalScope = canSeeAll ? scope : 'mine';
  const approvals = useDeskPendingApprovals(effective);
  const { data: members = [] } = useDeskWorkspaceMembers();
  // The header names the page, as WeldFlow's "WeldFlow › My reviews": the page's own title is for screen readers only.
  useBreadcrumbs([{ label: i18n.helpdesk.dashboard.helpdeskBreadcrumb, href: '/welddesk/inbox' }, { label: t.title }]);
  const nameOf = (userId: string | null) => (userId ? (members.find((m) => m.userId === userId)?.name ?? userId) : null);

  const rows = useMemo(() => approvals.data ?? [], [approvals.data]);
  const filtered = item ? rows.filter((row) => row.catalogItemId === item) : rows;
  const groups = approvalGroups(filtered, { t, me, scope: effective, nameOf });
  // Gone from the list once it is decided (by anyone) or filtered out: the pane closes with it.
  const selected = selectedId ? (filtered.find((row) => row.approvalId === selectedId) ?? null) : null;
  const empty = effective === 'mine' ? t.emptyMine : t.emptyAll;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-background" data-testid="approvals-page">
      <h1 className="sr-only">{t.title}</h1>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            'w-full flex-shrink-0 overflow-hidden border-gray-200 dark:border-border md:block md:w-[420px] md:border-r',
            selected ? 'hidden' : 'block',
          )}
        >
          <ApprovalList
            scope={canSeeAll ? scope : null}
            onScopeChange={(next) => {
              setScope(next);
              setItem(undefined);
              setSelectedId(null);
            }}
            item={item}
            onItemChange={setItem}
            rows={rows}
            groups={groups}
            state={approvals}
            emptyMessage={empty.title}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </div>
        <div className={cn('flex-1 overflow-hidden bg-white dark:bg-background md:block', selected ? 'block' : 'hidden')}>
          {selected ? (
            <ApprovalDetail row={selected} nameOf={nameOf} me={me} canManage={canSeeAll} onClose={() => setSelectedId(null)} />
          ) : (
            <DeskEmptyPane title={t.selectTitle} description={t.selectDescription} />
          )}
        </div>
      </div>
    </div>
  );
}

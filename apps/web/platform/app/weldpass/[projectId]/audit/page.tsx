/** The WeldPass audit trail for one project. */

import { useMemo, useState } from 'react';
import { ScrollText, SearchX } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { useTranslations } from '@weldsuite/i18n/client';
import type { WeldPassAuditEvent } from '@weldsuite/app-api-client/domains/weldpass';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { useParams } from '@/lib/router';
import { useWeldPassAudit } from '@/hooks/queries/use-weldpass-queries';
import { useMemberNames } from '@/hooks/queries/use-flow-portfolio-queries';
import { humanizeAuditAction, projectAuditActionKey } from '../../lib/audit-actions';
import { emptyIcon } from '../../components/page-kit';
import { TimeAgo } from '../../components/shared';
import { ProjectPage } from '../components/project-page';

/** Actions worth flagging at a glance. */
const TONES: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  'secret.revealed': 'outline',
  'secret.exported': 'outline',
  'secret.deleted': 'destructive',
  'project.deleted': 'destructive',
  'credential.deleted': 'destructive',
  'sync.failed': 'destructive',
  'sync.pushed': 'default',
};

export default function WeldPassAuditPage() {
  const t = useTranslations();
  const { projectId } = useParams() as { projectId: string };
  const { data: events, isLoading, error } = useWeldPassAudit(projectId);
  const [query, setQuery] = useState('');
  const { nameOf } = useMemberNames();
  const actionText = (action: string) => {
    const key = projectAuditActionKey(action);
    return key ? t(key) : humanizeAuditAction(action);
  };

  // The toolbar sits above the tabs, outside the list, so the search is
  // applied here rather than by the list.
  const visibleEvents = useMemo(() => {
    const all = events ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter((event) =>
      [event.action, actionText(event.action), nameOf(event.actorId), event.targetKey].some((value) =>
        value?.toLowerCase().includes(needle),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actionText and nameOf only read t and the member list
  }, [events, query, nameOf]);
  const isSearchMiss = visibleEvents.length === 0 && (events?.length ?? 0) > 0;

  const columns: ColumnDef<WeldPassAuditEvent>[] = [
    {
      id: 'action',
      header: t('weldpass.audit.table.action'),
      width: 'flex-1 @[640px]/list:w-[240px] @[640px]/list:flex-none',
      render: (event) => (
        // Left aligned and free to wrap: a long action keeps its first words.
        <Badge variant={TONES[event.action] ?? 'secondary'} className="max-w-full justify-start whitespace-normal text-left" title={event.action}>
          {actionText(event.action)}
        </Badge>
      ),
    },
    {
      id: 'target',
      header: t('weldpass.audit.table.target'),
      // Under the action while the list is too narrow for both, with the person beside it.
      width: 'order-last basis-full @[640px]/list:order-none @[640px]/list:min-w-[140px] @[640px]/list:flex-1 @[640px]/list:basis-0',
      headerClassName: 'hidden @[640px]/list:block',
      render: (event) => (
        <span className="flex min-w-0 items-baseline gap-2 text-xs">
          {event.targetKey ? (
            <span className="truncate font-mono" title={event.targetKey}>
              {event.targetKey}
            </span>
          ) : (
            <span className="hidden text-muted-foreground @[640px]/list:inline">—</span>
          )}
          <span className="shrink-0 text-muted-foreground @[780px]/list:hidden">{nameOf(event.actorId)}</span>
        </span>
      ),
    },
    {
      id: 'actor',
      header: t('weldpass.audit.table.actor'),
      width: 'hidden shrink-0 @[780px]/list:block @[780px]/list:w-[160px]',
      render: (event) => (
        <span className="block truncate text-sm" title={event.actorId}>
          {nameOf(event.actorId)}
        </span>
      ),
    },
    {
      id: 'ip',
      header: t('weldpass.audit.table.ip'),
      width: 'hidden shrink-0 @[1000px]/list:block @[1000px]/list:w-[130px]',
      render: (event) => (
        <span className="text-xs text-muted-foreground">{event.ip ?? '—'}</span>
      ),
    },
    {
      id: 'when',
      header: t('weldpass.audit.table.when'),
      width: 'w-[110px] shrink-0',
      render: (event) => (
        <span className="text-xs">
          <TimeAgo value={event.createdAt} />
        </span>
      ),
    },
  ];

  return (
    <ProjectPage
      projectId={projectId}
      section="audit"
      toolbar={{
        search: query,
        onSearchChange: setQuery,
        searchPlaceholder: t('weldpass.audit.searchPlaceholder'),
      }}
    >
      <PanelEntityList<WeldPassAuditEvent>
        items={visibleEvents}
        isLoading={isLoading}
        error={error}
        columns={columns}
        rowClassName="flex-wrap gap-y-1.5 @[640px]/list:flex-nowrap"
        hideTopBar
        emptyState={
          isSearchMiss
            ? {
                icon: emptyIcon(SearchX),
                title: t('weldpass.audit.noResultsTitle'),
                description: t('weldpass.audit.noResultsDescription'),
              }
            : {
                icon: emptyIcon(ScrollText),
                title: t('weldpass.audit.emptyTitle'),
                description: t('weldpass.audit.subtitle'),
              }
        }
      />
    </ProjectPage>
  );
}

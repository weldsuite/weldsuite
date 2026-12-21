/**
 * "Your own phone system" on the WeldDesk phone settings page: the connected
 * SIP trunks / PBXes (Xelion, Dstny, ...) as a settings table, a wizard to
 * connect one and a dialog to manage it. Its numbers also show in the numbers
 * list above, labelled with their phone system.
 */

import { useState } from 'react';
import { Plus, Settings2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { getLocale } from '@weldsuite/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';
import { useDeskSipTrunks, type DeskSipTrunk } from '@/hooks/queries/use-desk-sip-trunk-queries';
import { getTranslations } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { ConnectSipTrunkDialog } from './connect-sip-trunk-dialog';
import { ManageSipTrunkDialog } from './manage-sip-trunk-dialog';

export function SipTrunksSection() {
  const t = getTranslations('deskSipTrunks');
  const canEdit = useCan('settings:manage');
  const trunks = useDeskSipTrunks();
  const [connecting, setConnecting] = useState(false);
  const [managingId, setManagingId] = useState<string | null>(null);
  // Read from the live list, so the dialog follows edits.
  const managing = trunks.data?.find((trunk) => trunk.id === managingId) ?? null;

  const columns: ListTableColumn<DeskSipTrunk>[] = [
    {
      id: 'name',
      header: t.list.columns.name,
      width: 'min-w-[160px] flex-1',
      cell: (trunk) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{trunk.name}</p>
          <p className="truncate text-xs text-muted-foreground">{t.providers[trunk.provider]}</p>
        </div>
      ),
    },
    {
      id: 'status',
      header: t.list.columns.status,
      width: 'w-[96px]',
      cell: (trunk) => (
        <SoftBadge tone={trunk.status === 'active' ? 'success' : 'warning'}>{t.status[trunk.status]}</SoftBadge>
      ),
    },
    {
      id: 'numbers',
      header: t.list.columns.numbers,
      width: 'w-[80px]',
      cell: (trunk) => <span className="text-sm tabular-nums">{trunk.numbers.length}</span>,
    },
    {
      id: 'lastCall',
      header: t.list.columns.lastCall,
      width: 'w-[150px]',
      cell: (trunk) =>
        trunk.lastInboundAt ? (
          <span className="whitespace-nowrap text-sm tabular-nums">
            {new Date(trunk.lastInboundAt).toLocaleString(getIntlLocale(getLocale()), { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground" title={t.list.noCalls}>
            —
          </span>
        ),
    },
  ];

  const actions: ListTableAction<DeskSipTrunk>[] = [
    { id: 'manage', label: t.list.manage, icon: Settings2, onClick: (trunk) => setManagingId(trunk.id) },
  ];

  let body: React.ReactNode;
  if (trunks.isLoading) {
    body = <SettingsTabListSkeleton header={false} />;
  } else if (trunks.isError) {
    body = <ErrorState message={t.section.loadError} onRetry={() => void trunks.refetch()} />;
  } else {
    body = (
      <div data-testid="sip-trunk-list">
        <ListTable
          columns={columns}
          data={trunks.data ?? []}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(trunk) => trunk.id}
          onRowClick={(trunk) => setManagingId(trunk.id)}
          rowLabel={(trunk) => t.list.manageFor.replace('{name}', trunk.name)}
          actions={actions}
          emptyMessage={<span className="text-sm">{t.section.emptyTitle}</span>}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <section className="space-y-4" data-testid="sip-trunks-section">
      {/* The button shares the heading's row, so the description has the full
          width and stays on one line. */}
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">{t.section.title}</h2>
          {canEdit && (
            <Button size="sm" className="shrink-0" onClick={() => setConnecting(true)}>
              <Plus />
              {t.section.connect}
            </Button>
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t.section.description}</p>
      </div>
      {body}
      <ConnectSipTrunkDialog open={connecting} onOpenChange={setConnecting} canEdit={canEdit} />
      <ManageSipTrunkDialog
        trunk={managing}
        onOpenChange={(open) => !open && setManagingId(null)}
        canEdit={canEdit}
      />
    </section>
  );
}

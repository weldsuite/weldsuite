import { useState } from 'react';
import { ArrowRight, Pencil, Plus, RefreshCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { useCan } from '@weldsuite/permissions/react';
import type {
  DnsRecordInTheWay,
  DomainForward,
  DomainForwardHost,
} from '@weldsuite/core-api-client/schemas/domain-forwards';
import {
  useDeleteDomainForward,
  useDomainForwards,
  useRefreshDomainForward,
} from '@/hooks/queries/use-host-queries';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { forwardSteps, recordsInTheWay, type ForwardStep } from '../lib/domain-forward';
import { hostErrorMessage } from '../lib/weldreach';
import { DomainForwardDialog } from './domain-forward-dialog';

const PILL = 'inline-flex shrink-0 items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none';

const STATUS = {
  active: { label: 'statusActive', color: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950' },
  pending: { label: 'statusPending', color: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950' },
  failed: { label: 'statusFailed', color: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950' },
} as const;

const STEP_COLOR: Record<ForwardStep, string> = {
  ready: 'text-emerald-700 dark:text-emerald-400',
  waiting: 'text-amber-700 dark:text-amber-400',
  missing: 'text-red-700 dark:text-red-400',
  failed: 'text-red-700 dark:text-red-400',
};

interface DomainForwardsProps {
  domainId: string;
  domainName: string;
  /** WeldHost manages the domain's DNS zone, so it can point names at the redirect service. */
  hasZone: boolean;
}

/**
 * A domain's Forwarding tab, on its page and in its panel: the names that
 * send visitors on, where each stands, and adding, changing and removing them.
 */
export function DomainForwards({ domainId, domainName, hasZone }: Readonly<DomainForwardsProps>) {
  const { t } = useI18n();
  const tf = t.host.domainForwards;
  const canCreate = useCan('weldhost:dns:create') && hasZone;
  const canUpdate = useCan('weldhost:dns:update');
  const canDelete = useCan('weldhost:dns:delete');
  const { data: forwards, isLoading, isError } = useDomainForwards(domainId);
  const refresh = useRefreshDomainForward(domainId);
  const remove = useDeleteDomainForward(domainId);

  /** The open form: a forward to change, or `'new'`. */
  const [editing, setEditing] = useState<DomainForward | 'new' | null>(null);
  const [removing, setRemoving] = useState<DomainForward | null>(null);
  /** A check that found records in the way, to replace on confirmation. */
  const [blocked, setBlocked] = useState<{ id: string; records: DnsRecordInTheWay[] } | null>(null);

  const check = async (id: string, replaceRecords = false) => {
    try {
      await refresh.mutateAsync({ id, replaceRecords });
      setBlocked(null);
      toast.success(tf.checked);
    } catch (err) {
      const records = recordsInTheWay(err);
      if (records) setBlocked({ id, records });
      else toast.error(hostErrorMessage(err, tf.checkFailed, t.host.weldReach));
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      setRemoving(null);
      toast.success(tf.removed);
    } catch (err) {
      toast.error(hostErrorMessage(err, tf.removeFailed, t.host.weldReach));
    }
  };

  let note: string | null = null;
  if (!hasZone) note = tf.noZone;
  else if (!canCreate && !canUpdate && !canDelete) note = tf.readOnly;

  return (
    <section aria-label={tf.title} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{tf.description}</p>
        {canCreate && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            {tf.add}
          </Button>
        )}
      </div>

      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {isLoading && <Skeleton className="h-24 w-full rounded-lg" />}
      {isError && <p role="alert" className="text-sm text-destructive">{tf.loadFailed}</p>}
      {forwards?.length === 0 && hasZone && (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">{tf.emptyTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {tf.emptyDescription.replace('{domain}', domainName)}
          </p>
        </div>
      )}

      {forwards && forwards.length > 0 && (
        <ul className="space-y-3">
          {forwards.map((forward) => (
            <ForwardCard
              key={forward.id}
              forward={forward}
              checking={refresh.isPending && refresh.variables?.id === forward.id}
              onCheck={canUpdate ? () => void check(forward.id) : undefined}
              onEdit={canUpdate ? () => setEditing(forward) : undefined}
              onRemove={canDelete ? () => setRemoving(forward) : undefined}
            />
          ))}
        </ul>
      )}

      {editing && (
        <DomainForwardDialog
          domainId={domainId}
          domainName={domainName}
          forward={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={blocked !== null}
        onOpenChange={(open) => { if (!open) setBlocked(null); }}
        title={tf.inTheWayTitle}
        // Spans: the dialog's description is a paragraph.
        description={
          <>
            {tf.inTheWay}
            {blocked?.records.map((record) => (
              <span key={`${record.type} ${record.name} ${record.value}`} className="mt-1 block break-all font-mono text-xs">
                {record.type} {record.name} {record.value}
              </span>
            ))}
          </>
        }
        confirmLabel={tf.replace}
        loading={refresh.isPending}
        onConfirm={() => (blocked ? check(blocked.id, true) : undefined)}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={tf.removeTitle}
        description={tf.removeDescription
          .replace('{hosts}', removing?.hosts.map((host) => host.hostname).join(', ') ?? '')
          .replace('{target}', removing?.targetUrl ?? '')}
        confirmLabel={tf.remove}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={confirmRemove}
      />
    </section>
  );
}

function ForwardCard({
  forward,
  checking,
  onCheck,
  onEdit,
  onRemove,
}: Readonly<{
  forward: DomainForward;
  checking: boolean;
  onCheck?: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
}>) {
  const { t } = useI18n();
  const tf = t.host.domainForwards;
  const status = STATUS[forward.status];
  const from = forward.hosts.map((host) => host.hostname).join(', ');
  const settled = forward.status === 'active' && forward.hosts.every((host) => host.dnsReady);

  return (
    <li className="rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-medium">{from}</p>
          <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
            <ArrowRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <a
              href={forward.targetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 break-all hover:underline"
            >
              {forward.targetUrl}
            </a>
          </p>
          <p className="text-xs text-muted-foreground">
            {forward.statusCode === 301 ? tf.permanent : tf.temporary}
            {' · '}
            {forward.keepPath ? tf.keepPathOn : tf.keepPathOff}
          </p>
        </div>
        <span className={cn(PILL, status.color)}>{tf[status.label]}</span>
      </div>

      {!settled && (
        <div className="mt-3 space-y-2 border-t pt-3">
          {forward.hosts.map((host) => <HostSteps key={host.hostname} host={host} />)}
          {forward.status === 'pending' && (
            <p className="text-xs text-muted-foreground">{tf.pendingHint}</p>
          )}
        </div>
      )}

      {(onCheck || onEdit || onRemove) && (
        <div className="mt-3 flex flex-wrap gap-1">
          {onCheck && !settled && (
            <Button variant="ghost" size="sm" onClick={onCheck} disabled={checking} aria-label={`${tf.check}: ${from}`}>
              <RefreshCcw aria-hidden="true" className={cn(checking && 'motion-safe:animate-spin')} />
              {tf.check}
            </Button>
          )}
          {onEdit && (
            <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`${tf.edit}: ${from}`}>
              <Pencil aria-hidden="true" />
              {tf.edit}
            </Button>
          )}
          {onRemove && (
            <Button variant="ghost" size="sm" onClick={onRemove} aria-label={`${tf.remove}: ${from}`}>
              <Trash2 aria-hidden="true" />
              {tf.remove}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function HostSteps({ host }: Readonly<{ host: DomainForwardHost }>) {
  const { t } = useI18n();
  const tf = t.host.domainForwards;
  const steps = forwardSteps(host);
  return (
    <div className="text-xs">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="min-w-0 break-all font-mono">{host.hostname}</span>
        <span>
          {tf.dns}: <span className={cn('font-medium', STEP_COLOR[steps.dns])}>{tf[steps.dns]}</span>
        </span>
        <span>
          {tf.certificate}:{' '}
          <span className={cn('font-medium', STEP_COLOR[steps.certificate])}>{tf[steps.certificate]}</span>
        </span>
      </p>
      {host.status === 'failed' && host.lastError && (
        <p className="mt-1 break-words text-muted-foreground">{host.lastError}</p>
      )}
    </div>
  );
}

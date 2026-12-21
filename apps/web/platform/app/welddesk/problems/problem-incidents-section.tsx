import { useState } from 'react';
import { toast } from 'sonner';
import { Unlink } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Link } from '@/lib/router';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import { deskLinkErrorMessage, deskLinkRefusal } from '@/hooks/queries/use-desk-link-queries';
import {
  useDeskProblemIncidents,
  useSetDeskConversationProblem,
  type DeskProblem,
} from '@/hooks/queries/use-desk-problem-queries';
import { InboxSection } from '@/app/weldflow/components/inbox-parts';
import { ticketHref } from '../inbox/linked-tickets-section';
import { TicketPickerDialog, customerLabel } from '../inbox/ticket-picker-dialog';

interface ProblemIncidentsSectionProps {
  problem: DeskProblem;
  canUpdate: boolean;
  /** The ticket picker, opened from the reading pane's action bar. */
  picking: boolean;
  onPickingChange: (open: boolean) => void;
}

/**
 * The tickets linked to a problem, in the reading pane: a bordered list as the
 * approval steps are, each ticket opening in the inbox, with unlinking and the
 * ticket picker for linking.
 */
export function ProblemIncidentsSection({ problem, canUpdate, picking, onPickingChange }: Readonly<ProblemIncidentsSectionProps>) {
  const all = getTranslations('deskProblems');
  const t = all.detail.incidents;
  const refusals = all.refusals as Record<string, string>;
  const { data: incidents, isLoading, isError, refetch } = useDeskProblemIncidents(problem.id);
  const setProblem = useSetDeskConversationProblem();
  const [notice, setNotice] = useState<string | null>(null);
  const closed = problem.status === 'closed';

  const refusalText = (err: unknown) => {
    const reason = deskLinkRefusal(err);
    return (reason ? refusals[reason] : undefined) ?? deskLinkErrorMessage(err) ?? t.failed;
  };

  const link = (picked: DeskConversation) =>
    setProblem.mutate(
      { id: picked.id, problemId: problem.id },
      {
        onSuccess: () => {
          setNotice(null);
          onPickingChange(false);
          toast.success(t.linked);
        },
        onError: (err) => setNotice(refusalText(err)),
      },
    );

  const unlink = (id: string) =>
    setProblem.mutate(
      { id, problemId: null },
      { onSuccess: () => toast.success(t.unlinked), onError: (err) => toast.error(refusalText(err)) },
    );

  const counts = t.openCount.replace('{open}', String(problem.openIncidentCount)).replace('{total}', String(problem.incidentCount));

  return (
    <InboxSection title={`${t.title} · ${counts}`}>
      {closed ? (
        <InfoBanner variant="info" className="mb-3 max-w-3xl">
          {all.detail.closedNotice}
        </InfoBanner>
      ) : null}
      {isLoading ? (
        <div className="max-w-3xl space-y-3 rounded-lg border border-gray-200 p-3 dark:border-border" role="status">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-32" />
        </div>
      ) : null}
      {isError ? <ErrorState message={all.detail.loadError} onRetry={() => void refetch()} /> : null}
      {incidents && incidents.length === 0 ? <p className="text-muted-foreground">{t.empty}</p> : null}
      {incidents && incidents.length > 0 ? (
        <ul
          className="max-w-3xl divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 dark:divide-border dark:border-border"
          data-testid="desk-problem-incidents"
        >
          {incidents.map((ticket) => {
            const open = ticket.state === 'open';
            return (
              <li key={ticket.id} className="flex items-center gap-3 px-3 py-2" data-testid="desk-problem-incident">
                <span
                  className={cn('size-2 flex-shrink-0 rounded-full', open ? 'bg-emerald-500' : 'bg-muted-foreground/40')}
                  aria-hidden
                />
                <Link
                  href={ticketHref(ticket)}
                  className="min-w-0 flex-1 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  title={t.openTicket.replace('{number}', String(ticket.conversationNumber))}
                >
                  <span className="block truncate font-medium text-foreground hover:text-primary">
                    <span className="text-muted-foreground">#{ticket.conversationNumber}</span> {ticket.title || t.untitled}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {open ? t.open : t.closed} · {customerLabel(ticket)}
                  </span>
                </Link>
                {canUpdate ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 flex-shrink-0 text-muted-foreground"
                    onClick={() => unlink(ticket.id)}
                    disabled={setProblem.isPending}
                    aria-label={`${t.unlink} #${ticket.conversationNumber}`}
                    title={t.unlink}
                  >
                    <Unlink className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <TicketPickerDialog
        open={picking}
        onOpenChange={(open) => {
          onPickingChange(open);
          if (!open) setNotice(null);
        }}
        title={t.linkTitle}
        description={t.linkDescription}
        exclude={(incidents ?? []).map((ticket) => ticket.id)}
        disabled={setProblem.isPending}
        notice={notice ? <InfoBanner variant="warning">{notice}</InfoBanner> : undefined}
        onPick={link}
      />
    </InboxSection>
  );
}

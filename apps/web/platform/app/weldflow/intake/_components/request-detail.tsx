import { useEffect, useState } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import type { FlowWorkspaceSettings, ProjectRequestDetail } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useDeleteProjectRequest, useScoreProjectRequest, useSubmitProjectRequest } from '@/hooks/queries/use-flow-portfolio-queries';
import { INBOX_INDENT, InboxActionBar, InboxActionButton, InboxChip, InboxDate, InboxSection } from '@/app/weldflow/components/inbox-parts';
import { formatDay, intlLocaleOf } from '../../workload/capacity/_lib/capacity';
import { formatMoney, paybackMonths } from '../_lib/intake';
import { STATUS_COLORS } from './request-list';

interface RequestDetailProps {
  request: ProjectRequestDetail | undefined;
  isLoading: boolean;
  isError: boolean;
  settings: FlowWorkspaceSettings | undefined;
  /** May rate the criteria: the board, or `portfolio:manage`. */
  canScore: boolean;
  /** May edit, submit and delete: whoever filed it, or `portfolio:manage`. */
  canChange: (requestedBy: string) => boolean;
  nameOf: (id: string) => string;
  onClose: () => void;
  onEdit: (request: ProjectRequestDetail) => void;
  onCreateProject: (request: ProjectRequestDetail) => void;
  onDeleted: () => void;
}

function RatingButtons({ value, label, disabled, onPick }: Readonly<{ value: number | null; label: string; disabled: boolean; onPick: (v: number) => void }>) {
  const { t, format } = useI18n();
  return (
    <div role="group" aria-label={format(t.flowPortfolio.intake.detail.rate, { label })} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((v) => (
        <button
          key={v}
          type="button"
          disabled={disabled}
          aria-pressed={value === v}
          onClick={() => onPick(v)}
          className={cn(
            'size-6 rounded text-xs font-medium',
            value === v ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground/70 enabled:hover:bg-muted/70',
          )}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

function decisionVariant(decision: string): 'destructive' | 'outline' | 'secondary' {
  if (decision === 'rejected') return 'destructive';
  if (decision === 'pending') return 'outline';
  return 'secondary';
}

/** One request in WeldMail's reading pane: the subject row, who filed it, the case, the score, and the next steps as the action bar. */
export function RequestDetail({
  request,
  isLoading,
  isError,
  settings,
  canScore,
  canChange,
  nameOf,
  onClose,
  onEdit,
  onCreateProject,
  onDeleted,
}: Readonly<RequestDetailProps>) {
  const { t, language, format } = useI18n();
  const copy = t.flowPortfolio.intake.detail;
  const locale = intlLocaleOf(language);
  const score = useScoreProjectRequest();
  const submit = useSubmitProjectRequest();
  const remove = useDeleteProjectRequest();
  const [confirming, setConfirming] = useState(false);

  // The dialog belongs to one request: never carry it over to the next one that is selected.
  useEffect(() => {
    setConfirming(false);
  }, [request?.id]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center" role="status">
        <div className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
      </div>
    );
  }
  if (isError || !request) {
    return (
      <p role="alert" className="p-6 text-sm text-destructive">
        {t.flowPortfolio.common.loadFailed}
      </p>
    );
  }

  const open = request.status === 'new' || request.status === 'assessing';
  const mine = canChange(request.requestedBy);
  const rateable = canScore && open;
  const boardEmpty = (settings?.portfolioBoardIds.length ?? 0) === 0;
  const requester = nameOf(request.requestedBy);
  const months = paybackMonths(request.estimatedCost, request.estimatedValue);
  let desired: string | null = null;
  if (request.desiredStart) {
    const from = formatDay(request.desiredStart, locale);
    desired = request.desiredEnd ? format(copy.desired, { from, to: formatDay(request.desiredEnd, locale) }) : format(copy.desiredFrom, { from });
  }
  const facts: Array<[string, string]> = [
    [copy.score, request.score === null ? '–' : String(Math.round(request.score))],
    [copy.cost, formatMoney(request.estimatedCost, locale)],
    [copy.value, formatMoney(request.estimatedValue, locale)],
    ...(months === null ? [] : [[copy.payback, format(copy.paybackMonths, { months })] as [string, string]]),
  ];

  const rate = (key: string, value: number) => {
    const keys = new Set(request.breakdown.map((line) => line.key));
    const scores = Object.fromEntries(Object.entries({ ...request.scores, [key]: value }).filter(([k]) => keys.has(k)));
    score.mutate({ id: request.id, input: { scores } }, { onSuccess: () => toast.success(copy.scored), onError: () => toast.error(t.flowPortfolio.common.saveFailed) });
  };

  const canSubmit = request.status === 'new' && mine;
  const canEdit = mine && open;
  const canDelete = mine && request.status !== 'converted';
  const hasActions = canSubmit || request.status === 'approved' || canEdit || canDelete;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background" data-testid="request-detail">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-border md:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-1 flex-shrink-0 rounded-md p-1.5 transition-colors hover:bg-gray-100 md:hidden"
            onClick={onClose}
            aria-label={t.flowPortfolio.common.close}
          >
            <ChevronLeft className="size-5 text-gray-600 dark:text-muted-foreground" />
          </Button>
          <HeaderIconButton label={t.flowPortfolio.common.close} onClick={onClose} className="hidden md:flex">
            <X />
          </HeaderIconButton>
          <h2 className="min-w-24 truncate text-sm font-semibold text-gray-900 dark:text-foreground md:ml-1 md:text-lg" title={request.title}>
            {request.title}
          </h2>
          <div className="hidden flex-shrink-0 items-center gap-1 md:flex">
            <InboxChip label={t.flowPortfolio.intake.status[request.status]} color={STATUS_COLORS[request.status]} />
            <span className="text-xs text-muted-foreground">{request.code}</span>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-3 pb-2 pt-5 md:px-4">
          <div className="flex items-center gap-3">
            <MemberAvatar
              name={requester}
              userId={request.requestedBy}
              className="size-7 flex-shrink-0"
              fallbackClassName="text-white font-semibold text-sm"
              fallbackStyle={{ backgroundColor: getAvatarColor(requester) }}
              alt={requester}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{requester}</p>
              {desired ? <p className="truncate text-xs text-muted-foreground">{desired}</p> : null}
            </div>
            <InboxDate value={request.submittedAt ?? request.createdAt} />
          </div>
        </div>

        <div className={cn('space-y-5 pb-6 text-sm leading-relaxed text-gray-700 dark:text-foreground', INBOX_INDENT)}>
          {request.businessCase ? <p className="whitespace-pre-line">{request.businessCase}</p> : null}

          <dl className="grid max-w-xl grid-cols-2 gap-2 sm:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label} className="rounded-lg border border-gray-200 px-3 py-2 dark:border-border">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums text-foreground">{value}</dd>
              </div>
            ))}
          </dl>

          <InboxSection title={copy.howScoreAddsUp}>
            <ul className="flex max-w-xl flex-col gap-2.5">
              {request.breakdown.map((line) => (
                <li key={line.key} className="grid grid-cols-[130px_minmax(0,1fr)_56px] items-center gap-x-3 gap-y-1.5 text-[13px]">
                  <span>
                    {line.label} <span className="text-muted-foreground">{line.weight}%</span>
                  </span>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${line.points === null ? 0 : Math.round((line.points / line.weight) * 100)}%` }} />
                  </div>
                  <span className="text-right text-xs font-medium tabular-nums">
                    {line.points === null ? copy.notRated : format(copy.points, { points: line.points, max: line.weight })}
                  </span>
                  {rateable ? (
                    <div className="col-start-2 col-end-4">
                      <RatingButtons value={line.value} label={line.label} disabled={score.isPending} onPick={(v) => rate(line.key, v)} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </InboxSection>

          <InboxSection title={copy.fit}>
            <p className="mb-2 text-xs text-muted-foreground">
              {format(copy.fitNote, { from: formatDay(request.fitWindow.from, locale), to: formatDay(request.fitWindow.to, locale) })}
            </p>
            {request.fit.length === 0 ? <p className="text-muted-foreground">{copy.noNeeds}</p> : null}
            <ul className="flex max-w-xl flex-col gap-1.5">
              {request.fit.map((fit) => (
                <li key={fit.skill} className="grid grid-cols-[130px_minmax(0,1fr)] items-baseline gap-3 text-[13px]">
                  <span>{fit.skill}</span>
                  <span className={cn(fit.short ? 'font-medium text-orange-700 dark:text-orange-300' : 'text-green-700 dark:text-green-300')}>
                    {fit.needHoursPerWeek === null
                      ? format(copy.fitFreeNoNeed, { free: fit.freeHoursPerWeek })
                      : format(copy.fitFree, { free: fit.freeHoursPerWeek, need: fit.needHoursPerWeek })}
                    {fit.short ? ` · ${format(copy.fitShort, { weeks: fit.shortWeeks, total: fit.weeks })}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </InboxSection>

          <InboxSection title={copy.board}>
            {request.approvals.length === 0 ? <p className="text-muted-foreground">{copy.boardEmpty}</p> : null}
            <ul className="max-w-xl space-y-3">
              {request.approvals.map((answer) => {
                const name = nameOf(answer.approverId);
                return (
                  <li key={answer.id} className="flex items-start gap-2.5">
                    <MemberAvatar
                      name={name}
                      userId={answer.approverId}
                      className="mt-0.5 size-6 flex-shrink-0"
                      fallbackClassName="text-white font-semibold text-[10px]"
                      fallbackStyle={{ backgroundColor: getAvatarColor(name) }}
                      alt={name}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{name}</p>
                      {answer.roleLabel || answer.decidedAt ? (
                        <p className="text-xs text-muted-foreground">
                          {[answer.roleLabel, answer.decidedAt ? formatDay(answer.decidedAt.slice(0, 10), locale) : null].filter(Boolean).join(' · ')}
                        </p>
                      ) : null}
                      {answer.note ? <p className="mt-0.5 text-[13px]">{answer.note}</p> : null}
                    </div>
                    <Badge variant={decisionVariant(answer.decision)}>{copy.decision[answer.decision as keyof typeof copy.decision] ?? answer.decision}</Badge>
                  </li>
                );
              })}
            </ul>
            {request.status === 'assessing' ? <p className="mt-2 text-xs text-muted-foreground">{copy.myReviews}</p> : null}
          </InboxSection>

          {request.status === 'converted' ? <p className="text-muted-foreground">{copy.converted}</p> : null}
          {canSubmit && boardEmpty ? <p className="text-xs text-muted-foreground">{copy.noBoard}</p> : null}
        </div>
      </div>

      {/* WeldMail's Reply / Forward bar, with the request's next steps: pinned to the bottom of the pane */}
      {hasActions ? (
        <InboxActionBar pinned>
          {canSubmit ? (
            <InboxActionButton
              label={copy.submit}
              disabled={boardEmpty || submit.isPending}
              onClick={() => submit.mutate(request.id, { onSuccess: () => toast.success(copy.submitted), onError: () => toast.error(t.flowPortfolio.common.saveFailed) })}
            />
          ) : null}
          {request.status === 'approved' ? <InboxActionButton label={copy.createProject} onClick={() => onCreateProject(request)} /> : null}
          {canEdit ? <InboxActionButton label={copy.edit} onClick={() => onEdit(request)} /> : null}
          {canDelete ? <InboxActionButton label={copy.delete} onClick={() => setConfirming(true)} /> : null}
        </InboxActionBar>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={copy.deleteTitle}
        description={copy.deleteBody}
        confirmLabel={copy.delete}
        cancelLabel={t.flowPortfolio.common.cancel}
        variant="destructive"
        onConfirm={async () => {
          await remove.mutateAsync(request.id);
          setConfirming(false);
          onDeleted();
        }}
      />
    </div>
  );
}

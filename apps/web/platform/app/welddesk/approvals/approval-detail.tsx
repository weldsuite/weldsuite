/**
 * One waiting approval step in the reading pane, laid out as WeldFlow's review
 * detail: the subject row, who asked, the request's steps, and the Approve /
 * Reject bar that opens WeldMail's reply box for a comment.
 */

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, ChevronDown, ChevronLeft, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import {
  useDecideDeskApproval,
  useDeskConversationRequest,
  type DeskApprovalDecision,
  type DeskConversationRequest,
  type DeskPendingApproval,
} from '@/hooks/queries/use-desk-catalog-queries';
import {
  INBOX_INDENT,
  InboxActionBar,
  InboxActionButton,
  InboxActionLink,
  InboxChip,
  InboxDate,
  InboxSection,
} from '@/app/weldflow/components/inbox-parts';
import { failureMessage } from '@/app/welddesk/inbox/service-request-section';
import { approverLine, itemColor, itemName, stepLine } from './approval-list';

type Step = DeskConversationRequest['approvals'][number];

/** Each step's state in a label colour, as WeldFlow colours its approvers' answers. */
const STEP_COLORS: Record<Step['status'], string> = {
  waiting: '#6B7280',
  pending: '#F59E0B',
  approved: '#22C55E',
  rejected: '#EF4444',
  skipped: '#6B7280',
};

const DECISIONS: readonly DeskApprovalDecision[] = ['approved', 'rejected'];
const DECISION_ICON: Record<DeskApprovalDecision, typeof Check> = { approved: Check, rejected: X };

const commentSchema = z.object({ comment: z.string().max(2000) });
type CommentValues = z.infer<typeof commentSchema>;

interface ApprovalDetailProps {
  row: DeskPendingApproval;
  nameOf: (userId: string | null) => string | null;
  /** The signed-in member. */
  me: string | null;
  /** A catalogue manager decides every step, not only their own. */
  canManage: boolean;
  onClose: () => void;
}

export function ApprovalDetail({ row, nameOf, me, canManage, onClose }: Readonly<ApprovalDetailProps>) {
  const { t: i18n } = useI18n();
  const catalog = getTranslations('deskCatalog');
  const t = catalog.approvals;
  const tr = catalog.request;
  const { data: request, isLoading } = useDeskConversationRequest(row.conversationId);
  const decide = useDecideDeskApproval();
  const form = useForm<CommentValues>({ resolver: zodResolver(commentSchema), defaultValues: { comment: '' } });
  /** The answer being written, as WeldMail's reply box: null while only the buttons show. */
  const [mode, setMode] = useState<DeskApprovalDecision | null>(null);

  useEffect(() => {
    form.reset({ comment: '' });
    setMode(null);
  }, [row.approvalId, form]);

  const requester = row.requesterName ?? t.unknownRequester;
  const approver = nameOf(row.approverId);
  const myName = nameOf(me) ?? '';
  const mayDecide = Boolean((me && row.approverId === me) || canManage);
  const label = itemName(row, t);
  const title = row.title ?? label;
  const context = [stepLine(row, t), approverLine(approver, t)].filter(Boolean);
  const decisionLabel = { approved: tr.approve, rejected: tr.reject };
  const ModeIcon = mode ? DECISION_ICON[mode] : Check;

  const closeAnswer = () => {
    form.reset({ comment: '' });
    setMode(null);
  };

  const send = () => {
    if (!mode) return;
    const decision = mode;
    void form.handleSubmit(({ comment }) => {
      decide.mutate(
        { conversationId: row.conversationId, decision, comment },
        {
          onSuccess: () => {
            toast.success(decision === 'approved' ? tr.toast.approved : tr.toast.rejected);
            onClose();
          },
          onError: (error) => toast.error(failureMessage(error, tr)),
        },
      );
    })();
  };

  const commentError = form.formState.errors.comment?.message;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background" data-testid="approval-detail">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-border md:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-1 flex-shrink-0 rounded-md p-1.5 transition-colors hover:bg-gray-100 @4xl/list-detail:hidden"
            onClick={onClose}
            aria-label={i18n.common.actions.close}
          >
            <ChevronLeft className="size-5 text-gray-600 dark:text-muted-foreground" />
          </Button>
          <h2 className="min-w-24 truncate text-sm font-semibold text-gray-900 dark:text-foreground md:text-lg" title={title}>
            {title}
          </h2>
          <div className="hidden flex-shrink-0 items-center gap-1 md:flex">
            <InboxChip label={label} color={itemColor(row, t)} />
            <span className="text-xs text-muted-foreground">#{row.conversationNumber}</span>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-3 pb-2 pt-5 md:px-4">
          <div className="flex items-center gap-3">
            <MemberAvatar
              name={requester}
              className="size-7 flex-shrink-0"
              fallbackClassName="text-white font-semibold text-sm"
              fallbackStyle={{ backgroundColor: getAvatarColor(requester) }}
              alt={requester}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{requester}</p>
              <p className="truncate text-xs text-muted-foreground">{context.join(' · ')}</p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-0.5 text-muted-foreground">
              <InboxDate value={row.requestedAt} />
            </div>
          </div>
        </div>

        <div className={`space-y-5 pb-6 text-sm leading-relaxed text-gray-700 dark:text-foreground ${INBOX_INDENT}`}>
          {request?.item?.deliveryEstimate ? (
            <p className="text-muted-foreground">{tr.deliveryEstimate.replace('{estimate}', request.item.deliveryEstimate)}</p>
          ) : null}

          <InboxSection title={t.stepsTitle}>
            {isLoading ? (
              <output className="block max-w-3xl space-y-3 rounded-lg border border-gray-200 p-3 dark:border-border">
                <span className="sr-only">{i18n.common.labels.loading}</span>
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
              </output>
            ) : (
              <StepList steps={request?.approvals ?? []} nameOf={nameOf} />
            )}
          </InboxSection>
        </div>
      </div>

      {/* WeldMail's Reply / Forward bar, pinned to the bottom of the pane: the reply box takes its place while it is open */}
      {mode ? null : (
        <InboxActionBar pinned>
          {mayDecide
            ? DECISIONS.map((decision) => (
                <InboxActionButton key={decision} label={decisionLabel[decision]} onClick={() => setMode(decision)} data-testid={`approval-${decision}`} />
              ))
            : null}
          <InboxActionLink
            label={t.open.replace('{number}', String(row.conversationNumber))}
            href={`/welddesk/inbox/${row.conversationId}`}
            data-testid="approval-open"
          />
        </InboxActionBar>
      )}

      {/* WeldMail's reply box, in the bar's place: your avatar beside it, the answer as its mode, the comment, and the send button */}
      {mayDecide && mode ? (
        <div className="flex flex-shrink-0 items-start gap-3 border-t border-gray-200 bg-white px-3 py-3 dark:border-border dark:bg-background md:px-4">
          <MemberAvatar
            userId={me ?? undefined}
            name={myName}
            className="size-7 flex-shrink-0"
            fallbackClassName="text-white text-sm font-medium"
            fallbackStyle={{ backgroundColor: getAvatarColor(myName) }}
            alt={myName}
          />
          <form
            className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-sm has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-[3px] has-[textarea:focus-visible]:ring-ring/50"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
            noValidate
          >
            <div className="flex items-center gap-2 py-1.5 pl-2 pr-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" type="button" title={decisionLabel[mode]} aria-label={decisionLabel[mode]} className="h-8 gap-1">
                    <ModeIcon className="size-4" aria-hidden />
                    <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  {DECISIONS.map((decision) => {
                    const Icon = DECISION_ICON[decision];
                    return (
                      <DropdownMenuItem key={decision} onClick={() => setMode(decision)}>
                        <Icon /> {decisionLabel[decision]}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="flex min-w-0 items-center gap-1.5 text-sm text-foreground">
                <MemberAvatar
                  name={requester}
                  className="size-5 flex-shrink-0"
                  fallbackClassName="text-white text-[9px] font-semibold"
                  fallbackStyle={{ backgroundColor: getAvatarColor(requester) }}
                  alt=""
                />
                <span className="truncate">{requester}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="ml-auto size-7 text-muted-foreground"
                onClick={closeAnswer}
                title={tr.decision.cancel}
                aria-label={tr.decision.cancel}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            <label htmlFor="approval-comment" className="sr-only">
              {tr.decision.commentLabel}
            </label>
            {/* The box around it shows the focus ring: the borderless field itself has none. */}
            <Textarea
              id="approval-comment"
              autoFocus
              placeholder={tr.decision.description}
              className="min-h-28 resize-none rounded-none border-0 bg-transparent px-4 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
              {...form.register('comment')}
              onKeyDown={(event) => {
                // Ctrl+Enter (Cmd+Enter on a Mac) sends, as in WeldMail.
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  send();
                }
              }}
              aria-invalid={!!commentError}
            />
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              {commentError ? (
                <p role="alert" className="text-xs text-destructive">
                  {commentError}
                </p>
              ) : (
                <span />
              )}
              <Button
                type="submit"
                size="sm"
                variant={mode === 'rejected' ? 'destructive' : 'default'}
                className="ml-1 !px-3"
                disabled={decide.isPending}
                title="Ctrl+Enter" // i18n-ignore: keyboard shortcut
                data-testid="approval-send"
              >
                {decide.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {decisionLabel[mode]}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

/** The request's approval steps in order, as a bordered list: who decides each, where it stands, and the comment. */
function StepList({ steps, nameOf }: Readonly<{ steps: Step[]; nameOf: (userId: string | null) => string | null }>) {
  const tr = getTranslations('deskCatalog').request;
  if (steps.length === 0) return <p className="text-muted-foreground">{tr.noApproval}</p>;
  return (
    <ol className="max-w-3xl divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 dark:divide-border dark:border-border" data-testid="approval-steps">
      {steps.map((step) => {
        const approver = nameOf(step.approverId);
        const decidedBy = step.decidedAt ? nameOf(step.decidedById) : null;
        return (
          <li key={step.id} className="flex items-start gap-3 px-3 py-2.5" data-testid="approval-step">
            <span className="mt-0.5 flex size-5 flex-shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium tabular-nums text-muted-foreground">
              {step.stepIndex + 1}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="truncate font-medium text-foreground">{step.stepName || tr.step.replace('{number}', String(step.stepIndex + 1))}</p>
              <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {approver ? (
                  <MemberAvatar
                    userId={step.approverId ?? undefined}
                    name={approver}
                    className="size-4 flex-shrink-0"
                    fallbackClassName="text-white font-semibold text-[8px]"
                    fallbackStyle={{ backgroundColor: getAvatarColor(approver) }}
                    alt=""
                  />
                ) : null}
                <span className="truncate">
                  {approver ?? tr.noApprover}
                  {decidedBy ? ` · ${tr.decidedBy.replace('{name}', decidedBy)}` : ''}
                </span>
              </p>
              {step.comment ? <p className="whitespace-pre-wrap break-words text-xs italic text-muted-foreground">“{step.comment}”</p> : null}
            </div>
            <InboxChip label={tr.stepStatus[step.status]} color={STEP_COLORS[step.status]} />
          </li>
        );
      })}
    </ol>
  );
}

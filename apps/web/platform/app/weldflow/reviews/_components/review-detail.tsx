import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Ban, Check, ChevronDown, ChevronLeft, ListChecks, Loader2, Reply, X } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { ApprovalAnswer, ReviewItem } from '@weldsuite/app-api-client/domains/flow-approvals';
import { MemberAvatar } from '@/components/member-avatar';
import { useAuth } from '@/lib/auth';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { useI18n } from '@/lib/i18n/provider';
import { useDecideReview } from '@/hooks/queries/use-flow-approvals-queries';
import { answersFor, decideFormSchema, noteRequired, ruleText, type DecideFormValues } from '@/app/weldflow/_approvals/lib';
import { formatDate, formatMoney } from '@/app/weldflow/_approvals/format';
import { INBOX_INDENT, InboxActionBar, InboxActionButton, InboxChip, InboxDate, InboxSection } from '@/app/weldflow/components/inbox-parts';
import { TYPE_COLORS } from './review-list';
import { ApproversTable } from './approvers-table';

interface ReviewDetailProps {
  review: ReviewItem;
  nameOf: (userId: string | null | undefined) => string;
  onClose: () => void;
  /** Answered reviews (Done) and other people's rows show no answer form. */
  readOnly?: boolean;
}

/** What a change does to a linked record, in a label colour like the list's type labels. */
const RELATION_COLORS: Record<ReviewItem['links'][number]['relation'], string> = {
  moves: '#3B82F6',
  adds: '#22C55E',
  removes: '#EF4444',
};

const DECISION_BUTTON: Record<ApprovalAnswer, { key: 'approve' | 'approveConditions' | 'decline' | 'askInfo'; icon: typeof Check }> = {
  approved: { key: 'approve', icon: Check },
  approved_with_conditions: { key: 'approveConditions', icon: ListChecks },
  rejected: { key: 'decline', icon: Ban },
  info_requested: { key: 'askInfo', icon: Reply },
};

/** One review in WeldMail's reading pane: the subject row, who asked, the request, and the answer bar. */
export function ReviewDetail({ review, nameOf, onClose, readOnly = false }: Readonly<ReviewDetailProps>) {
  const { t, language, format } = useI18n();
  const copy = t.flowApprovals.reviews;
  const decide = useDecideReview();
  const form = useForm<DecideFormValues>({
    resolver: zodResolver(decideFormSchema(copy.detail.commentRequired)),
    defaultValues: { decision: 'approved', note: '' },
  });

  const { userId } = useAuth();
  /** The answer being written, as WeldMail's reply box: null while only the buttons show. */
  const [mode, setMode] = useState<ApprovalAnswer | null>(null);

  useEffect(() => {
    form.reset({ decision: 'approved', note: '' });
    setMode(null);
  }, [review.id, form]);

  const currency = review.impacts.find((impact) => impact.kind === 'cost')?.currency ?? null;
  const why = ruleText(review.rule, copy.rules, format, (value) => formatMoney(value, currency, language));
  const canAnswer = !readOnly && review.decision === 'pending' && review.actionable;
  const answers = answersFor(review);
  const requester = nameOf(review.requestedBy);
  const context = [
    review.projectName ? format(copy.inProject, { project: review.projectName }) : null,
    review.viaDelegation && review.delegatedFrom ? format(copy.viaDelegation, { name: nameOf(review.delegatedFrom) }) : null,
  ].filter(Boolean);

  const me = nameOf(userId);
  const ModeIcon = mode ? DECISION_BUTTON[mode].icon : Check;

  const openAnswer = (decision: ApprovalAnswer) => {
    form.setValue('decision', decision);
    form.clearErrors('note');
    setMode(decision);
  };

  const closeAnswer = () => {
    form.reset({ decision: 'approved', note: '' });
    setMode(null);
  };

  const send = () => {
    void form.handleSubmit(async (values) => {
      try {
        await decide.mutateAsync({ id: review.id, decision: values.decision, note: values.note.trim() ? values.note.trim() : null });
        toast.success(copy.detail.answered);
        onClose();
      } catch (error) {
        toast.error(isApiError(error) && error.message ? error.message : copy.detail.answerFailed);
      }
    })();
  };

  const noteError = form.formState.errors.note?.message;
  const impactText = (impact: ReviewItem['impacts'][number]) => {
    if (impact.kind === 'cost') return formatMoney(impact.value, impact.currency, language);
    if (impact.kind === 'schedule_days') return format(copy.scheduleDays, { count: String(impact.value) });
    return String(impact.value);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background" data-testid="review-detail">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-border md:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-1 flex-shrink-0 rounded-md p-1.5 transition-colors hover:bg-gray-100 md:hidden"
            onClick={onClose}
            aria-label={copy.detail.close}
          >
            <ChevronLeft className="size-5 text-gray-600 dark:text-muted-foreground" />
          </Button>
          <HeaderIconButton label={copy.detail.close} onClick={onClose} className="hidden md:flex">
            <X />
          </HeaderIconButton>
          <h2 className="min-w-24 truncate text-sm font-semibold text-gray-900 dark:text-foreground md:ml-1 md:text-lg" title={review.title}>
            {review.title}
          </h2>
          <div className="hidden flex-shrink-0 items-center gap-1 md:flex">
            <InboxChip label={copy.types[review.type]} color={TYPE_COLORS[review.type]} />
            {review.code ? <span className="text-xs text-muted-foreground">{review.code}</span> : null}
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
              {context.length > 0 ? <p className="truncate text-xs text-muted-foreground">{context.join(' · ')}</p> : null}
            </div>
            <div className="flex flex-shrink-0 items-center gap-0.5 text-muted-foreground">
              <InboxDate value={review.requestedAt} />
            </div>
          </div>
        </div>

        <div className={`space-y-5 pb-6 text-sm leading-relaxed text-gray-700 dark:text-foreground ${INBOX_INDENT}`}>
          {review.summary ? <p>{review.summary}</p> : null}
          {review.dueAt || !review.actionable ? (
            <p className="text-muted-foreground">
              {[
                review.dueAt ? format(copy.dueOn, { date: formatDate(review.dueAt, language) }) : null,
                review.actionable ? null : copy.waitingForStep,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}

          {why ? (
            <InboxSection title={copy.detail.whyYou}>
              <p>{why}</p>
            </InboxSection>
          ) : null}

          {review.impacts.length > 0 ? (
            <InboxSection title={copy.detail.impacts}>
              <dl className="grid max-w-xl grid-cols-2 gap-2">
                {review.impacts.map((impact) => (
                  <div key={impact.kind} className="rounded-lg border border-gray-200 px-3 py-2 dark:border-border">
                    <dt className="text-xs text-muted-foreground">{copy.impact[impact.kind]}</dt>
                    <dd className="font-medium text-foreground">{impactText(impact)}</dd>
                  </div>
                ))}
              </dl>
            </InboxSection>
          ) : null}

          {review.links.length > 0 ? (
            <InboxSection title={copy.detail.links}>
              <ul className="space-y-1">
                {review.links.map((link) => (
                  <li key={`${link.type}-${link.id}-${link.relation}`} className="flex items-center gap-2">
                    <InboxChip label={copy.relation[link.relation]} color={RELATION_COLORS[link.relation]} />
                    <span className="truncate">
                      {link.code ? `${link.code} ` : ''}
                      {link.title}
                    </span>
                  </li>
                ))}
              </ul>
            </InboxSection>
          ) : null}

          {review.approvers.length > 0 ? (
            <InboxSection title={copy.detail.approvers}>
              <ApproversTable approvers={review.approvers} nameOf={nameOf} userId={userId} />
            </InboxSection>
          ) : null}

          {review.source === 'timesheet' ? <p className="text-xs text-muted-foreground">{copy.detail.timesheetHint}</p> : null}
          {review.decision === 'pending' ? null : (
            <p className="text-muted-foreground">{format(copy.detail.answeredAs, { decision: copy.decision[review.decision] })}</p>
          )}
        </div>
      </div>

      {/* WeldMail's Reply / Forward bar, pinned to the bottom of the pane: the reply box takes its place while it is open */}
      {canAnswer && !mode ? (
        <InboxActionBar pinned>
          {answers.map((decision) => (
            <InboxActionButton key={decision} label={copy.detail[DECISION_BUTTON[decision].key]} onClick={() => openAnswer(decision)} />
          ))}
        </InboxActionBar>
      ) : null}

      {/* WeldMail's reply box, in the bar's place: your avatar beside it, the answer as its mode, the comment, and the send button */}
      {canAnswer && mode ? (
        <div className="flex flex-shrink-0 items-start gap-3 border-t border-gray-200 bg-white px-3 py-3 dark:border-border dark:bg-background md:px-4">
          <MemberAvatar
            name={me}
            className="size-7 flex-shrink-0"
            fallbackClassName="text-white text-sm font-medium"
            fallbackStyle={{ backgroundColor: getAvatarColor(me) }}
            alt={me}
          />
          <form
            className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-sm"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
            noValidate
          >
            <div className="flex items-center gap-2 py-1.5 pl-2 pr-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" type="button" title={copy.detail[DECISION_BUTTON[mode].key]} aria-label={copy.detail[DECISION_BUTTON[mode].key]} className="h-8 gap-1">
                    <ModeIcon className="size-4" aria-hidden />
                    <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  {answers.map((decision) => {
                    const { key, icon: Icon } = DECISION_BUTTON[decision];
                    return (
                      <DropdownMenuItem key={decision} onClick={() => openAnswer(decision)}>
                        <Icon /> {copy.detail[key]}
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
                title={t.flowApprovals.common.cancel}
                aria-label={t.flowApprovals.common.cancel}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            <label htmlFor="review-note" className="sr-only">
              {copy.detail.comment}
            </label>
            <Textarea
              id="review-note"
              autoFocus
              placeholder={copy.detail.commentPlaceholder}
              className="min-h-28 resize-none rounded-none border-0 bg-transparent px-4 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
              {...form.register('note')}
              onKeyDown={(event) => {
                // Ctrl+Enter (Cmd+Enter on a Mac) sends, as in WeldMail.
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  send();
                }
              }}
              aria-invalid={!!noteError}
            />
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              {noteError ? (
                <p role="alert" className="text-xs text-destructive">
                  {noteError}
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
                data-needs-note={noteRequired(mode) ? 'true' : undefined}
              >
                {decide.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {copy.detail[DECISION_BUTTON[mode].key]}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

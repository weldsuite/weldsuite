/**
 * One problem in the reading pane of WeldDesk → Problems (TASK-1231), laid
 * out as WeldFlow's review detail and WeldMail's message: the title (edited
 * in place) with its status and number, who logged it and when, the status,
 * priority, owner and team, the description / root cause / workaround /
 * resolution texts (saved with Save in the action bar), the linked tickets,
 * and the action bar, whose Share workaround opens WeldMail's reply box.
 */

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, Trash2 } from 'lucide-react';
import { isApiError } from '@weldsuite/api-client';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { useUser } from '@/lib/auth';
import { getTranslations } from '@/lib/i18n';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { DESK_PRIORITIES, useDeskAttributeOptions, type DeskPriority } from '@/hooks/queries/use-desk-queries';
import { useDeskWorkspaceMembers, type DeskWorkspaceMember } from '@/hooks/queries/use-desk-workspace-members';
import { deskLinkErrorMessage, deskLinkRefusal } from '@/hooks/queries/use-desk-link-queries';
import {
  DESK_PROBLEM_STATUSES,
  useCreateDeskProblemArticle,
  useDeleteDeskProblem,
  useDeskProblem,
  useUpdateDeskProblem,
  type DeskProblem,
  type DeskProblemStatus,
  type DeskProblemUpdate,
} from '@/hooks/queries/use-desk-problem-queries';
import {
  INBOX_INDENT,
  InboxActionBar,
  InboxActionButton,
  InboxActionLink,
  InboxChip,
  InboxDate,
  InboxSection,
} from '@/app/weldflow/components/inbox-parts';
import { DeskProblemPaneSkeleton } from '../skeletons';
import { PRIORITY_DOT, PickOne } from '../inbox/ticket-fields';
import { ProblemIncidentsSection } from './problem-incidents-section';
import { STATUS_COLORS, authorName } from './problem-list';
import { ShareWorkaroundBox } from './share-workaround-box';

const TEXT_FIELDS = ['description', 'rootCause', 'workaround', 'resolution'] as const;
type TextField = (typeof TEXT_FIELDS)[number];

interface Draft {
  title: string;
  description: string;
  rootCause: string;
  workaround: string;
  resolution: string;
}

const draftOf = (problem: DeskProblem): Draft => ({
  title: problem.title,
  description: problem.description ?? '',
  rootCause: problem.rootCause ?? '',
  workaround: problem.workaround ?? '',
  resolution: problem.resolution ?? '',
});

/** The fields of the texts the agent changed, as a patch (an emptied text clears the field). */
function draftPatch(saved: Draft, draft: Draft): DeskProblemUpdate {
  const patch: DeskProblemUpdate = {};
  if (draft.title !== saved.title) patch.title = draft.title.trim();
  for (const field of TEXT_FIELDS) {
    if (draft[field] !== saved[field]) patch[field] = draft[field].trim() === '' ? null : draft[field];
  }
  return patch;
}

type ProblemLabels = ReturnType<typeof getTranslations<'deskProblems'>>;

/**
 * The texts being edited: the problem they belong to, the server values they
 * were loaded from (`baseline`: what "changed" is measured against) and the
 * edited copy.
 */
interface DraftState {
  problemId: string;
  baseline: Draft;
  draft: Draft;
}

const freshDraft = (problem: DeskProblem): DraftState => {
  const baseline = draftOf(problem);
  return { problemId: problem.id, baseline, draft: baseline };
};

const changedFields = (state: DraftState): (keyof Draft)[] =>
  (Object.keys(state.baseline) as (keyof Draft)[]).filter((key) => state.draft[key] !== state.baseline[key]);

/**
 * The state after the server sent `problem`: another problem starts from
 * scratch (nothing of the previous draft carries over); the same one follows
 * the server in every text the agent has not touched, and never overwrites
 * what is being typed.
 */
function followServer(problem: DeskProblem, current: DraftState | null): DraftState {
  if (current?.problemId !== problem.id) return freshDraft(problem);
  const baseline = draftOf(problem);
  const draft: Draft = { ...baseline };
  for (const key of changedFields(current)) draft[key] = current.draft[key];
  return { problemId: problem.id, baseline, draft };
}

/** Why a change was refused, in the reader's language, else the server's message, else `fallback`. */
function refusalMessage(refusals: ProblemLabels['refusals'], err: unknown, fallback: string): string {
  const reason = deskLinkRefusal(err);
  const known = reason ? (refusals as Record<string, string>)[reason] : undefined;
  return known ?? deskLinkErrorMessage(err) ?? fallback;
}

const shortDate = (iso: string) => formatLocalized(new Date(iso), 'd MMM yyyy');

/** The milestones the problem has reached, under its author's name: "Logged · Known error since 3 Dec 2026". */
function milestones(problem: DeskProblem, fields: ProblemLabels['detail']['fields']): string {
  return [
    fields.created,
    problem.knownErrorAt ? `${fields.knownError} ${shortDate(problem.knownErrorAt)}` : null,
    problem.resolvedAt ? `${fields.resolved} ${shortDate(problem.resolvedAt)}` : null,
    problem.closedAt ? `${fields.closed} ${shortDate(problem.closedAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The pane when the problem did not load: gone (back to the list) or failed (try again). */
function ProblemLoadError({
  error,
  t,
  onBack,
  onRetry,
}: Readonly<{ error: unknown; t: ProblemLabels; onBack: () => void; onRetry: () => void }>) {
  const missing = isApiError(error) && error.status === 404;
  return (
    <div className="flex h-full items-center justify-center bg-white p-6 dark:bg-background">
      <ErrorState
        message={missing ? t.detail.notFound : t.detail.loadError}
        onRetry={missing ? onBack : onRetry}
        retryLabel={missing ? t.detail.back : t.list.retry}
      />
    </div>
  );
}

/** A property's name above its picker, in the style of the pane's section titles. */
function PropertyLabel({ htmlFor, children }: Readonly<{ htmlFor: string; children: string }>) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </label>
  );
}

/** The draft kept for the problem shown; the one of the problem open before doesn't count. */
function draftFor(state: DraftState | null, problem: DeskProblem | undefined): DraftState | null {
  if (!state || !problem) return null;
  return state.problemId === problem.id ? state : null;
}

/** A member by user id, for the author and the reply box's "from". */
function memberLookup(members: readonly DeskWorkspaceMember[]) {
  return (userId: string | null): DeskWorkspaceMember | null => {
    if (!userId) return null;
    return members.find((m) => m.userId === userId) ?? null;
  };
}

/** The signed-in member's name: as the workspace knows them, else their account's. */
function displayName(member: DeskWorkspaceMember | null, fullName: string | null | undefined): string {
  return member?.name ?? fullName ?? '';
}

/** The help center article: open the one written from this problem, or write it. */
function ProblemArticleAction({
  articleId,
  canWrite,
  creating,
  onCreate,
  labels,
}: Readonly<{
  articleId: string | null | undefined;
  canWrite: boolean;
  creating: boolean;
  onCreate: () => void;
  labels: ReturnType<typeof getTranslations<'deskProblems'>>['detail']['actions'];
}>) {
  if (articleId) {
    return <InboxActionLink label={labels.openArticle} href={`/welddesk/help-center/articles/${articleId}/edit`} />;
  }
  if (!canWrite) return null;
  return (
    <InboxActionButton
      label={creating ? labels.creatingArticle : labels.createArticle}
      onClick={onCreate}
      disabled={creating}
      data-testid="desk-problem-create-article"
    />
  );
}

interface ProblemDetailProps {
  problemId: string;
  /** Back to the list (the list alone on a phone). */
  onClose: () => void;
}

export function ProblemDetail({ problemId, onClose }: Readonly<ProblemDetailProps>) {
  const t = getTranslations('deskProblems');
  const td = t.detail;
  const { t: i18n } = useI18n();
  const router = useRouter();
  const { user } = useUser();
  const canUpdate = useCan('problems:update');
  const canWriteTickets = useCan('conversations:update');
  const canDelete = useCan('problems:delete');
  const canWriteArticle = useCan('articles:create');
  const { data: problem, isLoading, isError, error, refetch } = useDeskProblem(problemId);
  const { data: members = [] } = useDeskWorkspaceMembers();
  const { data: options } = useDeskAttributeOptions();
  const update = useUpdateDeskProblem();
  const createArticle = useCreateDeskProblemArticle();
  const remove = useDeleteDeskProblem();
  const [state, setState] = useState<DraftState | null>(null);
  const [sharing, setSharing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!problem) return;
    setState((current) => followServer(problem, current));
  }, [problem]);

  // Another problem opens with the action bar, not with the previous one's reply box or picker.
  useEffect(() => {
    setSharing(false);
    setPicking(false);
  }, [problemId]);

  // The draft of the problem that was open before is not this one's: wait for the reset.
  const active = draftFor(state, problem);
  if (isLoading || (problem && !active)) return <DeskProblemPaneSkeleton />;
  if (isError || !problem || !active) {
    return <ProblemLoadError error={error} t={t} onBack={onClose} onRetry={() => void refetch()} />;
  }

  const refusalText = (err: unknown, fallback: string) => refusalMessage(t.refusals, err, fallback);
  const member = memberLookup(members);

  const { draft, baseline } = active;
  const setDraft = (next: Draft) => setState({ ...active, draft: next });
  const patch = draftPatch(baseline, draft);
  const dirty = Object.keys(patch).length > 0;
  const titleEmpty = draft.title.trim() === '';
  const locked = !canUpdate || update.isPending;
  const closed = problem.status === 'closed';
  const canLink = canUpdate && canWriteTickets;
  const author = authorName(problem, { member }, t);
  const authorEmail = member(problem.createdById)?.email;
  const myName = displayName(member(user?.id ?? null), user?.fullName);

  const save = () =>
    update.mutate(
      { id: problem.id, patch },
      {
        onSuccess: (res) => {
          setState(freshDraft(res.data));
          toast.success(td.saved);
        },
        onError: (err) => toast.error(refusalText(err, td.saveFailed)),
      },
    );

  /** A status change carries the texts typed so far: a known error may rest on a workaround not saved yet. */
  const changeStatus = (status: DeskProblemStatus) =>
    update.mutate(
      { id: problem.id, patch: { ...patch, status } },
      {
        onSuccess: (res) => setState(freshDraft(res.data)),
        onError: (err) => toast.error(refusalText(err, td.statusFailed)),
      },
    );

  const change = (field: DeskProblemUpdate) =>
    update.mutate({ id: problem.id, patch: field }, { onError: (err) => toast.error(refusalText(err, td.saveFailed)) });

  const writeArticle = () =>
    createArticle.mutate(problem.id, {
      onSuccess: (res) => {
        toast.success(td.actions.articleCreated);
        router.push(`/welddesk/help-center/articles/${res.data.articleId}/edit`);
      },
      onError: (err) => toast.error(refusalText(err, td.actions.articleFailed)),
    });

  const confirmDelete = async () => {
    try {
      await remove.mutateAsync(problem.id);
      toast.success(td.delete.deleted);
      setDeleting(false);
      onClose();
    } catch (err) {
      toast.error(refusalText(err, td.delete.failed));
    }
  };

  const texts: { field: TextField; label: string; hint: string }[] = [
    { field: 'description', label: td.texts.description, hint: td.texts.descriptionHint },
    { field: 'rootCause', label: td.texts.rootCause, hint: td.texts.rootCauseHint },
    { field: 'workaround', label: td.texts.workaround, hint: td.texts.workaroundHint },
    { field: 'resolution', label: td.texts.resolution, hint: td.texts.resolutionHint },
  ];

  const articleAction = (
    <ProblemArticleAction
      articleId={problem.articleId}
      canWrite={canWriteArticle}
      creating={createArticle.isPending}
      onCreate={writeArticle}
      labels={td.actions}
    />
  );
  // Save shows while there are changes the member may keep.
  const canSave = canUpdate && dirty;
  const hasActions = canLink || Boolean(problem.articleId) || canWriteArticle || canSave;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background" data-testid="desk-problem-detail">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-3 dark:border-border md:px-4">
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
          {canUpdate ? (
            <>
              <h2 className="sr-only">{problem.title}</h2>
              {/* The title is edited where it is read, as the subject of the message; Save in the bar keeps it. */}
              <input
                value={draft.title}
                maxLength={500}
                aria-label={td.texts.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                className="-ml-1.5 h-8 min-w-24 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 text-sm font-semibold text-gray-900 outline-none transition-colors hover:border-border focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive dark:text-foreground md:text-lg"
                aria-invalid={titleEmpty || undefined}
                data-testid="desk-problem-title"
              />
            </>
          ) : (
            <h2 className="min-w-24 truncate text-sm font-semibold text-gray-900 dark:text-foreground md:text-lg" title={problem.title}>
              {problem.title}
            </h2>
          )}
          <div className="hidden flex-shrink-0 items-center gap-1 md:flex">
            <span data-testid="desk-problem-status">
              <InboxChip label={t.status[problem.status]} color={STATUS_COLORS[problem.status]} />
            </span>
            <span className="text-xs text-muted-foreground">#{problem.problemNumber}</span>
          </div>
        </div>
        {canDelete ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 flex-shrink-0 text-muted-foreground hover:text-destructive"
            onClick={() => setDeleting(true)}
            aria-label={td.actions.delete}
            title={td.actions.delete}
            data-testid="desk-problem-delete"
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-3 pb-2 pt-5 md:px-4">
          <div className="flex items-center gap-3">
            <MemberAvatar
              userId={problem.createdById ?? undefined}
              name={author}
              email={authorEmail}
              className="size-7 flex-shrink-0"
              fallbackClassName="text-white font-semibold text-sm"
              fallbackStyle={{ backgroundColor: getAvatarColor(author) }}
              alt={author}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{author}</p>
              <p className="truncate text-xs text-muted-foreground">{milestones(problem, td.fields)}</p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-0.5 text-muted-foreground">
              <InboxDate value={problem.createdAt} />
            </div>
          </div>
        </div>

        <div className={`space-y-5 pb-6 pt-3 text-sm leading-relaxed text-gray-700 dark:text-foreground ${INBOX_INDENT}`}>
          {/* Four across once the pane has room for them, two by two in a narrow pane: the pane's width decides, not the window's. */}
          <div className="@container max-w-3xl">
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-4" data-testid="desk-problem-properties">
              <div className="min-w-0">
                <PropertyLabel htmlFor="desk-problem-status-field">{td.statusLabel}</PropertyLabel>
                <Select value={problem.status} onValueChange={(value) => changeStatus(value as DeskProblemStatus)} disabled={locked}>
                  <SelectTrigger
                    id="desk-problem-status-field"
                    className="h-7 w-full max-w-[160px] text-sm shadow-none"
                    data-testid="desk-problem-status-select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DESK_PROBLEM_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>
                        <span className="inline-flex items-center gap-2">
                          <span className="size-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[status] }} aria-hidden />
                          {t.status[status]}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
                <PropertyLabel htmlFor="desk-problem-priority-field">{td.fields.priority}</PropertyLabel>
                <PickOne
                  id="desk-problem-priority-field"
                  value={problem.priority}
                  noneLabel={t.priority.none}
                  items={DESK_PRIORITIES.map((value) => ({ value, label: t.priority[value], dot: PRIORITY_DOT[value] }))}
                  onChange={(value) => change({ priority: value as DeskPriority | null })}
                  disabled={locked}
                  testId="desk-problem-priority"
                />
              </div>
              <div className="min-w-0">
                <PropertyLabel htmlFor="desk-problem-owner-field">{td.fields.owner}</PropertyLabel>
                <PickOne
                  id="desk-problem-owner-field"
                  value={problem.assigneeId}
                  noneLabel={t.list.unowned}
                  items={members.map((m) => ({ value: m.userId, label: m.name }))}
                  onChange={(value) => change({ assigneeId: value })}
                  disabled={locked}
                  testId="desk-problem-owner"
                />
              </div>
              <div className="min-w-0">
                <PropertyLabel htmlFor="desk-problem-team-field">{td.fields.team}</PropertyLabel>
                <PickOne
                  id="desk-problem-team-field"
                  value={problem.departmentId}
                  noneLabel={t.list.noTeam}
                  items={(options?.teams ?? []).map((team) => ({ value: team.id, label: team.name }))}
                  onChange={(value) => change({ departmentId: value })}
                  disabled={locked}
                  testId="desk-problem-team"
                />
              </div>
            </div>
          </div>

          {texts.map(({ field, label, hint }) => (
            <InboxSection key={field} title={label}>
              {canUpdate ? (
                // Reads as text until it is clicked; grows with what is typed where the browser sizes fields to their content.
                <Textarea
                  aria-label={label}
                  value={draft[field]}
                  maxLength={20_000}
                  placeholder={hint}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                  className="-mx-2 min-h-0 max-h-[24lh] w-[calc(100%+1rem)] max-w-[calc(48rem+1rem)] resize-none border-transparent bg-transparent px-2 py-1 text-sm leading-relaxed text-gray-700 shadow-none placeholder:text-muted-foreground/70 hover:bg-muted/50 focus-visible:bg-background dark:bg-transparent dark:text-foreground md:text-sm"
                  data-testid={`desk-problem-${field}`}
                />
              ) : (
                <p
                  className={`max-w-3xl whitespace-pre-wrap break-words ${draft[field] ? '' : 'text-muted-foreground'}`}
                  data-testid={`desk-problem-${field}`}
                >
                  {draft[field] || td.notSet}
                </p>
              )}
            </InboxSection>
          ))}

          <ProblemIncidentsSection problem={problem} canUpdate={canLink} picking={picking} onPickingChange={setPicking} />
        </div>
      </div>

      {/* WeldMail's Reply / Forward bar, pinned to the bottom of the pane: the reply box takes its place while it is open */}
      {sharing ? (
        <ShareWorkaroundBox
          problem={problem}
          initialText={draft.workaround}
          me={{ id: user?.id ?? null, name: myName }}
          onClose={() => setSharing(false)}
        />
      ) : (
        hasActions && (
          <InboxActionBar pinned>
            {canLink ? (
              <InboxActionButton label={td.actions.share} onClick={() => setSharing(true)} data-testid="desk-problem-share-open" />
            ) : null}
            {canLink ? (
              <InboxActionButton
                label={td.incidents.link}
                onClick={() => setPicking(true)}
                disabled={closed}
                data-testid="desk-problem-link-ticket"
              />
            ) : null}
            {articleAction}
            {canSave ? (
              <div className="flex w-full items-center justify-end gap-2 md:ml-auto md:w-auto" data-testid="desk-problem-save-bar">
                <span className="text-sm text-muted-foreground">{td.unsaved}</span>
                <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => setState(freshDraft(problem))} disabled={update.isPending}>
                  {td.discard}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 !px-3"
                  onClick={save}
                  disabled={titleEmpty || update.isPending}
                  data-testid="desk-problem-save"
                >
                  {td.save}
                </Button>
              </div>
            ) : null}
          </InboxActionBar>
        )
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={td.delete.title.replace('{number}', String(problem.problemNumber))}
        description={td.delete.description}
        confirmLabel={td.delete.confirm}
        cancelLabel={td.delete.cancel}
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}

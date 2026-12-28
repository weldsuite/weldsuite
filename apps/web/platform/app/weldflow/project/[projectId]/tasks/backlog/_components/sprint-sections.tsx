/**
 * The sprint parts of the Backlog list. Each sprint is a group of the list;
 * its header row shows the status, dates and points, and holds Start sprint
 * (planned) or Open board (active) and a menu to edit the sprint goal. A
 * planned sprint's points are set against the forecast, the average velocity of
 * the last completed sprints.
 */

import { useState } from 'react';
import { AlertTriangle, EllipsisVertical, Pencil, SquareKanban } from 'lucide-react';
import { toast } from 'sonner';
import type { Sprint } from '@weldsuite/app-api-client/schemas/flow-agile';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Link, useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { cn } from '@/lib/utils';
import { apiMessage } from '@/app/weldflow/project/[projectId]/close/_lib/api-error';
import { daysLeft, sprintPlan, sumPoints, type BacklogItem } from '@/app/weldflow/lib/backlog';
import { useStartSprint, useUpdateSprint } from '@/hooks/queries/use-flow-agile-queries';

function useSprintDates(sprint: Sprint): string | null {
  const { t, format } = useI18n();
  const { formatShort } = useDateLocale();
  if (!sprint.startDate || !sprint.endDate) return null;
  return format(t.flowAgileBacklog.sprint.dates, { start: formatShort(sprint.startDate), end: formatShort(sprint.endDate) });
}

function remainingLabel(
  left: number | null,
  copy: { ended: string; endsToday: string; daysLeft: Parameters<ReturnType<typeof useI18n>['plural']>[1] },
  plural: ReturnType<typeof useI18n>['plural'],
): string | null {
  if (left === null) return null;
  if (left === 0) return copy.ended;
  if (left === 1) return copy.endsToday;
  return plural(left, copy.daysLeft);
}

const sprintBoardHref = (projectId: string, sprintId: string) => `/weldflow/project/${projectId}/sprints/${sprintId}`;

/** The goal field and its buttons. Mounted per opening, so it starts from the sprint's current goal. */
function SprintGoalForm({ sprint, projectId, onClose }: Readonly<{ sprint: Sprint; projectId: string; onClose: () => void }>) {
  const { t } = useI18n();
  const copy = t.flowAgileBacklog.sprint;
  const shared = t.flowAgile.shared;
  const updateSprint = useUpdateSprint(projectId);
  const [goal, setGoal] = useState(sprint.goal ?? '');

  const save = () => {
    const next = goal.trim();
    updateSprint.mutate(
      { id: sprint.id, input: { goal: next === '' ? null : next } },
      {
        onSuccess: () => {
          toast.success(copy.goalSaved);
          onClose();
        },
        onError: (error) => toast.error(apiMessage(error, shared.saveFailed)),
      },
    );
  };

  return (
    <>
      <Textarea
        value={goal}
        onChange={(event) => setGoal(event.target.value)}
        placeholder={copy.goalPlaceholder}
        aria-label={copy.goalLabel}
        maxLength={2000}
        rows={3}
        autoFocus
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {shared.cancel}
        </Button>
        <Button type="button" onClick={save} disabled={updateSprint.isPending}>
          {updateSprint.isPending ? shared.saving : shared.save}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Edits a sprint's goal; an empty goal clears it. The form mounts each time
 * the dialog opens, so a discarded draft is gone and a goal changed elsewhere
 * since is what it starts from.
 */
function SprintGoalDialog({
  sprint,
  projectId,
  open,
  onOpenChange,
}: Readonly<{ sprint: Sprint; projectId: string; open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t.flowAgileBacklog.sprint.goalLabel} · {sprint.name}
          </DialogTitle>
        </DialogHeader>
        {open ? <SprintGoalForm sprint={sprint} projectId={projectId} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The ⋮ menu of a sprint's header row. */
function SprintMenu({ sprint, projectId, canWrite, withBoard }: Readonly<{ sprint: Sprint; projectId: string; canWrite: boolean; withBoard: boolean }>) {
  const { t, format } = useI18n();
  const copy = t.flowAgileBacklog.sprint;
  const router = useRouter();
  const [editingGoal, setEditingGoal] = useState(false);
  if (!canWrite && !withBoard) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={format(copy.actions, { name: sprint.name })}
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            <EllipsisVertical aria-hidden className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite ? (
            <DropdownMenuItem onClick={() => setEditingGoal(true)}>
              <Pencil className="mr-0.5 h-4 w-4" />
              {copy.editGoal}
            </DropdownMenuItem>
          ) : null}
          {withBoard ? (
            <DropdownMenuItem onClick={() => router.push(sprintBoardHref(projectId, sprint.id))}>
              <SquareKanban className="mr-0.5 h-4 w-4" />
              {copy.openBoard}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {canWrite ? <SprintGoalDialog sprint={sprint} projectId={projectId} open={editingGoal} onOpenChange={setEditingGoal} /> : null}
    </>
  );
}

/** One place per part of a sprint's header row, so status, dates and points line up from sprint to sprint. */
const HEADER_STATUS = 'flex w-20 shrink-0 justify-start max-md:w-auto';
const HEADER_DATES = 'w-52 shrink-0 truncate max-xl:w-40 max-md:hidden';
const HEADER_POINTS = 'w-56 shrink-0 truncate tabular-nums max-xl:w-40 max-md:w-auto';
const HEADER_ACTION = 'flex w-28 shrink-0 justify-end max-md:w-auto';

function GoalText({ goal }: Readonly<{ goal: string | null | undefined }>) {
  const { t, format } = useI18n();
  if (!goal) return null;
  const text = format(t.flowAgileBacklog.sprint.goal, { goal });
  return (
    <span title={text} className="max-w-64 truncate text-foreground max-lg:hidden">
      {text}
    </span>
  );
}

/** The right-hand side of the active sprint's header row. */
export function ActiveSprintHeader({
  sprint,
  items,
  projectId,
  canWrite,
}: Readonly<{ sprint: Sprint; items: readonly BacklogItem[]; projectId: string; canWrite: boolean }>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowAgileBacklog.sprint;
  const dates = useSprintDates(sprint);
  const total = sumPoints(items);
  const done = sumPoints(items.filter((item) => item.status === 'done'));
  const remaining = remainingLabel(daysLeft(sprint.endDate, new Date()), copy, plural);
  const when = [dates, remaining].filter(Boolean).join(' · ');

  return (
    <div className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
      <GoalText goal={sprint.goal} />
      <span className={HEADER_STATUS}>
        <SoftBadge tone="success">{t.flowAgile.sprintStatus.active}</SoftBadge>
      </span>
      <span className={HEADER_DATES} title={when}>{when}</span>
      <span className={HEADER_POINTS}>{format(copy.pointsProgress, { done, total })}</span>
      <span className={HEADER_ACTION}>
      <Link href={sprintBoardHref(projectId, sprint.id)} className="font-medium text-primary hover:underline">
        {copy.openBoard}
      </Link>
      </span>
      <SprintMenu sprint={sprint} projectId={projectId} canWrite={canWrite} withBoard />
    </div>
  );
}

/** The right-hand side of a planned sprint's header row. */
export function PlannedSprintHeader({
  sprint,
  items,
  forecast,
  activeSprint,
  projectId,
  canWrite,
}: Readonly<{
  sprint: Sprint;
  items: readonly BacklogItem[];
  forecast: number | null;
  activeSprint: Sprint | undefined;
  projectId: string;
  canWrite: boolean;
}>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowAgileBacklog.sprint;
  const dates = useSprintDates(sprint);
  const startSprint = useStartSprint(projectId);
  const plan = sprintPlan(items, forecast);
  const pts = (n: number) => plural(n, t.flowAgile.points);
  const planText =
    plan.forecast === null
      ? format(copy.planned, { points: pts(plan.points) })
      : format(copy.plannedForecast, { points: pts(plan.points), forecast: pts(plan.forecast) });
  let planTitle = copy.noForecast;
  if (plan.forecast !== null) planTitle = plan.over ? `${copy.overForecast}. ${copy.forecastExplain}` : copy.forecastExplain;
  const blockedBy = activeSprint ? format(copy.startBlocked, { name: activeSprint.name }) : undefined;

  const start = () =>
    startSprint.mutate(
      { id: sprint.id },
      {
        onSuccess: () => toast.success(format(copy.started, { name: sprint.name })),
        onError: (error) => toast.error(apiMessage(error, copy.startFailed)),
      },
    );

  return (
    <div className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
      <GoalText goal={sprint.goal} />
      <span className={HEADER_STATUS}>
        <SoftBadge tone="neutral">{t.flowAgile.sprintStatus.planned}</SoftBadge>
      </span>
      <span className={HEADER_DATES}>{dates}</span>
      <span title={planTitle} className={cn(HEADER_POINTS, plan.over && 'font-medium text-amber-700 dark:text-amber-300')}>
        {plan.over ? <AlertTriangle aria-hidden className="mr-1 inline h-3.5 w-3.5 align-text-bottom" /> : null}
        {planText}
        {plan.over ? <span className="sr-only">{` · ${copy.overForecast}`}</span> : null}
      </span>
      {/* Only one sprint runs at a time: while one is active, say so where Start sprint would be. */}
      <span className={HEADER_ACTION}>
        {canWrite && blockedBy ? <span className="truncate" title={blockedBy}>{blockedBy}</span> : null}
        {canWrite && !blockedBy ? (
          <Button type="button" size="sm" className="h-6 px-2 text-xs" onClick={start} disabled={startSprint.isPending}>
            {copy.startSprint}
          </Button>
        ) : null}
      </span>
      <SprintMenu sprint={sprint} projectId={projectId} canWrite={canWrite} withBoard={false} />
    </div>
  );
}

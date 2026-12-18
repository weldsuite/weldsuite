import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import type { ReviewItem } from '@weldsuite/app-api-client/domains/flow-approvals';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { formatDate } from '@/app/weldflow/_approvals/format';
import { InboxChip } from '@/app/weldflow/components/inbox-parts';

type Approver = ReviewItem['approvers'][number];

interface StepGroup {
  step: number;
  approvers: Approver[];
  /** Every earlier step is answered, so this step's approvers can answer. */
  started: boolean;
}

const isApproved = (decision: Approver['decision']) => decision === 'approved' || decision === 'approved_with_conditions';

/** The approvers by step, in step order. A step starts once nobody in an earlier step is still waiting. */
export function stepGroups(approvers: readonly Approver[]): StepGroup[] {
  const steps = [...new Set(approvers.map((a) => a.step))].sort((a, b) => a - b);
  let earlierWaiting = false;
  return steps.map((step) => {
    const inStep = approvers.filter((a) => a.step === step);
    const group = { step, approvers: inStep, started: !earlierWaiting };
    if (inStep.some((a) => a.decision === 'pending')) earlierWaiting = true;
    return group;
  });
}

/** Each answer in a label colour, as the list colours its type labels. */
const DECISION_COLORS: Record<Approver['decision'], string> = {
  pending: '#F59E0B',
  approved: '#22C55E',
  approved_with_conditions: '#22C55E',
  rejected: '#EF4444',
  info_requested: '#3B82F6',
};
/** A step that has not started yet: its approvers cannot answer. */
const NOT_STARTED_COLOR = '#6B7280';

interface ApproversTableProps {
  approvers: readonly Approver[];
  nameOf: (userId: string | null | undefined) => string;
  /** The signed-in member, marked "You" in the table. */
  userId: string | null | undefined;
}

/** Who approves a review, as a bordered table with a header row per step: how far the step is, then each approver's answer. */
export function ApproversTable({ approvers, nameOf, userId }: Readonly<ApproversTableProps>) {
  const { t, language, format } = useI18n();
  const copy = t.flowApprovals.reviews.detail;
  const decisions = t.flowApprovals.reviews.decision;
  const groups = stepGroups(approvers);

  return (
    <div className="max-w-3xl overflow-hidden rounded-lg border border-gray-200 dark:border-border">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-9 w-[34%] text-xs font-normal text-muted-foreground">{copy.approverColumn}</TableHead>
            <TableHead className="h-9 w-[20%] text-xs font-normal text-muted-foreground">{copy.statusColumn}</TableHead>
            <TableHead className="h-9 w-[16%] text-xs font-normal text-muted-foreground">{copy.answeredColumn}</TableHead>
            <TableHead className="h-9 text-xs font-normal text-muted-foreground">{copy.comment}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.flatMap((group, index) => {
            const roles = [...new Set(group.approvers.map((a) => a.roleLabel).filter(Boolean))].join(', ');
            const approved = group.approvers.filter((a) => isApproved(a.decision)).length;
            const previous = groups[index - 1]?.step;
            const progress =
              group.started || previous === undefined
                ? format(copy.stepProgress, { approved: String(approved), total: String(group.approvers.length) })
                : format(copy.stepAfter, { step: String(previous) });
            return [
              <TableRow key={`step-${group.step}`} className="bg-muted/50 hover:bg-muted/50">
                <TableCell colSpan={4} className="py-2">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {format(copy.step, { step: String(group.step) })}
                      {roles ? ` · ${roles}` : ''}
                    </span>
                    <span className="text-xs text-muted-foreground">{progress}</span>
                  </div>
                </TableCell>
              </TableRow>,
              ...group.approvers.map((approver) => {
                const name = nameOf(approver.approverId);
                const notStarted = !group.started && approver.decision === 'pending';
                return (
                  <TableRow key={approver.approvalId}>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2">
                        <MemberAvatar
                          name={name}
                          className="size-5 flex-shrink-0"
                          fallbackClassName="text-white font-semibold text-[9px]"
                          fallbackStyle={{ backgroundColor: getAvatarColor(name) }}
                          alt={name}
                        />
                        <span className="truncate text-foreground">{name}</span>
                        {approver.approverId === userId ? <span className="flex-shrink-0 text-xs text-blue-500 dark:text-blue-400">{copy.you}</span> : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <InboxChip
                        label={notStarted ? copy.notStarted : decisions[approver.decision]}
                        color={notStarted ? NOT_STARTED_COLOR : DECISION_COLORS[approver.decision]}
                      />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{approver.decidedAt ? formatDate(approver.decidedAt, language) : '—'}</TableCell>
                    <TableCell className={cn('whitespace-normal', approver.note ? 'text-foreground' : 'text-muted-foreground')}>{approver.note ?? '—'}</TableCell>
                  </TableRow>
                );
              }),
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}

import { MemberAvatar } from '@/components/member-avatar';

/** What a pipeline card knows about who a task is assigned to. */
export interface PipelineTaskAssignee {
  assignee?: string;
  assigneeId?: string;
  assignees?: { id: string; name: string; avatar?: string }[];
}

const ASSIGNED = 'text-[9px] bg-cyan-500 text-white';
const UNASSIGNED = 'text-[9px] bg-gray-100 text-gray-400 dark:bg-secondary dark:text-muted-foreground';

/** The assignee's avatar on a pipeline card: their member picture, or a muted "?" when nobody has the task. */
export function PipelineAssigneeAvatar({ task }: Readonly<{ task: PipelineTaskAssignee }>) {
  const assigned = !!task.assignee;
  const first = task.assignees?.[0];
  return (
    <MemberAvatar
      userId={assigned ? (task.assigneeId ?? first?.id) : undefined}
      name={task.assignee}
      picture={assigned ? first?.avatar : undefined}
      className="h-4 w-4"
      fallbackClassName={assigned ? ASSIGNED : UNASSIGNED}
    />
  );
}

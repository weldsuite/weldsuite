
import { useCallback } from 'react';
import { useTaskDates } from '@/contexts/task-dates-context';
import { viewerTaskDates, type TaskDates } from '@/lib/task-dates';
import { getTranslations } from '@/lib/i18n';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTopic } from '@weldsuite/realtime/react';
import type { TaskHrSource } from '@weldsuite/app-api-client/domains/tasks';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { calendarKeys } from '@/hooks/queries/use-calendar-queries';
import { toast } from 'sonner';
import { withQuery } from '@/lib/with-query';
import { invalidateOnboardingChecklist } from '@/hooks/queries/use-onboarding-checklist';
import { normalizeTaskStatus } from '@weldsuite/app-api-client/schemas/tasks';

export interface Task {
  id: string;
  /** Workspace-wide sequential number, displayed as the bare number. Null pre-backfill. */
  number?: number | null;
  title: string;
  description?: string;
  status: 'backlog' | 'todo' | 'in_progress' | 'review' | 'testing' | 'done' | 'cancelled';
  priority?: 'low' | 'medium' | 'high' | 'urgent' | 'critical';
  assignee?: {
    id: string;
    name: string;
    avatar?: string;
  };
  assignees?: {
    id: string;
    name: string;
    avatar?: string;
  }[];
  linkedCompany?: {
    id: string;
    name: string;
    avatar?: string;
  };
  /** CRM person this task is linked to — mutually exclusive with `linkedCompany`. */
  linkedPerson?: {
    id: string;
    name: string;
    avatar?: string;
  };
  dueDate?: Date;
  createdAt: Date;
  completedAt?: Date;
  labels?: string[];
  repeat?: {
    frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly' | 'custom';
    interval?: number;
    unit?: 'days' | 'weeks' | 'months' | 'years';
  };
  scheduledStart?: Date | null;
  scheduledEnd?: Date | null;
  autoScheduled?: boolean | null;
  /** Minutes. `duration` on both the write payload and the wire read shape. */
  duration?: number;
  /** GitHub Issues integration — set when this task is linked to an issue. */
  githubIssueNumber?: number | null;
  githubRepoLinkId?: string | null;
  /** The record the task was created from: `desk_conversation` + the ticket's id. */
  sourceType?: string | null;
  sourceId?: string | null;
  /** The WeldHR checklist the task belongs to. */
  hrSource?: TaskHrSource | null;
}

export const crmTasksKeys = {
  all: ['crm-tasks'] as const,
  list: () => [...crmTasksKeys.all, 'list'] as const,
  /** The rows hold dates in the workspace's time zone, so the zone is part of the key. */
  listFor: (assignedToId: string | undefined, dates: TaskDates) =>
    [...crmTasksKeys.list(), assignedToId, dates.zone] as const,
};

export type RawTask = Omit<
  Task,
  'dueDate' | 'createdAt' | 'completedAt' | 'duration' | 'linkedCompany' | 'linkedPerson'
> & {
  dueDate?: string | null;
  createdAt: string;
  completedAt?: string | null;
  /** Minutes, as stored on the `tasks.duration` column. */
  duration?: number | null;
  /** Legacy alias some payloads (calendar events) use for the same value. */
  durationMinutes?: number | null;
  /** Server-resolved CRM company for `customerId` (flow-api `/tasks`). */
  linkedCompany?: { id: string; name: string; avatar?: string | null } | null;
  /** Server-resolved CRM person for `personId` (flow-api `/tasks`). */
  linkedPerson?: { id: string; name: string; avatar?: string | null } | null;
};

function crmStatusToTaskStatus(s?: Task['status'] | 'in-progress' | 'blocked'): string | undefined {
  if (!s) return undefined;
  if (s === 'in-progress') return 'in_progress';
  if (s === 'blocked') return 'backlog';
  return s;
}

export function hydrate(task: RawTask, taskDates: TaskDates = viewerTaskDates): Task {
  const { linkedCompany, linkedPerson, duration, durationMinutes, ...rest } = task;
  return {
    ...rest,
    status: normalizeTaskStatus(task.status) as Task['status'],
    dueDate: taskDates.read(task.dueDate),
    createdAt: new Date(task.createdAt),
    completedAt: task.completedAt ? new Date(task.completedAt) : undefined,
    duration: duration ?? durationMinutes ?? undefined,
    // The API resolves `customerId` to the company record (id, name, avatar).
    linkedCompany: linkedCompany
      ? { id: linkedCompany.id, name: linkedCompany.name, avatar: linkedCompany.avatar ?? undefined }
      : undefined,
    // Same resolution for `personId` — a task links to a company XOR a person.
    linkedPerson: linkedPerson
      ? { id: linkedPerson.id, name: linkedPerson.name, avatar: linkedPerson.avatar ?? undefined }
      : undefined,
  };
}

function useTaskLiveSync(): void {
  const qc = useQueryClient();
  const handler = useCallback(() => {
    qc.invalidateQueries({ queryKey: crmTasksKeys.all });
  }, [qc]);
  useTopic<{ id: string }>('task', handler);
}

export function useCrmTasks(assignedToId?: string) {
  const { getClient } = useAppApiClient();
  const taskDates = useTaskDates();
  useTaskLiveSync();
  return useQuery({
    queryKey: crmTasksKeys.listFor(assignedToId, taskDates),
    queryFn: async () => {
      const client = await getClient();
      const params = new URLSearchParams();
      if (assignedToId) params.set('assigneeId', assignedToId);
      // CRM page only shows tasks linked to a company/person — never project tasks.
      params.set('crmLinked', 'true');
      const query = params.toString();
      const res = await client.get<{ data: RawTask[] }>(withQuery('/tasks', query));
      return (res.data ?? []).map((task) => hydrate(task, taskDates));
    },
  });
}

export function useCreateTask() {
  const taskDates = useTaskDates();
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      title: string;
      description?: string;
      status?: Task['status'] | 'in-progress' | 'blocked';
      priority?: NonNullable<Task['priority']>;
      dueDate?: Date;
      /**
       * Pins the task's calendar block to this start (no auto-placement): a task
       * created from a calendar slot lands where it was clicked.
       */
      startDate?: Date;
      assigneeId?: string;
      assigneeIds?: string[];
      /** Minutes. */
      duration?: number;
      linkedCompanyId?: string;
      /** CRM person link — mutually exclusive with `linkedCompanyId`. */
      personId?: string;
      labels?: string[];
      repeat?: NonNullable<Task['repeat']>;
      /** The record the task is created from (a WeldDesk ticket); the ticket lists its tasks. */
      sourceType?: 'desk_conversation';
      sourceId?: string;
    }) => {
      const client = await getClient();
      try {
        await client.post<{ data: { id: string } }>('/tasks', {
          title: data.title,
          description: data.description,
          status: crmStatusToTaskStatus(data.status),
          priority: data.priority,
          assigneeId: data.assigneeId,
          assigneeIds: data.assigneeIds,
          customerId: data.linkedCompanyId,
          personId: data.personId,
          duration: data.duration,
          dueDate: taskDates.write(data.dueDate),
          startDate: data.startDate ? data.startDate.toISOString() : undefined,
          labels: data.labels,
          repeat: data.repeat,
          sourceType: data.sourceType,
          sourceId: data.sourceId,
        });
        return { success: true as const };
      } catch (err) {
        return {
          success: false as const,
          error: err instanceof Error ? err.message : getTranslations('platformShell').taskToasts.createFailed,
        };
      }
    },
    onSuccess: (result) => {
      if (result.success) {
        queryClient.invalidateQueries({ queryKey: crmTasksKeys.all });
        invalidateOnboardingChecklist(queryClient);
        // Every created task gets a calendar block: refresh the calendar now
        // instead of on the next reload.
        queryClient.invalidateQueries({ queryKey: calendarKeys.all });
        toast.success(getTranslations('platformShell').taskToasts.created);
      } else {
        toast.error(result.error || getTranslations('platformShell').taskToasts.createFailed);
      }
    },
    onError: () => {
      toast.error(getTranslations('platformShell').taskToasts.createFailed);
    },
  });
}

export function useToggleTask() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ taskId, completed }: { taskId: string; completed: boolean }) => {
      const client = await getClient();
      await client.patch<{ data: { id: string } }>(`/tasks/${taskId}`, {
        status: completed ? 'done' : 'todo',
      });
    },
    onMutate: async ({ taskId, completed }) => {
      await queryClient.cancelQueries({ queryKey: crmTasksKeys.list() });
      const previousTasks = queryClient.getQueryData<Task[]>(crmTasksKeys.list());
      queryClient.setQueryData<Task[]>(crmTasksKeys.list(), (old) =>
        old?.map((task) =>
          task.id === taskId
            ? { ...task, status: completed ? 'done' : 'todo' }
            : task,
        ),
      );
      return { previousTasks };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(crmTasksKeys.list(), context.previousTasks);
      }
      toast.error(getTranslations('platformShell').taskToasts.updateFailed);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: crmTasksKeys.all });
    },
  });
}

export function useUpdateTask() {
  const taskDates = useTaskDates();
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      taskId,
      data,
    }: {
      taskId: string;
      data: Partial<
        Pick<Task, 'status' | 'priority' | 'title' | 'description' | 'labels'>
      > & {
        /** `null` clears it. */
        duration?: number | null;
        /** `null` clears the due date (`undefined` is dropped by JSON and keeps the stored one). */
        dueDate?: Task['dueDate'] | null;
        /** `null` removes the recurrence. */
        repeat?: Task['repeat'] | null;
        assignee?: NonNullable<Task['assignee']> | null;
        assignees?: NonNullable<Task['assignees']> | null;
        linkedCompany?: NonNullable<Task['linkedCompany']> | null;
        /** CRM person link — mutually exclusive with `linkedCompany`. */
        linkedPerson?: NonNullable<Task['linkedPerson']> | null;
      };
    }) => {
      const client = await getClient();
      const payload: Record<string, unknown> = { ...data };
      if (data.dueDate) {
        payload.dueDate =
          data.dueDate instanceof Date ? taskDates.write(data.dueDate) : data.dueDate;
      }
      if (data.assignee !== undefined) {
        payload.assigneeId = data.assignee?.id ?? null;
        delete payload.assignee;
      }
      if (data.linkedCompany !== undefined) {
        payload.customerId = data.linkedCompany?.id ?? null;
        delete payload.linkedCompany;
      }
      if (data.linkedPerson !== undefined) {
        payload.personId = data.linkedPerson?.id ?? null;
        delete payload.linkedPerson;
      }
      await client.patch<{ data: { id: string } }>(`/tasks/${taskId}`, payload);
    },
    onMutate: async ({ taskId, data }) => {
      await queryClient.cancelQueries({ queryKey: crmTasksKeys.list() });
      const previousTasks = queryClient.getQueryData<Task[]>(crmTasksKeys.list());
      queryClient.setQueryData<Task[]>(crmTasksKeys.list(), (old) =>
        old?.map((task) => {
          if (task.id !== taskId) return task;
          // A cleared date / recurrence (`null` on the wire) is "unset" on the cached row.
          const { dueDate, repeat, duration, ...rest } = data;
          return {
            ...task,
            ...rest,
            ...(dueDate !== undefined && { dueDate: dueDate ?? undefined }),
            ...(repeat !== undefined && { repeat: repeat ?? undefined }),
            ...(duration !== undefined && { duration: duration ?? undefined }),
          } as Task;
        }),
      );
      return { previousTasks };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(crmTasksKeys.list(), context.previousTasks);
      }
      toast.error(getTranslations('platformShell').taskToasts.updateFailed);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: crmTasksKeys.all });
    },
  });
}

export function useDeleteTask() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (taskId: string) => {
      const client = await getClient();
      await client.delete<void>(`/tasks/${taskId}`);
      return { success: true as const };
    },
    onMutate: async (taskId) => {
      await queryClient.cancelQueries({ queryKey: crmTasksKeys.list() });
      const previousTasks = queryClient.getQueryData<Task[]>(crmTasksKeys.list());
      queryClient.setQueryData<Task[]>(crmTasksKeys.list(), (old) =>
        old?.filter((task) => task.id !== taskId),
      );
      return { previousTasks };
    },
    onSuccess: () => {
      toast.success(getTranslations('platformShell').taskToasts.deleted);
    },
    onError: (_err, _taskId, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(crmTasksKeys.list(), context.previousTasks);
      }
      toast.error(getTranslations('platformShell').taskToasts.deleteFailed);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: crmTasksKeys.all });
    },
  });
}

import { z } from 'zod';
import { addDays } from 'date-fns';
import { Users } from 'lucide-react';
import { WorkloadCard, type WorkloadRow } from '@/components/home/app-cards';
import { dailyLoad, spreadTaskLoad } from '@/components/weldflow/workload/workload-math';
import { useTaskDates } from '@/contexts/task-dates-context';
import { useProjectWorkload } from '@/hooks/queries/use-projects-queries';
import type { Projects } from '@/lib/api/types/apps/projects.types';
import type { TaskDates } from '@/lib/task-dates';
import { NoSettingsForm } from '../common';
import type { HomeWidgetDefinition } from '../types';

const weldflowWorkloadSchema = z.object({});
export type WeldflowWorkloadSettings = z.infer<typeof weldflowWorkloadSchema>;

/** Days in the utilization chart, today included. */
const CHART_DAYS = 14;
/** Working days a week's capacity is divided over, and the day's hours without one: as on the Workload page. */
const WORKING_DAYS = 5;
const DEFAULT_HOURS_PER_DAY = 8;

/**
 * The members as the Workload page counts them, over the next 14 days: the
 * overview lists open tasks only, so past days would look emptier than they were.
 */
export function workloadRows(overview: Projects.WorkloadOverview | null | undefined, taskDates: TaskDates): WorkloadRow[] {
  const today = taskDates.now();
  return (overview?.teamMembers ?? []).map((member) => {
    const hoursPerDay = member.capacity ? member.capacity / WORKING_DAYS : DEFAULT_HOURS_PER_DAY;
    const tasks = (member.tasks ?? []).map((task) => ({
      id: task.id,
      assigneeId: member.userId,
      ...spreadTaskLoad(task, taskDates),
    }));
    const hoursOn = (date: Date) => dailyLoad(member.userId, tasks, date).totalHours;
    return {
      userId: member.userId,
      name: member.name,
      avatarUrl: member.avatar || undefined,
      role: member.role || undefined,
      hours: hoursOn(today),
      hoursPerDay,
      tasks: tasks.length,
      chart: Array.from({ length: CHART_DAYS }, (_, i) => (hoursOn(addDays(today, i)) / hoursPerDay) * 100),
    };
  });
}

function Render() {
  const taskDates = useTaskDates();
  const workload = useProjectWorkload();
  return (
    <WorkloadCard
      rows={workloadRows(workload.data?.data, taskDates)}
      isLoading={workload.isLoading}
      onRetry={workload.isError && !workload.data ? () => void workload.refetch() : undefined}
    />
  );
}

export const weldflowWorkloadWidget: HomeWidgetDefinition<WeldflowWorkloadSettings> = {
  id: 'weldflow-workload',
  module: 'weldflow',
  icon: Users,
  schema: weldflowWorkloadSchema,
  defaultSettings: {},
  HomeRender: Render,
  SettingsForm: NoSettingsForm,
};

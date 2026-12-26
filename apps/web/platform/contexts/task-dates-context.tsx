import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { createTaskDates, viewerTaskDates, type TaskDates } from '@/lib/task-dates';

const TaskDatesContext = createContext<TaskDates>(viewerTaskDates);

/** Gives every screen the workspace's time zone for task and project dates. */
export function TaskDatesProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { data } = useWorkspaceSettings();
  const zone = data?.data?.timezone;
  const dates = useMemo(() => {
    const next = createTaskDates(zone);
    // Same object for the same zone: screens load again when it changes.
    return next.zone === viewerTaskDates.zone ? viewerTaskDates : next;
  }, [zone]);
  return <TaskDatesContext.Provider value={dates}>{children}</TaskDatesContext.Provider>;
}

/** Reads and writes due dates as days in the workspace's time zone. */
export function useTaskDates(): TaskDates {
  return useContext(TaskDatesContext);
}

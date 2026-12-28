
import { useState, useEffect } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { useTaskDates } from '@/contexts/task-dates-context';
import { MemberAvatar } from '@/components/member-avatar';
import { NewTaskModal } from './new-task-modal';
import { useObjectPanel, useObjectPanelNavigationSource } from '@/components/object-panel';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Plus,
  Search,
  MoreVertical,
  Calendar,
  Filter,
  User,
  Building2,
  Columns,
  CheckCircle2
} from 'lucide-react';
import { addDays, isSameDay, isSameWeek, startOfDay } from 'date-fns';
import { cn } from '@/lib/utils';
import { TagLabel } from '@/components/weldflow/tag-label';
import { TaskNumberBadge } from '@/components/weldflow/task-number-badge';
import { toast } from 'sonner';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { labelsApi } from '@/app/weldflow/lib/api-client';
import { useTranslations } from '@weldsuite/i18n/client';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { activateOnKey } from '@/lib/activate-on-key';
import { normalizeTaskStatus } from '@weldsuite/app-api-client/schemas/tasks';

interface ProjectLabel {
  id: string;
  name: string;
  color: string;
}

interface Task {
  id: string;
  number?: number | null;
  title: string;
  description?: string;
  completed: boolean;
  status?: 'backlog' | 'todo' | 'in_progress' | 'review' | 'testing' | 'done' | 'cancelled';
  assignee?: {
    id: string;
    name: string;
    avatarUrl?: string;
  };
  linkedCompany?: {
    id: string;
    name: string;
    logoUrl?: string;
    color?: string;
  };
  dueDate?: Date;
  createdAt: Date;
  labels?: string[];
}

/** `GET /tasks` row, as `transformApiTasks` reads it. */
interface RawApiTask {
  id: string;
  number?: number | null;
  title: string;
  description?: string;
  status?: string;
  assignee?: { id?: string; name?: string; avatarUrl?: string };
  assigneeId?: string;
  company?: { id: string; name: string; logoUrl?: string; color?: string };
  dueDate?: string;
  createdAt: string;
  labels?: string[];
}

interface TasksViewProps {
  projectId?: string;
  initialTasks?: RawApiTask[];
}

function formatDueLabel(dueDate: Date, now: Date, st: Translate, formatShort: (date: Date) => string): string {
  if (isSameDay(dueDate, now)) return st('projects.tasks.groupToday');
  if (isSameDay(dueDate, addDays(now, 1))) return st('sweep.weldflow.tasksView.tomorrow');
  return formatShort(dueDate);
}

function getStatusLabel(status: string | undefined, st: Translate) {
  switch (status) {
    case 'backlog':
      return st('projects.tasks.statusBacklog');
    case 'todo':
      return st('projects.tasks.statusTodo');
    case 'in_progress':
      return st('projects.tasks.statusInProgress');
    case 'review':
      return st('projects.tasks.statusInReview');
    case 'testing':
      return st('projects.tasks.statusTesting');
    case 'done':
      return st('projects.tasks.statusDone');
    case 'cancelled':
      return st('projects.tasks.statusCancelled');
    default:
      return null;
  }
}

type Translate = ReturnType<typeof useTranslations>;

// The columns after the name follow the list's own width (`@container` on the
// page): they move together first, then the company goes, so the name, which is
// what people look for, is the last thing to shrink.
const COLUMNS = 'flex shrink-0 items-center gap-4 @min-[900px]:gap-8 @min-[1280px]:gap-32';
const COMPANY_COLUMN = 'hidden w-32 @min-[720px]:block';

interface TaskItemActions {
  availableLabels: ProjectLabel[];
  onOpen: (task: Task) => void;
  onToggle: (taskId: string) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  st: Translate;
}

function TaskItem({ task, availableLabels, onOpen, onToggle, onDelete, st }: Readonly<{ task: Task } & TaskItemActions>) {
  const now = useTaskDates().now();
  const isOverdue = task.dueDate && task.dueDate < startOfDay(now);

  const { formatShort } = useDateLocale();
  const statusLabel = getStatusLabel(task.status, st);

  return (
    <div
      role="button"
      tabIndex={0}
      className="group flex items-center gap-3 py-2.5 px-3 -mx-3 hover:bg-gray-50 dark:hover:bg-background/50 rounded-lg transition-colors cursor-pointer"
      onClick={() => onOpen(task)}
      onKeyDown={activateOnKey(() => onOpen(task))}
    >
      <Checkbox
        checked={task.completed}
        onCheckedChange={(_checked) => {
          void onToggle(task.id);
        }}
        onClick={(e) => e.stopPropagation()}
        className="h-4 w-4 shadow-none"
      />

      <div className="min-w-0 flex-1 flex items-center gap-3">
        {task.number != null && (
          <TaskNumberBadge number={task.number} className="flex-shrink-0" />
        )}
        <span className={cn(
          "min-w-0 truncate text-sm",
          task.completed && "line-through text-muted-foreground"
        )}>
          {task.title}
        </span>
        {task.labels && task.labels.length > 0 && (
          <div className="hidden min-w-0 shrink-[999] items-center gap-1 overflow-hidden @min-[720px]:flex">
            {task.labels.map(labelId => {
              const label = availableLabels.find(l => l.id === labelId);
              if (!label) return null;
              return (
                <span
                  key={labelId}
                  className="min-w-0 truncate px-1.5 py-0.5 rounded text-[10px] font-medium text-white"
                  style={{ backgroundColor: label.color }}
                >
                  {label.name}
                </span>
              );
            })}
          </div>
        )}
      </div>

      <div className={COLUMNS}>
        {/* Company - fixed width */}
        <div className={COMPANY_COLUMN}>
          {task.linkedCompany && (
            <Button
              variant="ghost"
              onClick={(e) => e.stopPropagation()}
              className="flex max-w-full items-center gap-1.5 hover:bg-gray-100 dark:hover:bg-secondary px-2 py-0.5 -mx-2 rounded transition-colors"
            >
              <div
                className="h-3 w-3 rounded-sm"
                style={{ backgroundColor: task.linkedCompany.color || '#6B7280' }}
              />
              <span className="truncate text-xs text-gray-600 dark:text-muted-foreground">
                {task.linkedCompany.name}
              </span>
            </Button>
          )}
        </div>

        {/* Status - fixed width */}
        <div className="w-24">
          {statusLabel && (
            <TagLabel tag={statusLabel} />
          )}
        </div>

        {/* Due - fixed width */}
        <div className="w-24">
          {task.dueDate && (
            <div className={cn(
              "flex items-center gap-1 text-xs",
              isOverdue ? "text-red-600" : "text-gray-500"
            )}>
              <Calendar className="h-3 w-3" />
              <span className={cn('tabular-nums', !isOverdue && 'text-foreground')}>
                {formatDueLabel(task.dueDate, now, st, formatShort)}
              </span>
            </div>
          )}
        </div>

        {/* Assignee - fixed width */}
        <div className="w-6">
          {task.assignee && (
            <MemberAvatar
              userId={task.assignee.id}
              name={task.assignee.name}
              picture={task.assignee.avatarUrl}
              className="h-6 w-6"
              fallbackClassName="text-[9px] bg-gray-100 dark:bg-secondary"
            />
          )}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => e.stopPropagation()}
              className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <MoreVertical className="h-3 w-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem>{st('sweep.weldflow.edit')}</DropdownMenuItem>
            <DropdownMenuItem>{st('sweep.weldflow.notesView.duplicate')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-red-600"
              onClick={() => onDelete(task.id)}
            >
              {st('sweep.weldflow.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function TaskSection({ title, tasks, count, showDivider = true, itemActions }: Readonly<{
  title: string;
  tasks: Task[];
  count?: number;
  showDivider?: boolean;
  itemActions: TaskItemActions;
}>) {
  if (tasks.length === 0) return null;

  return (
    <>
      <div className="mb-10">
        {/* Title row */}
        <h2 className="text-sm font-medium text-gray-600 dark:text-muted-foreground mb-2 flex items-center gap-2">
          {title}
          {(count !== undefined || tasks.length > 0) && (
            <span className="bg-gray-100 dark:bg-secondary rounded-sm text-xs w-5 h-5 flex items-center justify-center">
              {count ?? tasks.length}
            </span>
          )}
        </h2>

        <div className="space-y-0.5">
          {tasks.map(task => (
            <TaskItem key={task.id} task={task} {...itemActions} />
          ))}
        </div>
      </div>
      {showDivider && <hr className="border-gray-200 dark:border-border mb-8" />}
    </>
  );
}

export function TasksView({ projectId, initialTasks = [] }: Readonly<TasksViewProps>) {
  const st = useTranslations();
  const taskDates = useTaskDates();
  const { getClient } = useAppApiClient();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);
  const [isNewTaskModalOpen, setIsNewTaskModalOpen] = useState(false);
  const [availableLabels, setAvailableLabels] = useState<ProjectLabel[]>([]);
  const { open: openObjectPanel } = useObjectPanel();

  // Fetch this project's labels (plus legacy workspace-wide labels)
  useEffect(() => {
    async function loadLabels() {
      const result = await labelsApi.list(projectId);
      if (result.success && result.data) {
        setAvailableLabels(result.data);
      }
    }
    void loadLabels();
  }, [projectId]);

  
  // Transform API tasks to component format
  const transformApiTasks = (apiTasks: RawApiTask[]): Task[] => {
    return apiTasks.map((task) => ({
      id: task.id,
      number: task.number ?? null,
      title: task.title,
      description: task.description,
      completed: task.status === 'done' || task.status === 'completed',
      status: normalizeTaskStatus(task.status?.toLowerCase()) as 'backlog' | 'todo' | 'in_progress' | 'review' | 'testing' | 'done' | 'cancelled' || 'todo',
      assignee: task.assignee ? {
        id: task.assignee.id || task.assigneeId || '',
        name: task.assignee.name || st('common.labels.unknown'),
        avatarUrl: task.assignee.avatarUrl,
      } : undefined,
      linkedCompany: task.company ? {
        id: task.company.id,
        name: task.company.name,
        logoUrl: task.company.logoUrl,
        color: task.company.color || '#6B7280',
      } : undefined,
      dueDate: taskDates.read(task.dueDate),
      createdAt: new Date(task.createdAt),
      labels: task.labels ?? [],
    }));
  };

  // Initialize from server-side data
  useEffect(() => {
    if (initialTasks.length > 0) {
      const transformedTasks = transformApiTasks(initialTasks);
      setTasks(transformedTasks);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `transformApiTasks` is new every render
  }, [initialTasks, taskDates]);

  // Refetch tasks from API.
  // The old `/weldflow/*` paths never existed (api-worker mounts no weldflow routes);
  // the canonical surface is `/api/tasks`, scoped with `?projectId=`.
  const refetchTasks = async () => {
    try {
      const client = await getClient();
      const path = projectId ? `/tasks?projectId=${projectId}` : '/tasks';
      const result = await client.get<{
        data: RawApiTask[];
        pagination: { totalCount: number; hasMore: boolean; cursor: string | null };
      }>(path);

      const transformedTasks = transformApiTasks(result.data ?? []);
      setTasks(transformedTasks);
    } catch (error) {
      console.error('Failed to refetch tasks:', error);
    }
  };

  // Filter tasks
  const filteredTasks = tasks.filter(task => {
    const matchesSearch = 
      task.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      task.linkedCompany?.name.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesCompleted = showCompleted || !task.completed;
    
    return matchesSearch && matchesCompleted;
  });

  // Group tasks by date, on the workspace's calendar
  const now = taskDates.now();
  const isToday = (date: Date) => isSameDay(date, now);
  const isTomorrow = (date: Date) => isSameDay(date, addDays(now, 1));
  const isThisWeek = (date: Date) => isSameWeek(date, now, { weekStartsOn: 1 });
  // After tomorrow, so a task sits in one section only.
  const isUpcoming = (date: Date) => date >= startOfDay(addDays(now, 2));
  const overdueTasks = filteredTasks.filter(t => 
    !t.completed && t.dueDate && t.dueDate < startOfDay(now)
  );
  const todayTasks = filteredTasks.filter(t => 
    !t.completed && t.dueDate && isToday(t.dueDate)
  );
  const tomorrowTasks = filteredTasks.filter(t => 
    !t.completed && t.dueDate && isTomorrow(t.dueDate)
  );
  const thisWeekTasks = filteredTasks.filter(t => 
    !t.completed && t.dueDate && isUpcoming(t.dueDate) && isThisWeek(t.dueDate)
  );
  const laterTasks = filteredTasks.filter(t => 
    !t.completed && t.dueDate && isUpcoming(t.dueDate) && !isThisWeek(t.dueDate)
  );
  const noDateTasks = filteredTasks.filter(t => 
    !t.completed && !t.dueDate
  );
  const completedTasks = filteredTasks.filter(t => t.completed);

  // Previous / next in the task panel step through the sections as shown.
  useObjectPanelNavigationSource({
    type: 'task',
    ids: [todayTasks, overdueTasks, tomorrowTasks, thisWeekTasks, laterTasks, noDateTasks, completedTasks]
      .flat()
      .map(t => t.id),
  });

  const toggleTask = async (taskId: string) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    try {
      const client = await getClient();
      // `PATCH /api/tasks/:id/toggle { currentStatus }` — same contract the
      // useCompleteTask / useUncompleteTask hooks already use.
      await client.patch<{ data: { id: string; status: string } }>(
        `/tasks/${taskId}/toggle`,
        { currentStatus: task.status || 'todo' }
      );
      await refetchTasks();
    } catch (error) {
      console.error('Failed to toggle task:', error);
      toast.error(st('sweep.weldflow.tasksView.updateFailed'));
    }
  };

  const deleteTask = async (taskId: string) => {
    try {
      const client = await getClient();
      // 204 No Content on success; the client throws on anything else.
      await client.delete<void>(`/tasks/${taskId}`);
      await refetchTasks();
      toast.success(st('sweep.weldflow.tasksView.deletedSuccessfully'));
    } catch (error) {
      console.error('Failed to delete task:', error);
      toast.error(st('sweep.weldflow.tasksView.deleteFailed'));
    }
  };

  const addTask = async (newTask: { title: string; description?: string; status?: string; dueDate?: Date }) => {
    try {
      const client = await getClient();
      await client.post<{ data: RawApiTask }>('/tasks', {
        projectId: projectId,
        title: newTask.title,
        description: newTask.description,
        status: newTask.status || 'todo',
        priority: 'medium',
        dueDate: taskDates.write(newTask.dueDate),
      });
      await refetchTasks();
      toast.success(st('sweep.weldflow.tasksView.createdSuccessfully'));
    } catch (error) {
      console.error('Failed to create task:', error);
      toast.error(st('sweep.weldflow.tasksView.createFailed'));
    }
  };

  
  const handleTaskClick = (task: Task) => {
    openObjectPanel({ type: 'task', id: task.id });
  };

  const itemActions: TaskItemActions = {
    availableLabels,
    onOpen: handleTaskClick,
    onToggle: toggleTask,
    onDelete: deleteTask,
    st,
  };

  // Stats
  const totalTasks = tasks.filter(t => !t.completed).length;
  const completedCount = tasks.filter(t => t.completed).length;

  return (
    <div className="@container min-h-screen bg-background">
      <div className="mx-auto p-4 @min-[720px]:p-8 max-w-[1600px] space-y-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{st('sweep.weldflow.tasksView.title')}</h1>
            <div className="flex items-center gap-6 mt-3">
              <div className="flex items-center gap-4 text-sm">
                <span className="flex items-center gap-1">
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                  <span className="font-medium">{completedCount}</span> {st('sweep.weldflow.tasksView.completed')}
                </span>
                <span className="text-muted-foreground">•</span>
                <span className="flex items-center gap-1">
                  <div className="h-4 w-4 rounded-full border-2 border-gray-400" />
                  <span className="font-medium">{totalTasks}</span> {st('sweep.weldflow.tasksView.todo')}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                <Columns className="h-3.5 w-3.5" />
              </Button>
              
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                    <Filter className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onClick={() => setShowCompleted(!showCompleted)}>
                    {showCompleted ? st('sweep.weldflow.tasksView.hideCompletedTasks') : st('sweep.weldflow.tasksView.showCompletedTasks')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem>
                    <User className="h-3.5 w-3.5 mr-2" />
                    {st('sweep.weldflow.tasksView.myTasks')}
                  </DropdownMenuItem>
                  <DropdownMenuItem>
                    <Building2 className="h-3.5 w-3.5 mr-2" />
                    {st('sweep.weldflow.notesView.byCompany')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                type="text"
                placeholder={st('sweep.weldflow.tasksView.searchPlaceholder')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-8 pl-8 pr-3 w-[200px]"
              />
            </div>

            <Button 
              size="sm" 
              className="h-8"
              onClick={() => setIsNewTaskModalOpen(true)}
            >
              <Plus className="h-3.5 w-3.5 mr-0.5" />
              {st('sweep.weldflow.tasksView.newTask')}
            </Button>
          </div>
        </div>

        {/* Task List */}
        <div className="mt-8">
          {/* Today section title with column headers */}
          {todayTasks.length > 0 && (
            <>
              <div className="flex items-center gap-3 py-2 px-3 -mx-3 mb-3">
                {/* Today title */}
                <h2 className="text-sm font-medium text-gray-600 dark:text-muted-foreground flex items-center gap-2">
                  {st('sweep.weldflow.notesView.today')}
                  <span className="bg-gray-100 dark:bg-secondary rounded-sm text-xs w-5 h-5 flex items-center justify-center">
                    {todayTasks.length}
                  </span>
                </h2>

                {/* Column header labels */}
                <div className="flex-1 flex items-center gap-3 text-sm font-medium text-gray-500 dark:text-muted-foreground">
                  <div className="h-4 w-4"></div> {/* Checkbox space */}
                  <div className="flex-1"></div> {/* Task title space */}
                  <div className={COLUMNS}>
                    <span className={COMPANY_COLUMN}>{st('sweep.weldflow.newTaskModal.company')}</span>
                    <span className="w-24">{st('sweep.weldflow.tasksView.status')}</span>
                    <span className="w-24">{st('sweep.weldflow.tasksView.due')}</span>
                    <span className="w-6">{st('sweep.weldflow.newTaskModal.assignee')}</span>
                    <span className="w-6"></span> {/* Menu button space */}
                  </div>
                </div>
              </div>

              {/* Horizontal line under headers */}
              <hr className="border-gray-200 dark:border-border mb-2" />

              {/* Today tasks */}
              <div className="space-y-0.5 mb-10">
                {todayTasks.map(task => (
                  <TaskItem key={task.id} task={task} {...itemActions} />
                ))}
              </div>
            </>
          )}
          {overdueTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.tasksView.overdue')}
              tasks={overdueTasks}
              showDivider={false}
              itemActions={itemActions}
            />
          )}
          {tomorrowTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.tasksView.tomorrow')}
              tasks={tomorrowTasks}
              showDivider={false}
              itemActions={itemActions}
            />
          )}
          {thisWeekTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.notesView.thisWeek')}
              tasks={thisWeekTasks}
              showDivider={false}
              itemActions={itemActions}
            />
          )}
          {laterTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.tasksView.later')}
              tasks={laterTasks}
              showDivider={false}
              itemActions={itemActions}
            />
          )}
          {noDateTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.tasksView.noDate')}
              tasks={noDateTasks}
              showDivider={false}
              itemActions={itemActions}
            />
          )}
          {showCompleted && completedTasks.length > 0 && (
            <TaskSection
              title={st('sweep.weldflow.tasksView.completedTitle')}
              tasks={completedTasks}
              count={completedCount}
              showDivider={false}
              itemActions={itemActions}
            />
          )}

          {filteredTasks.length === 0 && (
            <div className="text-center py-12">
              <p className="text-gray-500">{st('sweep.weldflow.tasksView.noTasksFound')}</p>
              <p className="text-sm text-muted-foreground mt-1">
                {st('sweep.weldflow.tasksView.noTasksFoundDesc')}
              </p>
            </div>
          )}
        </div>
      </div>
      
      {/* New Task Modal */}
      <NewTaskModal
        isOpen={isNewTaskModalOpen}
        onClose={() => setIsNewTaskModalOpen(false)}
        onSave={addTask}
      />

    </div>
  );
}
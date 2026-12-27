
import { useEffect, useRef, useState, useTransition } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Label } from '@weldsuite/ui/components/label';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { Calendar } from '@weldsuite/ui/components/calendar';
import { CalendarIcon, Repeat2 } from 'lucide-react';
import { useTaskDates } from '@/contexts/task-dates-context';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { formatLocalized as format } from '@/lib/i18n/date-locale';
import { tasksApi } from '@/app/weldflow/lib/api-client';
import {
  RepeatConfigMenu,
  repeatLabel,
  buildRepeatPayload,
  type RepeatFrequency,
  type RepeatUnit,
} from '@/components/tasks/repeat-config';
import { focusPickerList } from '@weldsuite/ui/components/picker-menu';

import type { Priority as TaskPriority } from '@weldsuite/db/schema/tasks';

type TaskStatus = 'todo' | 'in_progress' | 'done';

/** The tasks `Priority` values, most pressing first. */
const TASK_PRIORITIES: TaskPriority[] = ['critical', 'high', 'medium', 'low', 'none'];

/** The record a task is created from; it is stored on the task, which links back to it. */
export interface CreateTaskSource {
  type: 'desk_conversation';
  id: string;
}

interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTitle?: string;
  defaultDescription?: string;
  /** The due date the form starts with; none when left out. */
  defaultDueDate?: Date;
  /** Where the task comes from (a WeldDesk ticket), stored as its source. */
  source?: CreateTaskSource;
  /** The company and the person in WeldCRM the task is about. */
  record?: { companyId?: string; personId?: string };
  onTaskCreated?: (task: unknown) => void;
}

export function CreateTaskDialog({
  open,
  onOpenChange,
  defaultTitle = '',
  defaultDescription = '',
  defaultDueDate,
  source,
  record,
  onTaskCreated,
}: Readonly<CreateTaskDialogProps>) {
  const t = useTranslations();
  const taskDates = useTaskDates();
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState(defaultDescription);
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState<Date | undefined>(defaultDueDate);
  // Scheduler fields
  const [durationValue, setDurationValue] = useState<number>(30);
  const [durationUnit, setDurationUnit] = useState<'min' | 'hr'>('min');
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [repeat, setRepeat] = useState<RepeatFrequency | null>(null);
  const [repeatInterval, setRepeatInterval] = useState<number>(1);
  const [repeatUnit, setRepeatUnit] = useState<RepeatUnit>('days');

  // Reset the form whenever the parent opens the dialog (it is controlled, so
  // Radix never reports that opening), starting from the current defaults.
  // Only on the closed → open step: defaults that change while it is open
  // (a new message on the ticket) must not wipe what the user typed.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setTitle(defaultTitle);
      setDescription(defaultDescription);
      setStatus('todo');
      setPriority('medium');
      setDueDate(defaultDueDate);
      setDurationValue(30);
      setDurationUnit('min');
      setStartDate(undefined);
      setRepeat(null);
      setRepeatInterval(1);
      setRepeatUnit('days');
    }
    wasOpen.current = open;
  }, [open, defaultTitle, defaultDescription, defaultDueDate]);

  const handleOpenChange = (newOpen: boolean) => {
    onOpenChange(newOpen);
  };

  const handleCreateTask = () => {
    if (!title.trim()) return;

    const durationMinutes = durationUnit === 'hr' ? durationValue * 60 : durationValue;

    startTransition(async () => {
      const result = await tasksApi.createGlobal({
        title: title.trim(),
        description: description.trim() || undefined,
        status,
        priority,
        dueDate: taskDates.write(dueDate),
        duration: durationMinutes,
        startDate: taskDates.write(startDate),
        repeat: buildRepeatPayload(repeat, repeatInterval, repeatUnit),
        ...(source ? { sourceType: source.type, sourceId: source.id } : {}),
        ...(record ? { customerId: record.companyId, personId: record.personId } : {}),
      });

      if (result.success && result.data) {
        toast.success(t('sweep.shared.taskCreated'));
        onTaskCreated?.(result.data);
        onOpenChange(false);
        // Reset form
        setTitle('');
        setDescription('');
        setStatus('todo');
        setPriority('medium');
        setDueDate(undefined);
        setDurationValue(30);
        setDurationUnit('min');
        setStartDate(undefined);
        setRepeat(null);
        setRepeatInterval(1);
        setRepeatUnit('days');
      } else {
        toast.error(result.error || t('sweep.shared.failedToCreateTask'));
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t('sweep.shared.addTask')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="task-title" className="text-[13px]">{t('sweep.shared.title')}</Label>
            <Input
              id="task-title"
              placeholder={t('sweep.shared.taskTitlePlaceholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="focus-visible:ring-0 focus-visible:ring-offset-0"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="task-description" className="text-[13px]">{t('sweep.shared.description')}</Label>
            <Textarea
              id="task-description"
              placeholder={t('sweep.shared.addMoreDetailsPlaceholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="focus-visible:ring-0 focus-visible:ring-offset-0"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label className="text-[13px]">{t('sweep.shared.status')}</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
                <SelectTrigger className="focus:ring-0 focus:ring-offset-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todo">{t('sweep.shared.taskStatus.todo')}</SelectItem>
                  <SelectItem value="in_progress">{t('sweep.shared.taskStatus.inProgress')}</SelectItem>
                  <SelectItem value="done">{t('sweep.shared.taskStatus.done')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label className="text-[13px]">{t('sweep.shared.priority')}</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
                <SelectTrigger className="focus:ring-0 focus:ring-offset-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_PRIORITIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`sweep.shared.taskPriority.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label className="text-[13px]">{t('sweep.shared.dueDate')}</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "justify-start text-left font-normal focus:ring-0 focus:ring-offset-0",
                    !dueDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {dueDate ? format(dueDate, "PPP") : t('sweep.shared.selectADate')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={dueDate}
                  onSelect={setDueDate}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
          {/* Duration */}
          <div className="grid gap-2">
            <Label className="text-[13px]">{t('sweep.shared.duration')}</Label>
            <div className="flex gap-2">
              <Input
                type="number"
                min={1}
                value={durationValue}
                onChange={(e) => setDurationValue(Math.max(1, Number.parseInt(e.target.value) || 1))}
                className="focus-visible:ring-0 focus-visible:ring-offset-0 flex-1"
              />
              <Select value={durationUnit} onValueChange={(v) => setDurationUnit(v as 'min' | 'hr')}>
                <SelectTrigger className="w-20 focus:ring-0 focus:ring-offset-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="min">{t('sweep.shared.durationUnit.min')}</SelectItem>
                  <SelectItem value="hr">{t('sweep.shared.durationUnit.hr')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Earliest Start */}
          <div className="grid gap-2">
            <Label className="text-[13px]">
              {t('sweep.shared.earliestStart')}{' '}
              <span className="text-muted-foreground font-normal">({t('sweep.shared.optional')})</span>
            </Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "justify-start text-left font-normal focus:ring-0 focus:ring-offset-0",
                    !startDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {startDate ? format(startDate, "PPP") : t('sweep.shared.selectADate')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={startDate}
                  onSelect={setStartDate}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Repeat */}
          <div className="grid gap-2">
            <Label className="text-[13px]">{t('sweep.shared.repeat')}</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className="justify-start text-left font-normal focus:ring-0 focus:ring-offset-0 gap-2"
                >
                  <Repeat2 className="h-4 w-4 text-muted-foreground" />
                  {repeat
                    ? repeatLabel(repeat, repeatInterval, repeatUnit, t)
                    : <span className="text-muted-foreground">{t('sweep.shared.noRepeat')}</span>}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-0" align="start" onOpenAutoFocus={focusPickerList}>
                <RepeatConfigMenu
                  repeat={repeat}
                  repeatInterval={repeatInterval}
                  repeatUnit={repeatUnit}
                  onRepeatChange={setRepeat}
                  onIntervalChange={setRepeatInterval}
                  onUnitChange={setRepeatUnit}
                />
                {repeat === 'custom' && (
                  <p className="text-[11px] text-muted-foreground px-2 py-1.5 border-t">
                    {t('sweep.shared.advancedRecurrenceHint')}
                  </p>
                )}
              </PopoverContent>
            </Popover>
          </div>

        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('sweep.shared.cancel')}
          </Button>
          <Button onClick={handleCreateTask} disabled={!title.trim() || isPending}>
            {t('sweep.shared.addTask')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

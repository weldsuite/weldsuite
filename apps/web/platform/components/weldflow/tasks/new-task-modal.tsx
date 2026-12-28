
import { useState, useEffect, useRef } from 'react';
import { formatShortDateNow } from '@/lib/i18n/date-locale';
import { Dialog, DialogContent, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { MemberAvatar } from '@/components/member-avatar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@weldsuite/ui/components/select';
import {
  X,
  Calendar,
  User,
  Building2,
  Clock,
} from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';

interface NewTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (task: { title: string; description?: string; status?: string; dueDate?: Date }) => void;
}

// Demo directory the quick-create form picks from.
function getAssigneeName(assigneeId: string): string {
  return assigneeId === '1' ? 'John Doe' : 'Sarah Chen';
}

function getAssigneeFirstName(assigneeId: string): string {
  return assigneeId === '1' ? 'John' : 'Sarah';
}

function getCompany(companyId: string): { name: string; color: string } {
  if (companyId === '1') return { name: 'TechCorp', color: '#FF5A5F' };
  if (companyId === '2') return { name: 'GlobalTech', color: '#00D084' };
  return { name: 'StartupX', color: '#0063E0' };
}

export function NewTaskModal({ isOpen, onClose, onSave }: Readonly<NewTaskModalProps>) {
  const st = useTranslations();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [duration, setDuration] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      setTitle('');
      setDescription('');
      setDueDate('');
      setAssigneeId('');
      setCompanyId('');
      setDuration('30');
    }
  }, [isOpen]);

  const handleSave = () => {
    if (!title.trim()) return;

    const newTask = {
      id: Date.now().toString(),
      title,
      description,
      completed: false,
      duration: duration ? Number.parseInt(duration, 10) : undefined,
      dueDate: dueDate ? new Date(dueDate) : undefined,
      assignee: assigneeId ? { 
        id: assigneeId, 
        name: getAssigneeName(assigneeId)
      } : undefined,
      linkedCompany: companyId ? { id: companyId, ...getCompany(companyId) } : undefined,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    onSave(newTask);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="max-w-md p-0 gap-0"
        showCloseButton={false}
        confirmDiscard
        onOpenAutoFocus={(e) => {
          // Start in the task name rather than on the header's close button.
          e.preventDefault();
          titleInputRef.current?.focus();
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <DialogTitle className="text-base font-medium">{st('sweep.weldflow.newTaskModal.title')}</DialogTitle>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Content */}
        <div className="px-6 py-5 space-y-4">
          {/* Title */}
          <input
            ref={titleInputRef}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={st('sweep.weldflow.newTaskModal.taskNamePlaceholder')}
            className="w-full text-sm border-none outline-none bg-transparent placeholder:text-muted-foreground"
          />

          {/* Description */}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={st('sweep.weldflow.newTaskModal.descriptionPlaceholder')}
            className="w-full min-h-[60px] text-sm border-none outline-none bg-transparent resize-none placeholder:text-muted-foreground"
          />

          {/* Quick Properties */}
          <div className="flex flex-wrap gap-2">
            {/* Due Date */}
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs font-normal pl-2 pr-3"
                onClick={() => document.getElementById('dueDate')?.click()}
              >
                <Calendar className="h-3 w-3 mr-1.5" />
                {dueDate ? formatShortDateNow(dueDate) : st('sweep.weldflow.newTaskModal.dueDate')}
              </Button>
              <input
                id="dueDate"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </div>

            {/* Assignee */}
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger className="h-7 text-xs font-normal w-auto">
                <div className="flex items-center gap-1.5">
                  <User className="h-3 w-3" />
                  {assigneeId ? getAssigneeFirstName(assigneeId) : st('sweep.weldflow.newTaskModal.assignee')}
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">
                  <div className="flex items-center gap-2">
                    <MemberAvatar name="John Doe" className="h-4 w-4" fallbackClassName="text-[7px]" />
                    {/* i18n-ignore: mock data */}
                    <span className="text-xs">John Doe</span>
                  </div>
                </SelectItem>
                <SelectItem value="2">
                  <div className="flex items-center gap-2">
                    <MemberAvatar name="Sarah Chen" className="h-4 w-4" fallbackClassName="text-[7px]" />
                    {/* i18n-ignore: mock data */}
                    <span className="text-xs">Sarah Chen</span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Duration */}
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs font-normal pl-2 pr-3"
                onClick={() => document.getElementById('duration')?.focus()}
              >
                <Clock className="h-3 w-3 mr-1.5" />
                {duration ? st('sweep.weldflow.newTaskModal.durationMinutes', { count: duration }) : st('sweep.weldflow.newTaskModal.duration')}
              </Button>
              <input
                id="duration"
                type="number"
                min="0"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder={st('sweep.weldflow.newTaskModal.minutesAbbreviation')}
                className="absolute inset-0 opacity-0 w-full cursor-pointer"
              />
            </div>

            {/* Company */}
            <Select value={companyId} onValueChange={setCompanyId}>
              <SelectTrigger className="h-7 text-xs font-normal w-auto">
                <div className="flex items-center gap-1.5">
                  {companyId ? (
                    <>
                      <div 
                        className="h-2.5 w-2.5 rounded-sm" 
                        style={{ 
                          backgroundColor: getCompany(companyId).color
                        }} 
                      />
                      {getCompany(companyId).name}
                    </>
                  ) : (
                    <>
                      <Building2 className="h-3 w-3" />
                      {st('sweep.weldflow.newTaskModal.company')}
                    </>
                  )}
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">
                  <div className="flex items-center gap-2">
                    <div className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: '#FF5A5F' }} />
                    {/* i18n-ignore: mock data */}
                    <span className="text-xs">TechCorp</span>
                  </div>
                </SelectItem>
                <SelectItem value="2">
                  <div className="flex items-center gap-2">
                    <div className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: '#00D084' }} />
                    {/* i18n-ignore: mock data */}
                    <span className="text-xs">GlobalTech</span>
                  </div>
                </SelectItem>
                <SelectItem value="3">
                  <div className="flex items-center gap-2">
                    <div className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: '#0063E0' }} />
                    {/* i18n-ignore: mock data */}
                    <span className="text-xs">StartupX</span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t flex items-center justify-end gap-2">
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={onClose}
            className="h-7 text-xs"
          >
            {st('sweep.weldflow.cancel')}
          </Button>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!title.trim()}
            className="h-7 text-xs"
          >
            {st('sweep.weldflow.newTaskModal.create')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
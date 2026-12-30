import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import { CreateTaskDialog } from '@/components/tasks/create-task-dialog';
import { useI18n } from '@/lib/i18n/provider';
import { signalCopy, signalTaskTitle } from '../lib/signal-text';

/** Tomorrow, the due date a follow-up task starts with. */
function tomorrow(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

export interface FollowUpTaskDialogProps {
  /** What the task follows up; it stays while the dialog closes. */
  signal: CrmSignal | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (signal: CrmSignal) => void;
}

/** The task form of a signal, with its title, customer and due date filled in. */
export function FollowUpTaskDialog({ signal, open, onOpenChange, onCreated }: Readonly<FollowUpTaskDialogProps>) {
  const { t, language } = useI18n();
  return (
    <CreateTaskDialog
      open={open}
      onOpenChange={onOpenChange}
      defaultTitle={signal ? signalTaskTitle(signal, signalCopy(t), language) : ''}
      defaultDueDate={open ? tomorrow() : undefined}
      record={signal ? { companyId: signal.company?.id, personId: signal.person?.id } : undefined}
      onTaskCreated={() => signal && onCreated(signal)}
    />
  );
}

import { useMemo, useState, useTransition, type ComponentProps } from 'react';
import { FolderKanban } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { useTaskDates } from '@/contexts/task-dates-context';
import { TaskDialog } from '@/app/weldcrm/task-dialog';
import { tasksApi } from '@/app/weldflow/lib/api-client';
import { projectPickerOption } from '@/app/weldflow/my-tasks/created-projects';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { usePeople, usePeopleByEmails, usePerson } from '@/components/objects/person/use-person-data';
import { useCreateTask } from '@/hooks/use-crm-tasks';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import { TICKET_TASK_SOURCE, ticketTaskKeys } from '@/hooks/queries/use-ticket-tasks-queries';
import { useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';

/** Which app the task is for: a WeldFlow task (in a project) or a WeldCRM task (on a customer). */
export type TicketTaskKind = 'flow' | 'crm';

interface TicketTaskDialogProps {
  kind: TicketTaskKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversation: DeskConversation;
  defaultTitle: string;
  defaultDescription: string;
}

type SharedProps = Omit<TicketTaskDialogProps, 'kind'>;
type SaveData = Parameters<ComponentProps<typeof TaskDialog>['onSave']>[0];

/**
 * A task from a ticket, in the task dialog WeldFlow and WeldCRM use. It starts
 * with the ticket's number, subject and the customer's latest message,
 * assigned to the agent, and is linked to the ticket (the details panel lists
 * it, the task links back). A WeldFlow task may go into a project; a WeldCRM
 * task is on the ticket's customer, as one made from their panel in WeldCRM.
 */
export function TicketTaskDialog({ kind, ...props }: Readonly<TicketTaskDialogProps>) {
  return kind === 'crm' ? <CrmTicketTaskDialog {...props} /> : <FlowTicketTaskDialog {...props} />;
}

function useTicketTaskBase(conversationId: string) {
  const qc = useQueryClient();
  const { user } = useUser();
  const { data: members } = useDeskWorkspaceMembers();
  const assignees = useMemo(
    () => (members ?? []).map((m) => ({ id: m.userId, name: m.name, avatar: m.picture ?? undefined })),
    [members],
  );
  const onCreated = () => qc.invalidateQueries({ queryKey: ticketTaskKeys.forConversation(conversationId) });
  return { userId: user?.id, assignees, onCreated };
}

function FlowTicketTaskDialog({ open, onOpenChange, conversation, defaultTitle, defaultDescription }: Readonly<SharedProps>) {
  const { t } = useI18n();
  const taskDates = useTaskDates();
  const base = useTicketTaskBase(conversation.id);
  const [isPending, startTransition] = useTransition();
  const [projectSearch, setProjectSearch] = useState('');
  const { data: projectsResult } = useProjects({ isActive: true, pageSize: 100, search: projectSearch || undefined });
  const projectOptions = useMemo(() => (projectsResult?.data ?? []).map(projectPickerOption), [projectsResult]);

  const save = (data: SaveData) => {
    startTransition(async () => {
      const result = await tasksApi.createGlobal({
        // The dialog's record is the project; a later search may have dropped it from the options.
        projectId: data.linkedCompanyId || undefined,
        title: data.title,
        description: data.description,
        status: data.status,
        priority: data.priority,
        dueDate: taskDates.write(data.dueDate),
        duration: data.duration,
        labels: data.labels,
        assigneeId: data.assigneeId,
        assigneeIds: data.assigneeIds,
        repeat: data.repeat || undefined,
        sourceType: TICKET_TASK_SOURCE,
        sourceId: conversation.id,
      });
      if (result.success && result.data) {
        toast.success(t.projects.myTasks.taskCreated);
        void base.onCreated();
        onOpenChange(false);
      } else {
        toast.error(result.error || t.projects.myTasks.taskCreateFailed);
      }
    });
  };

  return (
    <TaskDialog
      open={open}
      onOpenChange={onOpenChange}
      editingTask={null}
      defaultTitle={defaultTitle}
      defaultDescription={defaultDescription}
      defaultAssignee={base.userId}
      availableAssignees={base.assignees}
      availableCompanies={projectOptions}
      onRecordSearchChange={setProjectSearch}
      recordLabel={t.projects.myTasks.selectProject}
      recordRowLabel={t.projects.myTasks.filterProject}
      recordIcon={FolderKanban}
      recordSearchPlaceholder={t.projects.project.searchProjects}
      recordEmptyLabel={t.projects.project.noProjects}
      isPending={isPending}
      onSave={save}
      onUpdate={() => {}}
    />
  );
}

/** The ticket's CRM person: its contact, else the person with the customer's email. */
function useTicketPerson(conversation: DeskConversation) {
  const contactId = conversation.contactId;
  const email = contactId ? null : conversation.email?.trim() || null;
  const linked = usePerson(contactId ?? '', Boolean(contactId));
  const byEmail = usePeopleByEmails(email ? [email] : [], Boolean(email));
  const person = linked.data?.data ?? byEmail.data?.data?.[0];
  const resolving = !person && ((Boolean(contactId) && linked.isLoading) || (Boolean(email) && byEmail.isLoading));
  return { person, resolving };
}

function CrmTicketTaskDialog(props: Readonly<SharedProps>) {
  const { person, resolving } = useTicketPerson(props.conversation);
  if (person || resolving) {
    const locked = person
      ? { id: person.id, name: person.displayName || person.email || '', avatar: person.avatarUrl || undefined }
      : undefined;
    return <CrmTaskForm {...props} lockedRecord={locked} personId={person?.id} hideRecord={!locked} />;
  }
  return <CrmTaskFormWithPicker {...props} />;
}

/** No CRM person for the ticket: pick a company or person, as on WeldCRM's tasks page. */
function CrmTaskFormWithPicker(props: Readonly<SharedProps>) {
  const [search, setSearch] = useState('');
  const { data: companiesData } = useCompanies({ limit: 100, search: search || undefined });
  const { data: peopleData } = usePeople({ limit: 100, search: search || undefined, inCrm: true });
  const companies = useMemo(
    () =>
      (companiesData?.data ?? []).flatMap((c) => {
        const name = c.name || c.tradingName || c.displayName;
        return name ? [{ id: c.id, name, avatar: c.avatarUrl || undefined }] : [];
      }),
    [companiesData],
  );
  const people = useMemo(
    () =>
      (peopleData?.data ?? []).flatMap((p) =>
        p.displayName ? [{ id: p.id, name: p.displayName, avatar: p.avatarUrl || undefined }] : [],
      ),
    [peopleData],
  );
  return <CrmTaskForm {...props} companies={companies} people={people} onRecordSearchChange={setSearch} />;
}

interface CrmTaskFormProps extends SharedProps {
  /** The ticket's person: the task is on them and the record row can't change. */
  lockedRecord?: { id: string; name: string; avatar?: string };
  personId?: string;
  hideRecord?: boolean;
  companies?: Array<{ id: string; name: string; avatar?: string }>;
  people?: Array<{ id: string; name: string; avatar?: string }>;
  onRecordSearchChange?: (query: string) => void;
}

function CrmTaskForm({
  open,
  onOpenChange,
  conversation,
  defaultTitle,
  defaultDescription,
  lockedRecord,
  personId,
  hideRecord,
  companies = [],
  people,
  onRecordSearchChange,
}: Readonly<CrmTaskFormProps>) {
  const base = useTicketTaskBase(conversation.id);
  const createTask = useCreateTask();
  const picking = !lockedRecord && !hideRecord;

  const save = (data: SaveData) => {
    const link = personId
      ? { personId, linkedCompanyId: undefined }
      : { personId: data.personId, linkedCompanyId: data.linkedCompanyId };
    createTask.mutate(
      { ...data, ...link, sourceType: TICKET_TASK_SOURCE, sourceId: conversation.id },
      {
        onSuccess: (result) => {
          if (!result.success) return;
          void base.onCreated();
          onOpenChange(false);
        },
      },
    );
  };

  return (
    <TaskDialog
      open={open}
      onOpenChange={onOpenChange}
      editingTask={null}
      defaultTitle={defaultTitle}
      defaultDescription={defaultDescription}
      defaultAssignee={base.userId}
      availableAssignees={base.assignees}
      availableCompanies={companies}
      availablePeople={people}
      onRecordSearchChange={onRecordSearchChange}
      recordRequired={picking}
      lockedRecord={lockedRecord}
      hideRecord={hideRecord}
      isPending={createTask.isPending}
      onSave={save}
      onUpdate={() => {}}
    />
  );
}

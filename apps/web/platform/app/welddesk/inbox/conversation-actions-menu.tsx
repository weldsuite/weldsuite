import { useState, type ReactNode } from 'react';
import { ContactRound, FilePlus2, FolderKanban } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { getTranslations } from '@/lib/i18n';
import { useRouter } from '@/lib/router';
import { useCreateDraftArticle } from '@/hooks/queries/use-desk-knowledge-queries';
import { useDeskConversation, type DeskConversation } from '@/hooks/queries/use-desk-queries';
import { ticketTaskDefaults } from './ticket-task-defaults';
import { TicketTaskDialog, type TicketTaskKind } from './ticket-task-dialog';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { TranslateMenuItem } from './translation/translate-toggle';
import { AssignSubmenu } from './assign-submenu';
import { useDeskTranslationAvailable } from './translation/translation-state';

interface ConversationActionsMenuProps {
  conversation: DeskConversation;
  /** More items for the menu (other ticket actions). */
  children?: ReactNode;
}

/**
 * The conversation header's "Actions" menu. First "Assign" (who has the
 * conversation, as a submenu), then its own items: "Translate"
 * (the customer's messages in the agent's language, on or off), "Create
 * WeldFlow task" and "Create WeldCRM task" (the task dialog those apps use,
 * prefilled from the ticket and linked to it: the details panel lists it, the
 * task links back; each when its app is installed), and "Create article", a help-center
 * draft from the customer's question and the team's public answers, opened in
 * the editor.
 */
export function ConversationActionsMenu({ conversation, children }: Readonly<ConversationActionsMenuProps>) {
  const t = getTranslations('helpdesk').ticketTasks;
  const k = getTranslations('helpdesk').knowledgeInbox;
  const router = useRouter();
  const { can } = usePermissions();
  const canCreateTask = can('tasks:create');
  const flowInstalled = useIsAppInstalled('weldflow');
  const crmInstalled = useIsAppInstalled('weldcrm');
  const canCreateFlowTask = canCreateTask && flowInstalled;
  const canCreateCrmTask = canCreateTask && crmInstalled;
  const canCreateArticle = can('articles:create');
  const canTranslate = useDeskTranslationAvailable();
  const draftArticle = useCreateDraftArticle();
  // The pane already holds the thread; this reads it from the cache.
  const { data } = useDeskConversation(conversation.id);
  // Mounted on the first "Create … task" (and kept for its closing animation), so the inbox
  // loads projects or CRM records only when needed.
  const [taskDialog, setTaskDialog] = useState<{ kind: TicketTaskKind; open: boolean } | null>(null);

  const createArticle = async () => {
    try {
      const article = await draftArticle.mutateAsync(conversation.id);
      toast.success(k.articleCreated);
      router.push(`/welddesk/help-center/articles/${article.id}/edit`);
    } catch {
      toast.error(k.createArticleFailed);
    }
  };

  const defaults = ticketTaskDefaults(conversation, data?.data?.messages ?? [], t);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 data-[state=open]:bg-accent"
            data-testid="desk-inbox-conversation-actions"
          >
            {t.actionsMenu}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <AssignSubmenu conversation={conversation} />
          {(canTranslate || canCreateFlowTask || canCreateCrmTask || canCreateArticle || children) && <DropdownMenuSeparator />}
          <TranslateMenuItem conversationId={conversation.id} />
          {canCreateFlowTask && (
            <DropdownMenuItem onSelect={() => setTaskDialog({ kind: 'flow', open: true })} data-testid="desk-inbox-create-task">
              <FolderKanban className="h-4 w-4" />
              {t.createFlowTask}
            </DropdownMenuItem>
          )}
          {canCreateCrmTask && (
            <DropdownMenuItem onSelect={() => setTaskDialog({ kind: 'crm', open: true })} data-testid="desk-inbox-create-crm-task">
              <ContactRound className="h-4 w-4" />
              {t.createCrmTask}
            </DropdownMenuItem>
          )}
          {canCreateArticle && (
            <DropdownMenuItem
              onSelect={() => void createArticle()}
              disabled={draftArticle.isPending}
              title={k.createArticleHint}
              data-testid="desk-inbox-create-article"
            >
              <FilePlus2 className="h-4 w-4" />
              {k.createArticle}
            </DropdownMenuItem>
          )}
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
      {canCreateTask && taskDialog && (
        <TicketTaskDialog
          key={taskDialog.kind}
          kind={taskDialog.kind}
          open={taskDialog.open}
          onOpenChange={(open) => setTaskDialog({ kind: taskDialog.kind, open })}
          conversation={conversation}
          defaultTitle={defaults.title}
          defaultDescription={defaults.description}
        />
      )}
    </>
  );
}

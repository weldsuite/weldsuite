import { useRef, type MouseEvent } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, Loader2, PanelRight } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import { useManageDeskConversation, type DeskConversation, type DeskMessage } from '@/hooks/queries/use-desk-queries';
import { TranslateLanguageBadge } from './translation/translate-toggle';
import { ConversationLinkMenu } from './conversation-link-menu';
import { CreateTicketAction } from './create-ticket-action';
import { DeskCallButton } from '@/components/welddesk/phone/desk-call-button';

interface ConversationHeaderProps {
  conversation: DeskConversation;
  /** The loaded timeline; the call button reads the caller's number from it. */
  messages?: readonly DeskMessage[];
  liveCall?: boolean;
  /** Back to the list; its button shows only while the list is hidden (`DeskSplitLayout`). */
  onBack: () => void;
  /** The customer details panel beside the thread is showing; with `onToggleDetails` the header shows its toggle. */
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
}

export function ConversationHeader({ conversation, messages, liveCall = false, onBack, detailsOpen = false, onToggleDetails }: Readonly<ConversationHeaderProps>) {
  const t = getTranslations('deskInbox2');
  const manage = useManageDeskConversation();
  const isClosed = conversation.state === 'closed';

  // A double click is one click: the second one would close and reopen, or send the change twice.
  const busyRef = useRef(false);
  const toggleClose = async (event: MouseEvent) => {
    if (busyRef.current || event.detail > 1) return;
    busyRef.current = true;
    try {
      await manage.mutateAsync({ id: conversation.id, data: { action: isClosed ? 'open' : 'close' } });
      toast.success(isClosed ? t.header.reopenSuccess : t.header.closeSuccess);
    } catch {
      toast.error(t.header.manageError);
    } finally {
      busyRef.current = false;
    }
  };

  const displayTitle = conversation.title ?? conversation.name ?? conversation.email ?? t.pane.untitled;

  return (
    <div className="@container/desk-header flex items-center justify-between gap-2 px-3 md:px-4 h-[53px] border-b border-gray-200 dark:border-border flex-shrink-0">
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <Button
          variant="ghost"
          size="icon"
          className="@4xl/list-detail:hidden p-1.5 -ml-1 hover:bg-gray-100 dark:hover:bg-secondary rounded-md transition-colors flex-shrink-0"
          onClick={onBack}
          aria-label={t.header.backToList}
        >
          <ChevronLeft className="h-5 w-5 text-gray-600 dark:text-muted-foreground" />
        </Button>
        <h1 className="text-sm md:text-lg font-semibold text-gray-900 dark:text-foreground truncate">
          {displayTitle}
        </h1>
        {liveCall && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 flex-shrink-0">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
            {t.header.liveCall}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 md:gap-1.5 flex-shrink-0">
        <DeskCallButton conversation={conversation} messages={messages} />
        <TranslateLanguageBadge conversation={conversation} />
        <CreateTicketAction conversation={conversation} />
        <ConversationLinkMenu conversation={conversation} />
        <Button
          type="button"
          variant={isClosed ? 'outline' : 'default'}
          size="sm"
          className="h-8"
          onClick={(event) => void toggleClose(event)}
          disabled={manage.isPending}
          data-testid="desk-inbox-close"
        >
          {manage.isPending && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
          {isClosed ? t.header.reopen : t.header.close}
        </Button>
        {onToggleDetails && (
          <HeaderIconButton
            label={detailsOpen ? t.header.hideDetails : t.header.showDetails}
            onClick={onToggleDetails}
            aria-pressed={detailsOpen}
            className="hidden md:inline-flex"
          >
            <PanelRight />
          </HeaderIconButton>
        )}
      </div>
    </div>
  );
}

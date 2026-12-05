import type { ReactNode } from 'react';
import { Loader2, MessageCircle, X } from 'lucide-react';
import type { WidgetConfigResponse } from '@/lib/api/types';
import type { Messenger } from '@/hooks/use-messenger';
import { t } from '@/lib/i18n';
import { Avatar, readableOn, SendArrowIcon, timeAgo } from './parts';

interface MessagesViewProps {
  config: WidgetConfigResponse;
  messenger: Messenger;
  onNewConversation: () => void;
  onOpenConversation: (id: string) => void;
  onClose?: () => void;
}

export function MessagesView({ config, messenger, onNewConversation, onOpenConversation, onClose }: Readonly<MessagesViewProps>) {
  const color = config.branding.primaryColor;
  const { conversations, conversationsLoaded } = messenger;

  let body: ReactNode;
  if (!conversationsLoaded) {
    body = (
      <div className="flex justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
      </div>
    );
  } else if (conversations.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center text-center px-8 py-16">
        <MessageCircle className="h-8 w-8 text-gray-300 mb-3" />
        <p className="text-sm font-semibold text-gray-900">{t.messages.empty}</p>
        <p className="text-sm text-gray-500 mt-1">{t.messages.emptyHint}</p>
      </div>
    );
  } else {
    body = (
      <ul>
        {conversations.map((conversation) => {
          const unread = messenger.isUnread(conversation);
          const who = conversation.lastMessageFromTeam
            ? conversation.assignee?.name ?? config.team[0]?.name ?? t.common.support
            : t.thread.you;
          return (
            <li key={conversation.id}>
              <button
                type="button"
                onClick={() => onOpenConversation(conversation.id)}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-gray-50 transition border-b border-gray-50"
              >
                <Avatar
                  name={conversation.assignee?.name ?? config.team[0]?.name ?? t.common.support}
                  src={conversation.assignee?.avatar ?? config.team[0]?.avatar}
                  size={36}
                />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm truncate ${unread ? 'font-semibold text-gray-900' : 'text-gray-800'}`}>
                    {conversation.lastMessagePreview || conversation.title || t.common.conversation}
                  </p>
                  <p className="text-sm text-gray-500 truncate">
                    {who} · {timeAgo(conversation.lastMessageAt ?? conversation.createdAt)}
                    {conversation.state === 'closed' && ` · ${t.messages.closed}`}
                  </p>
                </div>
                {unread && <span className="h-2.5 w-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="messages-view">
      <header className="relative flex items-center justify-center h-14 border-b border-gray-100 flex-shrink-0">
        <h2 className="text-[15px] font-semibold text-gray-900">{t.messages.title}</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            data-testid="close-button"
            className="absolute right-2 rounded-xl p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition-colors"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        )}
      </header>

      <div className="widget-scrollbar flex-1 min-h-0 overflow-y-auto">{body}</div>

      <div className="flex justify-center py-3 flex-shrink-0">
        <button
          type="button"
          onClick={onNewConversation}
          className="inline-flex h-10 items-center gap-4 rounded-[11px] px-4 text-sm font-semibold leading-5 transition-opacity hover:opacity-90"
          style={{ backgroundColor: color, color: readableOn(color) }}
        >
          {t.home.sendMessage}
          <SendArrowIcon />
        </button>
      </div>
    </div>
  );
}

import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useChannels } from '@/hooks/queries/use-weldchat-queries';
import { ChatHomeSkeleton } from './skeletons';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useLastWeldChatPage } from './hooks/use-last-weldchat-page';

/** Below this width an open chat takes the place of the list (`LIST_HIDDEN_BELOW`, `@4xl`: 56rem). */
const LIST_REPLACED_BELOW_REM = 56;

/**
 * Whether an open chat takes the place of the conversation list: on a phone,
 * and where the chat area is narrow (a tablet). This page is the list there,
 * so it must not jump into a conversation.
 */
function chatReplacesList(page: HTMLElement | null): boolean {
  if (window.matchMedia('(max-width: 767px)').matches) return true;
  const layout = page?.closest('[data-slot="list-detail-layout"]');
  if (!layout) return false;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return layout.clientWidth < LIST_REPLACED_BELOW_REM * rem;
}

export default function ChatPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useChannels();
  // Reopen the page the user last had open here; a deep link to a WeldChat page
  // never comes through this route, so it always wins.
  const lastPage = useLastWeldChatPage();

  const pageRef = useRef<HTMLDivElement>(null);
  const [stayOnList, setStayOnList] = useState(false);

  useEffect(() => {
    if (chatReplacesList(pageRef.current)) {
      setStayOnList(true);
      return;
    }
    if (lastPage === undefined) return;
    if (lastPage) {
      router.replace(lastPage);
      return;
    }
    if (!isLoading && data?.data) {
      const defaultChannel =
        data.data.find((ch) => ch.isDefault) || data.data[0];
      if (defaultChannel) {
        navigate({
          to: '/weldchat/$channelId',
          params: { channelId: defaultChannel.id },
          replace: true,
        });
      }
    }
  }, [lastPage, data, isLoading, navigate, router]);

  if (stayOnList) {
    return (
      <div ref={pageRef} className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {t.weldchat.dm.selectConversation}
      </div>
    );
  }
  if (isLoading || lastPage === undefined) {
    return (
      <div ref={pageRef} className="flex min-h-0 flex-1">
        <ChatHomeSkeleton />
      </div>
    );
  }

  if (isError && !data) {
    return (
      <div ref={pageRef} className="flex h-full items-center justify-center p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  // No channels yet - show welcome
  return (
    <div ref={pageRef} className="flex items-center justify-center h-full">
      <div className="text-center space-y-4">
        <h2 className="text-2xl font-semibold">{t.weldchat.page.welcome}</h2>
        <p className="text-muted-foreground">
          {t.weldchat.page.welcomeHint}
        </p>
      </div>
    </div>
  );
}

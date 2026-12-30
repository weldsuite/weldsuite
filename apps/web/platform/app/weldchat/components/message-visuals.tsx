/**
 * The visuals an agent showed in its reply (`metadata.visuals`, ADR
 * AGENT-017): charts, stat tiles, tables and record cards under the message
 * text. "Ask about this" writes `@Agent Tell me more about …` in the composer
 * of the thread the message is in.
 */

import { lazy, Suspense, useMemo } from 'react';
import { readVisualsMetadata } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { ChatVisualActionsProvider } from '@/components/weldagent/visuals/visual-actions-context';
import { ReplyTimeProvider } from '@/components/weldagent/work/reply-context';
import { getWorkStrings } from '@/components/weldagent/work/work-text';
import { fill } from '@/components/weldagent/visuals/fill';
import { Button } from '@weldsuite/ui/components/button';
import { WorkSharing } from './work-sharing';
import { requestCompose } from './chat-context';

// Charts pull in recharts: loaded only when a message carries a visual.
const ChatVisual = lazy(() =>
  import('@/components/weldagent/visuals/chat-visual').then((m) => ({ default: m.ChatVisual })),
);

const WorkCard = lazy(() =>
  import('@/components/weldagent/work/work-card').then((m) => ({ default: m.WorkCard })),
);

interface MessageVisualsProps {
  /** The conversation it is in, for sharing what an agent made with the people there. */
  channelId?: string;
  message: {
    authorId?: string | null;
    authorName?: string;
    authorType?: string;
    parentId?: string | null;
    createdAt?: string | Date;
    metadata?: unknown;
  };
}

export function MessageVisuals({ message, channelId }: Readonly<MessageVisualsProps>) {
  const visuals = useMemo(() => readVisualsMetadata(message.metadata), [message.metadata]);
  const agentId = message.authorId;
  const parentId = message.parentId ?? null;
  const ask = useMemo(
    () => (agentId ? (prompt: string) => requestCompose(parentId, `<@${agentId}> ${prompt}`) : undefined),
    [agentId, parentId],
  );
  const createdAt = message.createdAt == null ? null : new Date(message.createdAt).toISOString();
  if (message.authorType !== 'agent' || visuals.length === 0) return null;

  return (
    <ChatVisualActionsProvider ask={ask}>
      <div data-testid="chat-message-visuals" className="mt-2 max-w-3xl space-y-2">
        {visuals.map((visual, i) => (
          <Suspense
            // Specs have no id; position in the message is stable.
            key={`${visual.type}-${i}`}
            fallback={<div className="h-48 rounded-xl border" aria-hidden />}
          >
            {visual.type === 'work' ? (
              <ReplyTimeProvider value={createdAt}>
                <WorkCard
                  visual={visual}
                  agentName={message.authorName}
                  className="my-0"
                  foot={channelId ? (item) => <WorkSharing item={item} channelId={channelId} /> : undefined}
                  missingAction={(name) => (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2.5 text-xs"
                      onClick={() => requestCompose(parentId, fill(getWorkStrings().askAccessMessage, { name }))}
                    >
                      {getWorkStrings().askAccess}
                    </Button>
                  )}
                />
              </ReplyTimeProvider>
            ) : (
              <ChatVisual visual={visual} className="my-0" />
            )}
          </Suspense>
        ))}
      </div>
    </ChatVisualActionsProvider>
  );
}

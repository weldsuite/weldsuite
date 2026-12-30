import { useCallback } from 'react';
import { useAtom, useSetAtom } from 'jotai';
import { useTopic } from '@weldsuite/realtime/react';
import type { WorkspaceEvent } from '@weldsuite/realtime';
import { useUser } from '@/lib/auth';
import { usePathname, useRouter } from '@/lib/router';
import {
  deskPhoneConversationPath,
  isConversationOpen,
  isDeskPhoneEndedReason,
  textOrNull,
} from './desk-phone-events';
import { deskPhoneEndedAtom, deskPhoneIncomingAtom, type DeskPhoneIncoming } from './desk-phone-state';
import {
  deskCallTranslationAtom,
  parseCaption,
  parseTranslationEvent,
  withCaption,
  withTranslationEvent,
} from './call-translation/call-translation-state';

/** A `phone.incoming` event as the incoming-call card reads it; no engine means Telnyx. */
function incomingCall(callId: string, data: Record<string, unknown>): DeskPhoneIncoming {
  return {
    callId,
    conversationId: textOrNull(data.conversationId),
    fromNumber: textOrNull(data.fromNumber) ?? '',
    callerName: textOrNull(data.callerName),
    customerName: textOrNull(data.customerName),
    departmentId: textOrNull(data.departmentId),
    waitingSince: textOrNull(data.waitingSince) ?? new Date().toISOString(),
    engine: data.engine === 'livekit' ? 'livekit' : 'telnyx',
    receivedAt: Date.now(),
  };
}

/**
 * The member's personal inbox topic: `phone.incoming` (the server is dialing
 * this browser), `phone.answered` (this member won the call: the tab
 * that answered opens its conversation, the others stop ringing) and `phone.ended` (a ring that ended without this member).
 * Mount once, app-wide.
 */
export function useDeskPhoneRealtime(): void {
  const { user } = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const [incoming, setIncoming] = useAtom(deskPhoneIncomingAtom);
  const setEnded = useSetAtom(deskPhoneEndedAtom);
  const setTranslation = useSetAtom(deskCallTranslationAtom);

  const handle = useCallback(
    (event: WorkspaceEvent<Record<string, unknown> | null>) => {
      const data = event.data ?? {};
      const callId = textOrNull(data.callId);
      if (!callId) return;

      if (event.event === 'phone.incoming') {
        setEnded(null);
        setIncoming(incomingCall(callId, data));
        return;
      }

      // Live call translation: a finished line, or the translation changed under the agent.
      if (event.event === 'phone.caption') {
        const caption = parseCaption(data);
        if (caption) setTranslation((prev) => withCaption(prev, caption));
        return;
      }
      if (event.event === 'phone.translation') {
        const change = parseTranslationEvent(data);
        if (change) setTranslation((prev) => withTranslationEvent(prev, change));
        return;
      }

      if (event.event === 'phone.ended') {
        if (isDeskPhoneEndedReason(data.reason)) {
          setEnded({ callId, reason: data.reason, at: Date.now() });
        }
        return;
      }

      if (event.event === 'phone.answered') {
        // Answered in another of the member's tabs: this one stops ringing and
        // stays where it is. A call on Telnyx rings through its SDK, which ends
        // the ring itself.
        if (incoming?.callId === callId && incoming.engine === 'livekit' && !incoming.answering) {
          setIncoming(null);
          return;
        }
        const conversationId = textOrNull(data.conversationId);
        if (conversationId && !isConversationOpen(pathname, conversationId)) {
          router.push(deskPhoneConversationPath(conversationId));
        }
      }
    },
    [incoming, pathname, router, setEnded, setIncoming, setTranslation],
  );

  useTopic<Record<string, unknown> | null>(user?.id ? `inbox.${user.id}` : '', handle);
}

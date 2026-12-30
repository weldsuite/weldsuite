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
  type CallTranslationLive,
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
 * The call rings here and this tab isn't the one answering it: it stops
 * ringing and stays where it is. A call on Telnyx rings through its SDK,
 * which ends the ring itself.
 */
function answeredInAnotherTab(incoming: DeskPhoneIncoming | null, callId: string): boolean {
  return incoming?.callId === callId && incoming.engine === 'livekit' && !incoming.answering;
}

/** A finished caption line, or the translation changed under the agent; `null` for another event. */
function translationUpdate(
  name: string,
  data: Record<string, unknown>,
): ((prev: CallTranslationLive | null) => CallTranslationLive) | null {
  if (name === 'phone.caption') {
    const caption = parseCaption(data);
    return caption && ((prev) => withCaption(prev, caption));
  }
  if (name === 'phone.translation') {
    const change = parseTranslationEvent(data);
    return change && ((prev) => withTranslationEvent(prev, change));
  }
  return null;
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

      const translated = translationUpdate(event.event, data);
      if (translated) {
        setTranslation(translated);
        return;
      }

      if (event.event === 'phone.ended') {
        if (isDeskPhoneEndedReason(data.reason)) {
          setEnded({ callId, reason: data.reason, at: Date.now() });
        }
        return;
      }

      if (event.event === 'phone.answered') {
        if (answeredInAnotherTab(incoming, callId)) {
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


import { createContext, useContext, useState, ReactNode, useCallback, useRef, useEffect, useMemo } from 'react';
import { appApi } from '@/lib/api/app-api-browser-client';
import { useBeforeSignOut } from '@/lib/auth';
import { isCallableNumber } from '@/lib/telephony/number-status';
import {
  answerDeskPhoneCall,
  declineDeskPhoneCall,
  deskPhoneAnswerFailure,
} from '@/lib/api/domains/desk-phone-calls';
import { joinLiveKitCall, type LiveKitCallMedia, type LiveKitCallSession } from './livekit-call-session';

// Calls run on LiveKit (./livekit-call-session.ts): the create-call response
// carries the room to join (`media`). Inbound WeldDesk calls ring through the
// realtime `phone.incoming` event: answering claims the call on the server and
// joins its room.

/** The live call's audio, for level meters; both are null until the call has media. */
interface CallStreams {
  local: MediaStream | null;
  remote: MediaStream | null;
}

const NO_STREAMS: CallStreams = { local: null, remote: null };

/** The phone numbers the dialer offers. */
type DialerPhoneNumber = {
  id: string;
  phoneNumber: string;
  formattedNumber?: string;
  displayName?: string;
  isDefault?: boolean;
  provider?: string;
  status?: string | null;
  pausedAt?: string | null;
  /** "Record calls" on the number (Settings → Phone numbers). */
  enableRecording?: boolean | null;
};

type CallStatus = 'idle' | 'dialing' | 'ringing' | 'connecting' | 'connected' | 'ended' | 'failed';

/** Why answering a ringing call did not work; the UI words each one (the context holds no translations). */
export type AcceptIncomingError =
  | 'not_ringing'
  | 'answered_elsewhere'
  | 'microphone_denied'
  | 'microphone_unavailable'
  | 'answer_failed';

/** An inbound call that rings this browser (the realtime `phone.incoming` event). */
export interface IncomingCall extends InboundCallDetails {
  /** The WeldCall call row (its answer route and its room). */
  callId: string;
  /** The caller's number. */
  fromNumber: string;
}

/** What the platform knows about an inbound caller, kept on the call once it is answered. */
export interface InboundCallDetails {
  /** The WeldCall call row. */
  callId?: string | null;
  conversationId?: string | null;
  customerName?: string | null;
  callerName?: string | null;
  departmentId?: string | null;
  waitingSince?: string | null;
}

interface CallState {
  id?: string;
  status: CallStatus;
  direction?: 'inbound' | 'outbound';
  /** For an inbound call: who is calling and the WeldDesk conversation it belongs to. */
  inbound?: InboundCallDetails;
  /** The other party's number (the caller, for an inbound call). */
  toNumber: string;
  fromNumber: string;
  startedAt?: Date;
  connectedAt?: Date;
  duration: number;
  isRecording: boolean;
  isMuted: boolean;
  isOnHold: boolean;
  contactName?: string;
  customerName?: string;
  providerCallId?: string;
  workspaceId?: string;
}

interface CallContextType {
  isDialerOpen: boolean;
  setIsDialerOpen: (open: boolean) => void;
  callState: CallState | null;
  callStreams: CallStreams;
  startCall: (params: {
    toNumber: string;
    fromNumber: string;
    isRecording?: boolean;
    contactName?: string;
    customerName?: string;
    callId: string;
    workspaceId?: string;
    /** From the create-call response: the room the call's audio runs in. */
    media: LiveKitCallMedia;
  }) => Promise<{ success: boolean; error?: string }>;
  endCall: () => void;
  dismissCall: () => void;
  toggleMute: () => void;
  toggleHold: () => void;
  sendDigits: (digits: string) => void;
  isMinimized: boolean;
  setIsMinimized: (minimized: boolean) => void;
  phoneNumbers: DialerPhoneNumber[];
  setPhoneNumbers: (numbers: DialerPhoneNumber[]) => void;
  voipConfigured: boolean;
  setVoipConfigured: (configured: boolean) => void;
  /**
   * Answers an inbound call: checks the microphone, claims the
   * call on the server and joins its room. A refused claim (answered by a
   * colleague, no longer ringing) is reported as an error, never a call.
   */
  acceptIncomingCall: (call: IncomingCall) => Promise<{ success: boolean; error?: AcceptIncomingError }>;
  /** Declines an inbound call for this member only; the others keep ringing. */
  declineIncomingCall: (callId: string) => void;
  initialDialerNumber: string;
  setInitialDialerNumber: (number: string) => void;
}

const CallContext = createContext<CallContextType | null>(null);

/** One outbound call on LiveKit, from the moment its microphone check passed. */
interface LiveKitCallAttempt {
  /** The WeldCall call row (and its room). */
  callId: string;
  /** The person ended the call before it was fully set up. */
  cancelled: boolean;
  /** The joined room; null until the browser is in it. */
  session: LiveKitCallSession | null;
}

/** Ends a LiveKit call: the server deletes the room (the phone leg ends), then this browser leaves it. */
async function hangUpLiveKitCall(attempt: LiveKitCallAttempt): Promise<void> {
  try {
    await appApi.post(`/calls/${encodeURIComponent(attempt.callId)}/hangup`);
  } catch (error) {
    // Idempotent on the server; if it failed, leaving the room is what remains to do.
    console.error('[LiveKit] Hangup request failed:', error);
  }
  await attempt.session?.disconnect();
}

/** Whether a getUserMedia failure is a refused permission (as opposed to no or a busy microphone). */
function isMicrophoneDenied(error: Error): boolean {
  return error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError';
}

/** Maps a getUserMedia failure to a user-facing message. */
function getMicrophoneErrorMessage(error: Error): string {
  switch (error.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone access denied. Please allow microphone permissions in your browser settings and reload the page.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone found. Please connect a microphone and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Microphone is in use by another application. Please close other apps using the microphone.';
    default:
      return `Microphone error: ${error.message}`;
  }
}

export function CallProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [isDialerOpen, setIsDialerOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [callState, setCallState] = useState<CallState | null>(null);
  const [callStreams, setCallStreams] = useState<CallStreams>(NO_STREAMS);
  const [callableNumbers, setCallableNumbers] = useState<DialerPhoneNumber[]>([]);
  // The dialer offers only numbers that can call: not one still being ordered
  // or verified, and not one paused for an unpaid month.
  const setPhoneNumbers = useCallback(
    (numbers: DialerPhoneNumber[]) => setCallableNumbers(numbers.filter(isCallableNumber)),
    [],
  );
  const [voipConfigured, setVoipConfigured] = useState(false);
  const [initialDialerNumber, setInitialDialerNumber] = useState('');
  const durationInterval = useRef<NodeJS.Timeout | null>(null);
  // The LiveKit call in progress: set when it starts, cleared when it ends. `session` exists once the room is joined.
  const liveKitCall = useRef<LiveKitCallAttempt | null>(null);
  const isMutedRef = useRef(false);
  const onHoldRef = useRef(false);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  // Update duration while call is connected
  useEffect(() => {
    if (callState?.status === 'connected' && callState.connectedAt) {
      durationInterval.current = setInterval(() => {
        setCallState(prev => {
          if (!prev?.connectedAt) return prev;
          const now = new Date();
          const duration = Math.floor((now.getTime() - prev.connectedAt!.getTime()) / 1000);
          return { ...prev, duration };
        });
      }, 1000);
    }

    return () => {
      if (durationInterval.current) {
        clearInterval(durationInterval.current);
        durationInterval.current = null;
      }
    };
  }, [callState?.status, callState?.connectedAt]);

  // Create persistent audio element for remote audio playback
  useEffect(() => {
    const audio = document.createElement('audio');
    audio.id = 'call-remote-audio';
    audio.autoplay = true;
    document.body.appendChild(audio);
    remoteAudioRef.current = audio;

    return () => {
      audio.remove();
      remoteAudioRef.current = null;
    };
  }, []);

  // Hang up on unmount
  useEffect(() => {
    return () => {
      const attempt = liveKitCall.current;
      if (attempt) {
        liveKitCall.current = null;
        attempt.cancelled = true;
        void hangUpLiveKitCall(attempt);
      }
    };
  }, []);

  /** The LiveKit call is over (the phone party left, or the connection dropped): show it ended. */
  const finishLiveKitCall = useCallback((attempt: LiveKitCallAttempt) => {
    if (liveKitCall.current !== attempt) return;
    liveKitCall.current = null;
    if (durationInterval.current) {
      clearInterval(durationInterval.current);
      durationInterval.current = null;
    }
    setCallState(prev => prev ? { ...prev, status: 'ended' } : null);
    setCallStreams(NO_STREAMS);
    setTimeout(() => {
      setCallState(null);
      setIsMinimized(false);
    }, 2000);
  }, []);

  /**
   * An outbound call on LiveKit: join the call's room with the microphone,
   * then ask the server to dial the number into it. The server measures the
   * call itself; nothing about its status or duration is sent back.
   */
  const startCall = useCallback(async (params: {
    toNumber: string;
    fromNumber: string;
    isRecording?: boolean;
    contactName?: string;
    customerName?: string;
    callId: string;
    workspaceId?: string;
    media: LiveKitCallMedia;
  }): Promise<{ success: boolean; error?: string }> => {
    const { callId, media } = params;
    const attempt: LiveKitCallAttempt = { callId, cancelled: false, session: null };

    // Check microphone access first; a call row whose call never starts is released.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop());
    } catch (e) {
      const error = e as Error;
      console.error('[LiveKit] Microphone access failed:', error.name, error.message);
      void hangUpLiveKitCall(attempt);
      return { success: false, error: getMicrophoneErrorMessage(error) };
    }

    liveKitCall.current = attempt;
    isMutedRef.current = false;
    onHoldRef.current = false;
    setCallStreams(NO_STREAMS);
    setCallState({
      id: callId,
      status: 'connecting',
      direction: 'outbound',
      toNumber: params.toNumber,
      fromNumber: params.fromNumber,
      startedAt: new Date(),
      duration: 0,
      isRecording: params.isRecording ?? true,
      isMuted: false,
      isOnHold: false,
      contactName: params.contactName,
      customerName: params.customerName,
      providerCallId: callId,
      workspaceId: params.workspaceId,
    });
    setIsMinimized(true);

    const fail = async (error: unknown) => {
      console.error('[LiveKit] Failed to start call:', error);
      if (liveKitCall.current === attempt) liveKitCall.current = null;
      await hangUpLiveKitCall(attempt);
      setCallState(prev => prev ? { ...prev, status: 'failed' } : null);
      setCallStreams(NO_STREAMS);
      setTimeout(() => {
        setCallState(null);
        setIsMinimized(false);
      }, 5000);
      return { success: false };
    };

    try {
      attempt.session = await joinLiveKitCall(media, remoteAudioRef.current, {
        onStatus: (status) => {
          if (liveKitCall.current !== attempt) return;
          setCallState(prev => {
            if (!prev) return null;
            if (status === 'connected') {
              return { ...prev, status: 'connected', connectedAt: prev.connectedAt ?? new Date() };
            }
            return prev.status === 'connected' ? prev : { ...prev, status: 'ringing' };
          });
        },
        onStreams: (streams) => {
          if (liveKitCall.current !== attempt) return;
          setCallStreams(prev => prev.local === streams.local && prev.remote === streams.remote ? prev : streams);
        },
        onEnded: () => finishLiveKitCall(attempt),
      });
    } catch (error) {
      if (attempt.cancelled) return { success: true };
      return fail(error);
    }
    // The person ended the call while the room was being joined.
    if (attempt.cancelled) {
      await attempt.session.disconnect();
      return { success: true };
    }

    // The microphone is published: now the server may dial the number into the room.
    setCallState(prev => prev?.status === 'connecting' ? { ...prev, status: 'dialing' } : prev);
    try {
      await appApi.post(`/calls/${encodeURIComponent(callId)}/dial`);
    } catch (error) {
      // 409: the number was already dialed (a repeated request); the call goes on.
      if ((error as { status?: number } | null)?.status !== 409) {
        return attempt.cancelled ? { success: true } : fail(error);
      }
    }
    return { success: true };
  }, [finishLiveKitCall]);

  /** Resolves once the server has hung up a LiveKit call and this browser has left its room. */
  const endCall = useCallback((): Promise<void> => {
    if (durationInterval.current) {
      clearInterval(durationInterval.current);
      durationInterval.current = null;
    }

    // A LiveKit call: the server ends the phone leg, then this browser leaves the room.
    const attempt = liveKitCall.current;
    let hungUp = Promise.resolve();
    if (attempt) {
      liveKitCall.current = null;
      attempt.cancelled = true;
      hungUp = hangUpLiveKitCall(attempt);
    }

    setCallStreams(NO_STREAMS);
    setCallState(prev => prev ? { ...prev, status: 'ended' } : null);
    setTimeout(() => {
      setCallState(null);
      setIsMinimized(false);
    }, 2000);
    return hungUp;
  }, []);

  // Signing out, here or in another tab, hangs up the phone call first: the
  // phone leg must not stay connected to a page that is leaving for sign-in.
  useBeforeSignOut(async () => {
    if (liveKitCall.current) await endCall();
  });

  const dismissCall = useCallback(() => {
    setCallStreams(NO_STREAMS);
    setCallState(null);
    setIsMinimized(false);
  }, []);

  const toggleMute = useCallback(() => {
    const session = liveKitCall.current?.session;
    if (!session) return;
    isMutedRef.current = !isMutedRef.current;
    const muted = isMutedRef.current;
    void session.setMicrophoneEnabled(!muted && !onHoldRef.current).catch((error: unknown) => {
      console.error('[LiveKit] Could not change the microphone:', error);
    });
    setCallState(prev => prev ? { ...prev, isMuted: muted } : null);
  }, []);

  const toggleHold = useCallback(() => {
    const session = liveKitCall.current?.session;
    if (!session) return;
    const newHoldState = !(callState?.isOnHold ?? false);
    // LiveKit has no hold: the phone party hears silence (microphone off) and
    // this device plays none of their audio, until the call is resumed.
    onHoldRef.current = newHoldState;
    session.setSpeakerMuted(newHoldState);
    void session.setMicrophoneEnabled(!newHoldState && !isMutedRef.current).catch((error: unknown) => {
      console.error('[LiveKit] Could not change the microphone:', error);
    });
    setCallState(prev => prev ? { ...prev, isOnHold: newHoldState } : null);
  }, [callState?.isOnHold]);

  const sendDigits = useCallback((digits: string) => {
    const session = liveKitCall.current?.session;
    if (!session) return;
    // One digit at a time, in order: each waits for the one before it.
    void [...digits].reduce<Promise<void>>(
      (previous, digit) =>
        previous.then(() =>
          session.sendDigit(digit).catch((error: unknown) => {
            console.error('[LiveKit] Could not send a digit:', error);
          }),
        ),
      Promise.resolve(),
    );
  }, []);

  const declineIncomingCall = useCallback((callId: string) => {
    void declineDeskPhoneCall(callId).catch((error: unknown) => {
      // The ring is dropped here either way; the server stops it at its deadline.
      console.error('[LiveKit] Could not decline the call:', error);
    });
  }, []);

  const acceptIncomingCall = useCallback(async (
    incoming: IncomingCall,
  ): Promise<{ success: boolean; error?: AcceptIncomingError }> => {
    // Answering needs the microphone: check before the call is claimed.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop());
    } catch (e) {
      const error = e as Error;
      console.error('[LiveKit] Microphone access failed:', error.name, error.message);
      return { success: false, error: isMicrophoneDenied(error) ? 'microphone_denied' : 'microphone_unavailable' };
    }

    let media: LiveKitCallMedia;
    try {
      media = (await answerDeskPhoneCall(incoming.callId)).media;
    } catch (error) {
      return { success: false, error: deskPhoneAnswerFailure(error) };
    }

    const attempt: LiveKitCallAttempt = { callId: incoming.callId, cancelled: false, session: null };
    liveKitCall.current = attempt;
    isMutedRef.current = false;
    onHoldRef.current = false;
    setCallStreams(NO_STREAMS);
    setCallState({
      id: incoming.callId,
      status: 'connecting',
      direction: 'inbound',
      inbound: incoming,
      toNumber: incoming.fromNumber,
      fromNumber: '',
      startedAt: new Date(),
      duration: 0,
      isRecording: false,
      isMuted: false,
      isOnHold: false,
      contactName: incoming.callerName ?? incoming.customerName ?? undefined,
      customerName: incoming.customerName ?? undefined,
      providerCallId: incoming.callId,
    });
    setIsMinimized(false);

    try {
      attempt.session = await joinLiveKitCall(media, remoteAudioRef.current, {
        // The caller is already in the room: nothing to wait for but the join.
        onStatus: () => undefined,
        onStreams: (streams) => {
          if (liveKitCall.current !== attempt) return;
          setCallStreams(prev => prev.local === streams.local && prev.remote === streams.remote ? prev : streams);
        },
        onEnded: () => finishLiveKitCall(attempt),
      });
    } catch (error) {
      if (attempt.cancelled) return { success: true };
      console.error('[LiveKit] Failed to join the answered call:', error);
      // No hangup request: the caller stays on the line and the server puts the call back in the queue.
      if (liveKitCall.current === attempt) liveKitCall.current = null;
      setCallState(prev => prev ? { ...prev, status: 'failed' } : null);
      setCallStreams(NO_STREAMS);
      setTimeout(() => {
        setCallState(null);
        setIsMinimized(false);
      }, 5000);
      return { success: false, error: 'answer_failed' };
    }
    if (attempt.cancelled) {
      await attempt.session.disconnect();
      return { success: true };
    }
    if (liveKitCall.current === attempt) {
      setCallState(prev => prev?.status === 'connecting' ? { ...prev, status: 'connected', connectedAt: new Date() } : prev);
    }
    return { success: true };
  }, [finishLiveKitCall]);

  const value = useMemo(
    () => ({
      isDialerOpen,
      setIsDialerOpen,
      callState,
      callStreams,
      startCall,
      endCall,
      dismissCall,
      toggleMute,
      toggleHold,
      sendDigits,
      isMinimized,
      setIsMinimized,
      phoneNumbers: callableNumbers,
      setPhoneNumbers,
      voipConfigured,
      setVoipConfigured,
      acceptIncomingCall,
      declineIncomingCall,
      initialDialerNumber,
      setInitialDialerNumber,
    }),
    [
      isDialerOpen, setIsDialerOpen, callState, callStreams, startCall, endCall, dismissCall, toggleMute,
      toggleHold, sendDigits, isMinimized, setIsMinimized, callableNumbers, setPhoneNumbers,
      voipConfigured, setVoipConfigured, acceptIncomingCall, declineIncomingCall,
      initialDialerNumber, setInitialDialerNumber,
    ]
  );

  return (
    <CallContext.Provider
      value={value}
    >
      {children}
    </CallContext.Provider>
  );
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) {
    throw new Error('useCall must be used within a CallProvider');
  }
  return context;
}

export function useCallSafe() {
  return useContext(CallContext);
}

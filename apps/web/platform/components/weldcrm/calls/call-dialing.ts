// i18n-ignore-file: matches an API error message, not shown
import { useState, useEffect, useRef, useCallback } from 'react';
import { useOrganization } from '@/lib/auth';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCall, type VoipConnectionState, type VoipCredential } from '@/contexts/call-context';
import { useFetchVoiceToken } from '@/hooks/queries';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import type { callCreatedSchema } from '@weldsuite/app-api-client/schemas/call-responses';
import type { z } from 'zod';

// Dialing logic shared by the floating call panel and the WeldCall page dialer.

export type CallContextValue = ReturnType<typeof useCall>;
export type CallStateValue = NonNullable<CallContextValue['callState']>;
export type PhoneNumberOption = CallContextValue['phoneNumbers'][number];
export type TranslateFn = ReturnType<typeof useTranslations>;
type GetClientFn = ReturnType<typeof useAppApiClient>['getClient'];

/** What `POST /api/calls` answers: the new call's id, and `media` when the call runs on LiveKit. */
type CallCreated = z.infer<typeof callCreatedSchema>;

/**
 * Whether a phone number's carrier is DIDWW: its calls run on LiveKit, with no
 * Telnyx softphone involved. The server decides per call (the create response
 * carries `media`); this only spares the Telnyx sign-in for such numbers.
 */
export function isLiveKitNumber(provider: string | undefined): boolean {
  return provider === 'didww';
}

/**
 * Whether a call from this number can be recorded: a Telnyx number always
 * could; one on LiveKit when it has "Record calls" on and the server records
 * calls (`call-recording`). The server decides in the end (`isRecorded` in
 * its answer).
 */
export function canRecordFrom(number: Pick<PhoneNumberOption, 'provider' | 'enableRecording'> | undefined): boolean {
  if (!isLiveKitNumber(number?.provider)) return true;
  return number?.enableRecording === true && isFeatureAvailable('call-recording');
}

export const DIAL_PAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export const MAX_PHONE_DIGITS = 15;

/** The WeldCall landing page shows a live call itself, so the floating panel stays out of the way there. */
export function isWeldCallDialerPath(pathname: string): boolean {
  return /^\/weldcall(\/new)?\/?$/.test(pathname);
}

export function formatPhoneDisplay(number: string): string {
  if (!number) return '';

  // If contains * or #, show as-is (DTMF characters)
  if (number.includes('*') || number.includes('#')) return number;

  // If starts with +, format internationally
  if (number.startsWith('+')) {
    const digits = number.slice(1).replaceAll(/\D/g, '');
    if (digits.length <= 2) return `+${digits}`;
    if (digits.length <= 5) return `+${digits.slice(0, 2)} ${digits.slice(2)}`;
    if (digits.length <= 8) return `+${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
    if (digits.length <= 11) return `+${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
    // Up to 15 digits (E.164): the last group takes all that is left, never cut off.
    return `+${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  }

  // Local format - group digits for readability
  const cleaned = number.replaceAll(/\D/g, '');
  if (cleaned.length <= 3) return cleaned;
  if (cleaned.length <= 6) return `${cleaned.slice(0, 3)} ${cleaned.slice(3)}`;
  if (cleaned.length <= 9) return `${cleaned.slice(0, 3)} ${cleaned.slice(3, 6)} ${cleaned.slice(6)}`;
  return `${cleaned.slice(0, 3)} ${cleaned.slice(3, 6)} ${cleaned.slice(6, 9)} ${cleaned.slice(9)}`;
}

// Detect country code from a phone number
function getCountryPrefix(number: string): string {
  if (number.startsWith('+1')) return '+1';
  if (number.startsWith('+44')) return '+44';
  if (number.startsWith('+31')) return '+31';
  if (number.startsWith('+49')) return '+49';
  if (number.startsWith('+33')) return '+33';
  if (number.startsWith('+32')) return '+32';
  if (number.startsWith('+')) return number.slice(0, 3);
  return '+31'; // Default to Netherlands
}

export function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function getStatusText(status: CallStateValue['status'] | undefined, duration: number, t: TranslateFn): string {
  switch (status) {
    case 'dialing':
      return t('sweep.weldcrm.globalCallPanel.statusDialing');
    case 'ringing':
      return t('sweep.weldcrm.globalCallPanel.statusRinging');
    case 'connecting':
      return t('sweep.weldcrm.globalCallPanel.connecting');
    case 'connected':
      return formatDuration(duration);
    case 'ended':
      return t('sweep.weldcrm.globalCallPanel.statusEnded');
    case 'failed':
      return t('sweep.weldcrm.globalCallPanel.statusFailed');
    default:
      return '';
  }
}

export function pickDefaultNumber(phoneNumbers: PhoneNumberOption[]): string | undefined {
  return phoneNumbers.find((p) => p.isDefault)?.phoneNumber || phoneNumbers[0]?.phoneNumber;
}

// Format the destination number - use country code from fromNumber if not specified
function formatDestinationNumber(toNumber: string, fromNumber: string): string {
  const digits = toNumber.replaceAll(/\D/g, '');
  return toNumber.startsWith('+') ? `+${digits}` : `${getCountryPrefix(fromNumber)}${digits}`;
}

// Preserve + at the start, allow digits, * and #. Returns null when the value has too many digits.
export function sanitizePhoneInput(val: string): string | null {
  const cleaned = val.startsWith('+')
    ? '+' + val.slice(1).replaceAll(/[^\d*#]/g, '')
    : val.replaceAll(/[^\d*#]/g, '');
  return cleaned.replaceAll(/\D/g, '').length > MAX_PHONE_DIGITS ? null : cleaned;
}

function callRecordErrorMessage(err: unknown, t: TranslateFn): string {
  const message = err instanceof Error ? err.message : '';
  if (message.toLowerCase().includes('insufficient credits')) {
    return t('sweep.weldcrm.globalCallPanel.notEnoughCredits');
  }
  if ((err as { code?: string } | null)?.code === 'PHONE_NUMBER_PAUSED') {
    return t('sweep.weldcrm.globalCallPanel.numberPaused');
  }
  switch ((err as { status?: number } | null)?.status) {
    case 422:
      return t('sweep.weldcrm.globalCallPanel.destinationNotAllowed');
    case 503:
      return t('sweep.weldcrm.globalCallPanel.telephonyNotConfigured');
    default:
      return t('sweep.weldcrm.globalCallPanel.failedToCreateCallRecord');
  }
}

interface PlaceCallParams {
  toNumber: string;
  fromNumber: string;
  enableRecording: boolean;
  /** Logs the call on this WeldDesk conversation's timeline. */
  deskConversationId?: string;
  workspaceId: string | undefined;
  getClient: GetClientFn;
  startCall: CallContextValue['startCall'];
  /**
   * Signs the Telnyx softphone in. Asked for only when the create response has
   * no `media` and nothing signed it in before (a number that was expected to
   * run on LiveKit, but the server put on Telnyx).
   */
  ensureTelnyxReady?: () => Promise<boolean>;
  t: TranslateFn;
}

async function placeCall({
  toNumber,
  fromNumber,
  enableRecording,
  deskConversationId,
  workspaceId,
  getClient,
  startCall,
  ensureTelnyxReady,
  t,
}: PlaceCallParams): Promise<boolean> {
  const formattedTo = formatDestinationNumber(toNumber, fromNumber);

  // First, create the call record in the database to get a callId. The
  // app-api pre-flights the prepaid credit balance here — an exhausted
  // wallet returns 402 INSUFFICIENT_CREDITS before any telephony spend.
  const client = await getClient();
  // The server picks the carrier from the caller id; a call on LiveKit answers with `media`.
  const initResult = await client.post<{ data?: CallCreated }>('/calls', {
    direction: 'outbound',
    fromNumber,
    toNumber: formattedTo,
    isRecorded: enableRecording,
    ...(deskConversationId ? { deskConversationId } : {}),
  }).then(r => ({
    success: !!r.data?.id,
    callId: r.data?.id,
    media: r.data?.media,
    isRecorded: r.data?.isRecorded,
    error: undefined as string | undefined,
  }))
    .catch((err) => ({
      success: false,
      callId: undefined,
      media: undefined,
      isRecorded: undefined,
      error: callRecordErrorMessage(err, t),
    }));

  if (!initResult.success || !initResult.callId) {
    toast.error(initResult.error || t('sweep.weldcrm.globalCallPanel.failedToCreateCallRecord'));
    return false;
  }

  // A call on Telnyx needs the softphone, signed in before it starts.
  if (!initResult.media && ensureTelnyxReady && !(await ensureTelnyxReady())) {
    toast.error(t('sweep.weldcrm.globalCallPanel.initializationFailed'));
    return false;
  }

  // Now start the actual call with the callId. A call on LiveKit is recorded
  // when the server says so: only numbers that record, on a server with a
  // recorder.
  const result = await startCall({
    toNumber: formattedTo,
    fromNumber,
    isRecording: initResult.media ? initResult.isRecorded === true : enableRecording,
    workspaceId,
    callId: initResult.callId,
    ...(initResult.media ? { media: initResult.media } : {}),
  });

  // On success keep the number for reference during the call
  if (!result.success) {
    toast.error(result.error || t('sweep.weldcrm.globalCallPanel.failedToStartCall'));
    console.error('[GlobalCallPanel] Call failed:', result.error);
  }
  return result.success;
}

/**
 * Makes sure the softphone client is signed in before a call: resolves true
 * when it is ready, waits for a login that is on its way, otherwise signs in
 * with the shared token and waits. False when it cannot get ready. Never
 * replaces a client that is live.
 */
export function useEnsureVoipReady(): () => Promise<boolean> {
  const { isVoipReady, voipConnection, initializeVoip, waitForVoipReady } = useCall();
  const { mutateAsync: fetchVoiceToken } = useFetchVoiceToken();
  return useCallback(async () => {
    if (isVoipReady) return true;
    if (voipConnection === 'connecting') return waitForVoipReady();
    try {
      const result = await fetchVoiceToken();
      const token = result?.token || result?.data?.token;
      if (!token) return false;
      await initializeVoip(token);
      return await waitForVoipReady();
    } catch {
      return false;
    }
  }, [isVoipReady, voipConnection, fetchVoiceToken, initializeVoip, waitForVoipReady]);
}

/** Creates the call record and starts the call; `isDialing` covers both steps, and `dial` answers whether it was placed. */
export function usePlaceCall() {
  const t = useTranslations();
  const { startCall, voipConfigured, phoneNumbers } = useCall();
  const ensureReady = useEnsureVoipReady();
  const { getClient } = useAppApiClient();
  const { organization } = useOrganization();
  const [isDialing, setIsDialing] = useState(false);

  const dial = async (params: {
    toNumber: string;
    fromNumber: string;
    enableRecording: boolean;
    deskConversationId?: string;
    /** The caller id's carrier, when the caller knows it (the context's number list may not be loaded). */
    fromProvider?: string;
  }): Promise<boolean> => {
    if (!params.toNumber || !params.fromNumber) {
      toast.error(t('sweep.weldcrm.globalCallPanel.enterPhoneNumber'));
      return false;
    }

    setIsDialing(true);

    try {
      // Where telephony is configured a call is real or it is not made: sign in
      // first, before a call record (and its credit check) is created. A number
      // that runs on LiveKit has no softphone to sign in.
      const { fromProvider, ...callParams } = params;
      const onLiveKit = isLiveKitNumber(fromProvider ?? phoneNumbers.find((p) => p.phoneNumber === params.fromNumber)?.provider);
      if (voipConfigured && !onLiveKit && !(await ensureReady())) {
        toast.error(t('sweep.weldcrm.globalCallPanel.initializationFailed'));
        return false;
      }
      return await placeCall({
        ...callParams,
        workspaceId: organization?.id,
        getClient,
        startCall,
        ensureTelnyxReady: voipConfigured && onLiveKit ? ensureReady : undefined,
        t,
      });
    } catch (error) {
      console.error('[GlobalCallPanel] Call error:', error);
      const errorMessage = error instanceof Error ? error.message : t('sweep.weldcrm.globalCallPanel.failedToStartCall');
      toast.error(errorMessage);
      return false;
    } finally {
      setIsDialing(false);
    }
  };

  return { isDialing, dial };
}

interface VoipInitParams {
  enabled: boolean;
  voipConfigured: boolean;
  isVoipReady: boolean;
  /** The client's link and login: a client that was ready and is gone is signed in again. */
  connection: VoipConnectionState;
  credential: VoipCredential | null;
  initializeVoip: CallContextValue['initializeVoip'];
  fetchVoiceToken: ReturnType<typeof useFetchVoiceToken>['mutateAsync'];
  t: TranslateFn;
}

// Initialize the voice SDK while a dialer is shown
export function useVoipInitialization({
  enabled,
  voipConfigured,
  isVoipReady,
  connection,
  credential,
  initializeVoip,
  fetchVoiceToken,
  t,
}: VoipInitParams) {
  const [isInitializing, setIsInitializing] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  // Bumped by resetInitialization so a retry re-runs the effect even when nothing else changed
  const [attempt, setAttempt] = useState(0);
  const hasInitialized = useRef(false);
  const wasReady = useRef(false);
  // Read when the sign-in effect runs, not a reason for it to run again.
  const login = useRef({ connection, credential });
  login.current = { connection, credential };

  // A client that was ready and is gone (the member's own login was dropped, the
  // socket closed) needs a new sign-in: once per time it was ready, so a refused
  // login cannot loop. While the member's own login is in place the softphone
  // bridge keeps it alive, so this stays out of the way.
  useEffect(() => {
    if (isVoipReady) {
      wasReady.current = true;
      return;
    }
    if (wasReady.current && credential !== 'member' && (connection === 'idle' || connection === 'closed' || connection === 'error')) {
      wasReady.current = false;
      hasInitialized.current = false;
      setAttempt((n) => n + 1);
    }
  }, [isVoipReady, connection, credential]);

  useEffect(() => {
    if (!enabled || !voipConfigured || isVoipReady || hasInitialized.current) return;
    // The member's own login is the bridge's to keep alive, not this dialer's to replace.
    if (login.current.credential === 'member' && login.current.connection !== 'idle') return;

    const initTwilio = async () => {
      hasInitialized.current = true;
      setIsInitializing(true);
      setInitError(null);
      try {
        const result = await fetchVoiceToken();
        const token = result?.token || result?.data?.token;
        if (token) {
          await initializeVoip(token);
        } else {
          console.warn('[Telnyx] Failed to get voice token:', result);
          setInitError(t('sweep.weldcrm.globalCallPanel.failedToGetVoiceToken'));
          hasInitialized.current = false;
        }
      } catch (error) {
        console.error('[Twilio] Initialization error:', error);
        setInitError(error instanceof Error ? error.message : t('sweep.weldcrm.globalCallPanel.initializationFailed'));
        hasInitialized.current = false; // Allow retry
      } finally {
        setIsInitializing(false);
      }
    };
    void initTwilio();
  }, [enabled, voipConfigured, isVoipReady, initializeVoip, fetchVoiceToken, t, attempt]);

  // Clears the error and lets the effect above initialize again
  const resetInitialization = () => {
    setInitError(null);
    hasInitialized.current = false;
    setAttempt((n) => n + 1);
  };

  return { isInitializing, initError, resetInitialization };
}

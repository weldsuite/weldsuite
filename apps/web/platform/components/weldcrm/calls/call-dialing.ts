// i18n-ignore-file: matches an API error message, not shown
import { callingCodeLength } from '@/lib/phone-format';
import { useState } from 'react';
import { useOrganization } from '@/lib/auth';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCall } from '@/contexts/call-context';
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

/** What `POST /api/calls` answers: the new call's id, and `media`, the room it runs in. */
type CallCreated = z.infer<typeof callCreatedSchema>;

/**
 * Whether a call from this number can be recorded: it has "Record calls" on
 * and the server records calls (`call-recording`). The server decides in the
 * end (`isRecorded` in its answer).
 */
export function canRecordFrom(number: Pick<PhoneNumberOption, 'enableRecording'> | undefined): boolean {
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
    const codeLength = callingCodeLength(digits);
    const national = digits.slice(codeLength);
    // Up to 15 digits (E.164): the last group takes all that is left, never cut off.
    const groups = [national.slice(0, 3), national.slice(3, 6), national.slice(6)].filter(Boolean);
    return [`+${digits.slice(0, codeLength)}`, ...groups].join(' ');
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
  t,
}: PlaceCallParams): Promise<boolean> {
  const formattedTo = formatDestinationNumber(toNumber, fromNumber);

  // First, create the call record in the database to get a callId. The
  // app-api pre-flights the prepaid credit balance here — an exhausted
  // wallet returns 402 INSUFFICIENT_CREDITS before any telephony spend.
  const client = await getClient();
  const initResult = await client.post<{ data?: CallCreated }>('/calls', {
    direction: 'outbound',
    fromNumber,
    toNumber: formattedTo,
    isRecorded: enableRecording,
    ...(deskConversationId ? { deskConversationId } : {}),
  }).then(r => ({
    success: !!r.data?.id && !!r.data.media,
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

  if (!initResult.success || !initResult.callId || !initResult.media) {
    toast.error(initResult.error || t('sweep.weldcrm.globalCallPanel.failedToCreateCallRecord'));
    return false;
  }

  // Now start the actual call with the callId. It is recorded when the
  // server says so: only numbers that record, on a server with a recorder.
  const result = await startCall({
    toNumber: formattedTo,
    fromNumber,
    isRecording: initResult.isRecorded === true,
    workspaceId,
    callId: initResult.callId,
    media: initResult.media,
  });

  // On success keep the number for reference during the call
  if (!result.success) {
    toast.error(result.error || t('sweep.weldcrm.globalCallPanel.failedToStartCall'));
    console.error('[GlobalCallPanel] Call failed:', result.error);
  }
  return result.success;
}

/** Creates the call record and starts the call; `isDialing` covers both steps, and `dial` answers whether it was placed. */
export function usePlaceCall() {
  const t = useTranslations();
  const { startCall } = useCall();
  const { getClient } = useAppApiClient();
  const { organization } = useOrganization();
  const [isDialing, setIsDialing] = useState(false);

  const dial = async (params: {
    toNumber: string;
    fromNumber: string;
    enableRecording: boolean;
    deskConversationId?: string;
  }): Promise<boolean> => {
    if (!params.toNumber || !params.fromNumber) {
      toast.error(t('sweep.weldcrm.globalCallPanel.enterPhoneNumber'));
      return false;
    }

    setIsDialing(true);

    try {
      return await placeCall({
        ...params,
        workspaceId: organization?.id,
        getClient,
        startCall,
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

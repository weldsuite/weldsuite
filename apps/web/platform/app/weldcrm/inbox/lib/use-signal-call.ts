import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import { useCanAll } from '@weldsuite/permissions/react';
import { usePlaceCall } from '@/components/weldcrm/calls/call-dialing';
import { dialableNumber, pickOutboundNumber } from '@/components/welddesk/phone/desk-call-number';
import { useCall } from '@/contexts/call-context';
import { useVoipPhoneNumbers } from '@/hooks/queries/use-voip-calls-queries';
import { signalContact } from './signal-text';

/** The number to call for a signal; null without one, or when they asked not to be called. */
export function signalPhone(signal: CrmSignal): string | null {
  if (signal.person?.doNotCall || signal.company?.doNotCall) return null;
  return dialableNumber(signalContact(signal, 'phone'));
}

/**
 * Calls whoever a signal is about: from the workspace's number through the
 * softphone, or, where the workspace or the member can't call out, with the
 * device's own phone app. Answers whether a call was placed here.
 */
export function useSignalCall() {
  const mayCall = useCanAll(['activities:create']);
  const { callState } = useCall();
  const { data: numbers } = useVoipPhoneNumbers();
  const { isDialing, dial } = usePlaceCall();

  const call = async (phone: string): Promise<boolean> => {
    const fromNumber = mayCall ? pickOutboundNumber(numbers?.data) : null;
    if (!fromNumber) {
      window.location.href = `tel:${phone}`;
      return false;
    }
    const from = numbers?.data?.find((n) => n.phoneNumber === fromNumber);
    return dial({
      toNumber: phone,
      fromNumber,
      fromProvider: from?.provider,
      // Only when the number records its calls, never by default.
      enableRecording: from?.enableRecording === true,
    });
  };

  return { call, busy: isDialing || Boolean(callState) };
}

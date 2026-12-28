import { useEffect } from 'react';
import { useVoipPhoneNumbers, useVoipConfigured } from '@/hooks/queries/use-voip-calls-queries';
import { useCall } from '@/contexts/call-context';

/**
 * Loads the workspace's phone numbers and VoIP config into the call context,
 * for the dialer.
 *
 * `isPending` ends with the first answer, a failure included: a page that
 * waited for a success would hide what does load, and hiding the page restarts
 * the failed request each time it shows again.
 */
export function useCallNumbers() {
  const numbers = useVoipPhoneNumbers();
  const config = useVoipConfigured();
  const { setPhoneNumbers, setVoipConfigured } = useCall();

  useEffect(() => {
    if (numbers.data?.data) setPhoneNumbers(numbers.data.data);
  }, [numbers.data, setPhoneNumbers]);

  useEffect(() => {
    if (config.data) setVoipConfigured(config.data.configured);
  }, [config.data, setVoipConfigured]);

  return {
    isPending: !numbers.isFetched || !config.isFetched,
    /** Whether the workspace has a number to call with; undefined while (or when) that isn't known. */
    configured: config.data?.configured,
  };
}

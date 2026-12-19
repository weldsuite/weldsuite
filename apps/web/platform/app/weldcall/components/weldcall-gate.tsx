import { ReactNode, useEffect } from 'react';
import {
  useVoipPhoneNumbers,
  useVoipConfigured,
} from '@/hooks/queries/use-voip-calls-queries';
import { useCall } from '@/contexts/call-context';

interface WeldCallGateProps {
  children: ReactNode;
  /** The screen's skeleton, shown until the numbers and config are loaded. */
  fallback: ReactNode;
}

// WeldCall is available on every plan: this only holds the page until the
// workspace's phone numbers and VoIP config are loaded into the call context.
export function WeldCallGate({ children, fallback }: Readonly<WeldCallGateProps>) {
  const { data: phoneNumbersData, isLoading: phoneLoading } = useVoipPhoneNumbers();
  const { data: voipConfiguredData, isLoading: configLoading } = useVoipConfigured();
  const { setPhoneNumbers, setVoipConfigured } = useCall();

  const isLoading = phoneLoading || configLoading;

  useEffect(() => {
    if (phoneNumbersData?.data) {
      setPhoneNumbers(phoneNumbersData.data);
    }
  }, [phoneNumbersData, setPhoneNumbers]);

  useEffect(() => {
    if (voipConfiguredData) {
      setVoipConfigured(voipConfiguredData.configured || false);
    }
  }, [voipConfiguredData, setVoipConfigured]);

  if (isLoading) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}

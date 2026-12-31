import { useEffect } from 'react';
import { useSetAtom } from 'jotai';
import { useCan } from '@weldsuite/permissions/react';
import { useRealtimeConnection } from '@weldsuite/realtime/react';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { useDeskSoftphone } from '@/hooks/queries/use-desk-phone-queries';
import { deskSoftphoneStatusAtom, type DeskSoftphoneStatus } from './desk-phone-state';
import { useDeskPhoneRealtime } from './use-desk-phone-realtime';
import { useMicrophonePermission } from './use-microphone-permission';

/**
 * Makes this member's browser reachable for WeldDesk phone calls: a ring
 * arrives as a realtime event, so while "take calls" is on the phone counts as
 * connected once the realtime connection is up. Headless.
 */
export function DeskSoftphoneBridge() {
  const canRead = useCan('welddesk:conversations:read');
  const installed = useIsAppInstalled('welddesk');
  if (!canRead || !installed) return null;
  return <ActiveBridge />;
}

/** What the take-calls switch shows, from where the phone stands. */
function softphoneStatus(s: {
  loaded: boolean;
  configured: boolean;
  available: boolean;
  realtimeConnected: boolean;
  micBlocked: boolean;
}): DeskSoftphoneStatus {
  if (!s.loaded || (s.configured && !s.available)) return 'off';
  if (!s.configured) return 'not_configured';
  if (!s.realtimeConnected) return 'connecting';
  return s.micBlocked ? 'mic_blocked' : 'connected';
}

function ActiveBridge() {
  useDeskPhoneRealtime();
  const { data: softphone } = useDeskSoftphone(true);
  const { permission } = useMicrophonePermission();
  const { isConnected: realtimeConnected } = useRealtimeConnection();
  const setStatus = useSetAtom(deskSoftphoneStatusAtom);

  const status = softphoneStatus({
    loaded: Boolean(softphone),
    configured: softphone?.configured ?? false,
    available: softphone?.available ?? false,
    realtimeConnected,
    micBlocked: permission === 'denied',
  });

  useEffect(() => {
    setStatus(status);
  }, [status, setStatus]);

  return null;
}

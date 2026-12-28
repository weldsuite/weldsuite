import type { VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';
import { formatDistanceToNowLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

/** "Last seen 3 hours ago"; empty for a device that is online or was never seen. */
export function useLastSeen() {
  const { t } = useI18n();
  return (device: Pick<VpnDevice, 'online' | 'lastSeenAt'>): string => {
    const seen = new Date(device.lastSeenAt);
    // Never seen comes as the year 1.
    if (device.online || Number.isNaN(seen.getTime()) || seen.getFullYear() < 2000) return '';
    return t.weldvpn.lastSeen.replace('{when}', formatDistanceToNowLocalized(seen, { addSuffix: true }));
  };
}

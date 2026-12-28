import type { ReactNode } from 'react';
import { Monitor } from 'lucide-react';
import type { VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';
import { OnlineBadge } from './online-badge';
import { useLastSeen } from './use-last-seen';

/** A computer in a list: its name, its system and whether it is online. */
export function DeviceRow({ device, action }: Readonly<{ device: VpnDevice; action?: ReactNode }>) {
  const lastSeen = useLastSeen();
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Monitor className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{device.name}</p>
        <p className="truncate text-xs text-muted-foreground">{[device.system, lastSeen(device)].filter(Boolean).join(' · ')}</p>
      </div>
      <OnlineBadge online={device.online} />
      {action}
    </li>
  );
}

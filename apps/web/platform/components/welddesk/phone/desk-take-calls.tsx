import { useAtomValue } from 'jotai';
import { toast } from 'sonner';
import { Phone } from 'lucide-react';
import { DropdownMenuCheckboxItem } from '@weldsuite/ui/components/dropdown-menu';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useCan } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { useDeskSoftphone, useSetDeskSoftphoneAvailable } from '@/hooks/queries/use-desk-phone-queries';
import { deskSoftphoneStatusAtom, type DeskSoftphoneStatus } from './desk-phone-state';
import { useMicrophonePermission } from './use-microphone-permission';

/**
 * "Take calls": whether this member's browser rings for WeldDesk phone calls,
 * and where the softphone stands. `configured` is false when telephony is not
 * set up for the deployment. The app-wide `DeskSoftphoneBridge` keeps the
 * status; this only flips the setting and reads it.
 */
export function useDeskTakeCalls() {
  const t = getTranslations('helpdesk').phone.takeCalls;
  const canUpdate = useCan('conversations:update');
  const { data: softphone } = useDeskSoftphone(true);
  const setAvailable = useSetDeskSoftphoneAvailable();
  const status = useAtomValue(deskSoftphoneStatusAtom);
  const { request: requestMicrophone } = useMicrophonePermission();

  const change = async (next: boolean) => {
    // Ask for the microphone now, while nobody is waiting on this member.
    if (next && !(await requestMicrophone())) toast.warning(t.micBlockedToast);
    try {
      await setAvailable.mutateAsync(next);
    } catch {
      toast.error(t.updateError);
    }
  };

  return {
    configured: Boolean(softphone?.configured),
    on: Boolean(softphone?.available),
    status,
    disabled: !canUpdate || setAvailable.isPending,
    change,
  };
}

export type DeskTakeCalls = ReturnType<typeof useDeskTakeCalls>;

/** The phone icon's colour on the inbox status button, by where the softphone stands. */
export function takeCallsTone(status: DeskSoftphoneStatus): string {
  switch (status) {
    case 'connected':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'mic_blocked':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-muted-foreground';
  }
}

/**
 * "Take calls" in the inbox status menu: a switch (the menu stays open, so the
 * softphone's state shows next to it while it connects or when the microphone
 * is blocked). Connected shows only as the green phone on the status button.
 */
export function DeskTakeCallsMenuItems({ takeCalls }: Readonly<{ takeCalls: DeskTakeCalls }>) {
  const t = getTranslations('helpdesk').phone.takeCalls;
  if (!takeCalls.configured) return null;
  return (
    <DropdownMenuCheckboxItem
      indicator="switch"
      checked={takeCalls.on}
      disabled={takeCalls.disabled}
      onSelect={(event) => event.preventDefault()}
      onCheckedChange={(next) => void takeCalls.change(next)}
      title={t.hint}
      data-testid="desk-take-calls"
    >
      <Phone className="text-muted-foreground" />
      <span className="whitespace-nowrap">{t.label}</span>
      {takeCalls.on && <StatusLabel status={takeCalls.status} />}
    </DropdownMenuCheckboxItem>
  );
}

function StatusLabel({ status }: Readonly<{ status: DeskSoftphoneStatus }>) {
  const t = getTranslations('helpdesk').phone.takeCalls;
  switch (status) {
    case 'mic_blocked':
      return <SoftBadge tone="warning" data-testid="desk-take-calls-status">{t.statusMicBlocked}</SoftBadge>;
    case 'connecting':
      return <SoftBadge tone="neutral" data-testid="desk-take-calls-status">{t.statusConnecting}</SoftBadge>;
    default:
      return null;
  }
}

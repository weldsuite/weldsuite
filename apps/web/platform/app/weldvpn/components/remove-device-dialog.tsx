import { toast } from 'sonner';
import type { UseMutationResult } from '@tanstack/react-query';
import type { VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useI18n } from '@/lib/i18n/provider';

/** Asks before `remove` takes `device` off the network. */
export function RemoveDeviceDialog({ device, remove, onClose }: Readonly<{ device: VpnDevice | null; remove: UseMutationResult<void, Error, string>; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.devices;
  return (
    <ConfirmDialog
      open={!!device}
      onOpenChange={(open) => !open && onClose()}
      title={texts.removeTitle.replace('{name}', device?.name ?? '')}
      description={texts.removeText}
      confirmLabel={texts.remove}
      variant="destructive"
      loading={remove.isPending}
      onConfirm={() => {
        if (!device) return;
        remove.mutate(device.id, { onSuccess: onClose, onError: () => toast.error(t.weldvpn.errors.save) });
      }}
    />
  );
}

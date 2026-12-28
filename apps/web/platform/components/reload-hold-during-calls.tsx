import { useEffect } from 'react';
import { toast } from 'sonner';
import { useOtherActiveCall } from '@/contexts/active-call-context';
import { useCallSafe } from '@/contexts/call-context';
import { useHoldStaleChunkReload, useStaleChunkReloadState } from '@/hooks/use-hold-stale-chunk-reload';
import { reloadToUpdate } from '@/lib/chunk-reload';
import { useI18n } from '@/lib/i18n/provider';

const UPDATE_TOAST_ID = 'app-update-after-call';
const UPDATE_READY_TOAST_ID = 'app-update-ready';
const OFFLINE_TOAST_ID = 'app-offline';

/** Phone call states in which a reload would hang up on the other side. */
const LIVE_PHONE_STATUSES = new Set(['dialing', 'ringing', 'connected']);

/**
 * Keeps a new frontend version from reloading the page during a WeldChat
 * call, a WeldMeet meeting or a phone call: the reload waits until the call
 * ends (`lib/chunk-reload.ts`). Tells the user once when an update is waiting,
 * offers the reload when one is ready, and says so when the connection is gone.
 * Mounted inside <ActiveCallProvider> and <CallProvider>.
 */
export function ReloadHoldDuringCalls() {
  const { t } = useI18n();
  const liveCall = useOtherActiveCall();
  const phoneStatus = useCallSafe()?.callState?.status;
  useHoldStaleChunkReload(!!liveCall || (!!phoneStatus && LIVE_PHONE_STATUSES.has(phoneStatus)));

  const { held, pending, updateReady, offline } = useStaleChunkReloadState();
  const waiting = held && pending;
  useEffect(() => {
    if (!waiting) return;
    toast.info(t.common.appUpdate.title, {
      id: UPDATE_TOAST_ID,
      description: t.common.appUpdate.reloadAfterCall,
      duration: 10_000,
    });
  }, [waiting, t]);

  // Never by itself: a reload loses what is typed and not saved. During a call
  // the offer waits, since reloading would end it.
  const offerReload = updateReady && !held && !offline;
  useEffect(() => {
    if (!offerReload) return;
    toast.info(t.common.appUpdate.title, {
      id: UPDATE_READY_TOAST_ID,
      description: t.common.appUpdate.saveThenReload,
      duration: Infinity,
      closeButton: true,
      action: { label: t.common.appUpdate.reloadNow, onClick: () => void reloadToUpdate() },
    });
    return () => {
      toast.dismiss(UPDATE_READY_TOAST_ID);
    };
  }, [offerReload, t]);

  useEffect(() => {
    if (!offline) return;
    toast.warning(t.common.offline.title, {
      id: OFFLINE_TOAST_ID,
      description: t.common.offline.description,
      duration: Infinity,
    });
    return () => {
      toast.dismiss(OFFLINE_TOAST_ID);
    };
  }, [offline, t]);

  return null;
}

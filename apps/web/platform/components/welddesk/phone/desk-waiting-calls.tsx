import { useAtomValue } from 'jotai';
import { PhoneIncoming } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { useCan } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { ConversationDateHeader, ConversationListItem, type ConversationItem } from '@/components/shared/conversation-list';
import {
  deskPhonePickupFailure,
  useDeskPhoneQueue,
  usePickupDeskPhoneCall,
  type DeskPhoneQueueItem,
} from '@/hooks/queries/use-desk-phone-queries';
import { useDeskTeams } from '@/hooks/queries/use-desk-routing-queries';
import { useNow } from '@/app/welddesk/inbox/sla-badge';
import { deskPhoneConversationPath, formatWait, secondsSince } from './desk-phone-events';
import { deskSoftphoneStatusAtom } from './desk-phone-state';

/** The wait so far, ticking each second, where a chat row shows its time. Its own component, so only this text re-renders. */
function WaitingFor({ since, template }: Readonly<{ since: string; template: string }>) {
  const now = useNow(1000);
  return (
    <span className="text-[11.5px] font-medium tabular-nums text-emerald-600 dark:text-emerald-400" data-testid="desk-waiting-call-time">
      {template.replace('{time}', formatWait(secondsSince(since, now)))}
    </span>
  );
}

/** A caller's face in the row: the phone, pulsing while the call rings someone. */
function CallAvatar({ ringing }: Readonly<{ ringing: boolean }>) {
  return (
    <span
      className={cn(
        'mt-[3px] flex size-7 flex-shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white',
        ringing && 'motion-safe:animate-pulse',
      )}
      aria-hidden
    >
      <PhoneIncoming className="size-3.5" />
    </span>
  );
}

const RINGING_COLOR = '#16a34a';

/**
 * Callers waiting for an agent, as the first rows of the conversation list
 * (under its toolbar), drawn as its chat rows: the caller, the team and
 * number, the wait ticking where a row shows its time, and Pick up on the
 * right. Shown only while someone waits. A row opens the call's conversation;
 * Pick up rings this member's own browser for that call, and the
 * incoming-call card appears when it does.
 */
export function DeskWaitingCalls() {
  const t = getTranslations('helpdesk').phone.waiting;
  const router = useRouter();
  const canUpdate = useCan('conversations:update');
  const { data: queue } = useDeskPhoneQueue(true);
  const { data: teams } = useDeskTeams();
  const pickup = usePickupDeskPhoneCall();
  const softphone = useAtomValue(deskSoftphoneStatusAtom);

  if (!queue || queue.length === 0) return null;

  // Picking up rings this browser: it has to be signed in to receive that.
  const softphoneReady = softphone === 'connected' || softphone === 'mic_blocked';
  const canPickUp = canUpdate && softphoneReady;

  const teamName = (item: DeskPhoneQueueItem) =>
    item.departmentId ? teams?.find((team) => team.id === item.departmentId)?.name : undefined;

  const pickUp = async (item: DeskPhoneQueueItem) => {
    try {
      await pickup.mutateAsync(item.callId);
      toast.success(t.pickedUp);
    } catch (err) {
      toast.error(t.errors[deskPhonePickupFailure(err)]);
    }
  };

  const rowOf = (item: DeskPhoneQueueItem): ConversationItem => {
    const name = item.callerName || item.fromNumber || t.unknownCaller;
    const details = [teamName(item), item.callerName ? item.fromNumber : null].filter(Boolean);
    return {
      id: item.callId,
      name,
      subject: details.join(' · ') || t.title,
      preview: '',
      // No date: the wait ticks in its place.
      date: new Date(Number.NaN),
      isRead: false,
      isStarred: false,
      hasAttachments: false,
      messageCount: 1,
      unreadCount: 1,
      labels: item.ringing ? [t.ringing] : [],
      labelColors: { [t.ringing]: RINGING_COLOR },
      avatar: <CallAvatar ringing={item.ringing} />,
      indicators: <WaitingFor since={item.waitingSince} template={t.waitingFor} />,
    };
  };

  return (
    // A group, not a section: a named section is a landmark, and these rows are part of the list.
    <div role="group" aria-label={t.title} data-testid="desk-waiting-calls">
      <ConversationDateHeader label={t.title} count={queue.length} />
      <ul>
        {queue.map((item) => {
          const opens = item.conversationId;
          return (
            <li key={item.callId} data-testid="desk-waiting-call">
              <ConversationListItem
                item={rowOf(item)}
                onClick={opens ? () => router.push(deskPhoneConversationPath(opens)) : undefined}
                action={
                  <Button
                    size="sm"
                    className="h-7"
                    disabled={!canPickUp || pickup.isPending}
                    onClick={() => void pickUp(item)}
                    data-testid="desk-waiting-call-pickup"
                  >
                    {t.pickUp}
                  </Button>
                }
              />
            </li>
          );
        })}
      </ul>
      {canUpdate && !softphoneReady && (
        <p
          className="border-b border-gray-100 px-3 py-2 text-xs text-muted-foreground dark:border-border md:px-4"
          data-testid="desk-waiting-calls-hint"
        >
          {t.switchOnFirst}
        </p>
      )}
    </div>
  );
}

import { Bell, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { useCancelMailFollowUp, useThreadFollowUp } from '@/hooks/queries/use-mail-queries';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

/** Says when the open thread's reminder comes, with a button to drop it. */
export function FollowUpNotice({ accountId, threadId }: Readonly<{ accountId: string; threadId: string }>) {
  const { t } = useI18n();
  const strings = t.mail.followUp;
  const { data: followUp } = useThreadFollowUp(accountId, threadId);
  const cancel = useCancelMailFollowUp();
  if (!followUp) return null;

  return (
    <div
      className="mx-3 mt-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-sm text-muted-foreground md:mx-4"
      data-testid="follow-up-notice"
    >
      <Bell className="h-4 w-4 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        {strings.notice.replace('{date}', formatLocalized(new Date(followUp.remindAt), 'PPp'))}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 flex-shrink-0"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate(followUp.id, { onError: () => toast.error(strings.removeFailed) })}
        title={strings.remove}
        aria-label={strings.remove}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}

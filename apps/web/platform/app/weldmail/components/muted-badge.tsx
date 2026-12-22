import { BellOff, X } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';

/** Says that the open conversation is muted, with the way out. */
export function MutedBadge({ onUnmute }: Readonly<{ onUnmute: () => void }>) {
  const { t } = useI18n();
  return (
    <Badge variant="secondary" className="flex-shrink-0 gap-1">
      <BellOff className="h-3 w-3" />
      {t.mail.messageList.muted}
      <Button
        variant="ghost"
        size="icon"
        type="button"
        onClick={onUnmute}
        aria-label={t.mail.messageList.unmute}
        title={t.mail.messageList.unmute}
        className="size-4 p-0"
      >
        <X className="h-3 w-3" />
      </Button>
    </Badge>
  );
}

import { useId } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { CustomerMessage } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { plainTextToHtml } from '@/app/weldmail/lib/compose-body';
import { useComposeSafe } from '@/contexts/compose-context';
import { useI18n } from '@/lib/i18n/provider';

export function mailtoHref(message: CustomerMessage): string {
  const query = `subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
  return `mailto:${encodeURIComponent(message.to ?? '').replaceAll('%40', '@')}?${query}`;
}

/** A drafted message, to change and then send from the person's own mail. Nothing is sent from here. */
export function MessageDraft({ message, onChange }: Readonly<{ message: CustomerMessage; onChange: (message: CustomerMessage) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.question;
  const compose = useComposeSafe();
  const ids = { subject: useId(), body: useId() };
  const open = () => {
    if (compose) {
      compose.openCompose({ to: message.to ?? '', subject: message.subject, body: plainTextToHtml(message.body) });
      toast.success(copy.mailOpened);
    } else {
      window.location.href = mailtoHref(message);
    }
  };
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={ids.subject}>{copy.messageSubject}</Label>
        <Input id={ids.subject} value={message.subject} onChange={(event) => onChange({ ...message, subject: event.target.value })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={ids.body}>{copy.messageBody}</Label>
        <Textarea
          id={ids.body}
          value={message.body}
          onChange={(event) => onChange({ ...message, body: event.target.value })}
          className="field-sizing-content max-h-40 min-h-20 w-full"
        />
      </div>
      <Button type="button" onClick={open}>
        {copy.sendIt}
      </Button>
    </div>
  );
}

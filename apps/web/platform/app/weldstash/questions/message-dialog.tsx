/** A message the assistant wrote, to read and send from the person's own mail. The server sends nothing. */
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { MessageDraft } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useI18n } from '@/lib/i18n/provider';

export function MessageDialog({ draft, onClose }: Readonly<{ draft: MessageDraft; onClose: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.questions.message;
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const mail = `mailto:${draft.to ?? ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.hint}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{draft.to ? fill(copy.to, { address: draft.to }) : copy.noAddress}</p>
        <div className="space-y-1.5">
          <Label htmlFor="stash-message-subject">{copy.subject}</Label>
          <Input id="stash-message-subject" value={subject} onChange={(event) => setSubject(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="stash-message-body">{copy.body}</Label>
          <Textarea id="stash-message-body" rows={8} value={body} onChange={(event) => setBody(event.target.value)} />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() =>
              void navigator.clipboard.writeText(`${subject}\n\n${body}`).then(
                () => toast.success(copy.copied),
                () => toast.error(t.weldstashAssistant.common.failed),
              )
            }
          >
            {copy.copy}
          </Button>
          <Button asChild>
            <a href={mail}>{copy.open}</a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

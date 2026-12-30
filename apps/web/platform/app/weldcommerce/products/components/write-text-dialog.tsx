/** A product text in the shop's own tone, read and changed before it is saved. */
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { ShopItem } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useWriteProductText } from '@/hooks/queries/use-commerce-assistant-queries';
import { useUpdateWeldstashProduct } from '@/hooks/queries/use-weldstash-queries';
import { getLocale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { errorMessage, fill } from '../../lib/text';

export function WriteTextDialog({ item, onClose }: Readonly<{ item: ShopItem; onClose: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.products.write;
  const write = useWriteProductText();
  const update = useUpdateWeldstashProduct();
  const [text, setText] = useState('');
  const id = useId();
  const { mutate } = write;

  useEffect(() => {
    mutate({ productId: item.productId, locale: getLocale() }, { onSuccess: (written) => setText(written.description) });
  }, [item.productId, mutate]);

  const save = () =>
    update.mutate(
      { id: item.productId, data: { description: text.trim() } },
      {
        onSuccess: () => {
          toast.success(copy.saved);
          onClose();
        },
        onError: (error) => toast.error(errorMessage(error, copy.failed)),
      },
    );

  let body;
  if (write.isPending) {
    body = (
      <p role="status" className="animate-pulse text-sm text-muted-foreground">
        {copy.writing}
      </p>
    );
  } else if (write.isError) {
    body = (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(write.error, copy.failed)}
      </p>
    );
  } else {
    body = (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{copy.description}</Label>
        <Textarea id={id} value={text} onChange={(event) => setText(event.target.value)} className="field-sizing-content max-h-72 min-h-32 w-full" />
      </div>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{fill(copy.title, { name: item.name })}</DialogTitle>
          <DialogDescription>{copy.read}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.weldcommerceAssistant.common.cancel}
          </Button>
          <Button onClick={save} disabled={!text.trim() || write.isPending || update.isPending}>
            {update.isPending ? copy.saving : copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

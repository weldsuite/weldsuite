import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { useI18n } from '@/lib/i18n/provider';
import { insertImage } from './model/image-actions';
import type { DocController } from './model/doc-controller';
import { focusDialogItself } from './ui';
import { IMAGE_TYPES, useInsertImageFile } from './use-insert-image-file';

/**
 * Insert an image: upload one (to WeldDrive storage in a workspace; inside
 * the document in the signed-out preview) or point at a web address. A
 * document written for a PDF takes uploads only: another site's picture can
 * usually not be read into the file.
 */
export function ImageDialog({ controller, onClose }: { controller: DocController; onClose: () => void }) {
  const { t } = useI18n();
  const ti = t.welddocs.image;
  const insertFiles = useInsertImageFile(controller);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const urlId = useId();
  const [busy, setBusy] = useState(false);

  const insert = async (src: string) => {
    setBusy(true);
    const ok = await insertImage(controller, src);
    setBusy(false);
    if (!ok) {
      toast.error(ti.failed);
      return;
    }
    onClose();
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    const ok = await insertFiles([file]);
    setUploading(false);
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="outline-none sm:max-w-md" onOpenAutoFocus={focusDialogItself}>
        <DialogHeader>
          <DialogTitle>{ti.title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <Button variant="outline" disabled={busy || uploading} onClick={() => fileInput.current?.click()}>
            {uploading ? ti.uploading : ti.upload}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_TYPES.join(',')}
            className="hidden"
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {!controller.forPdf && (
            <form
              className="flex flex-col gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (/^https:\/\//i.test(url.trim())) void insert(url.trim());
                else toast.error(ti.invalidUrl);
              }}
            >
              <label htmlFor={urlId} className="text-xs font-medium text-muted-foreground">
                {ti.byUrl}
              </label>
              <div className="flex gap-2">
                <Input id={urlId} inputMode="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} className="h-8 min-w-0 flex-1" />
                <Button type="submit" size="sm" disabled={busy || !url.trim()}>
                  {ti.insert}
                </Button>
              </div>
            </form>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {ti.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

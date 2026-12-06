import { useId, useRef } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { BOUND_MAX_ASSET_BYTES } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { useUploadBoundAsset } from '@/hooks/queries/use-bound-queries';

interface ImageFieldProps {
  label: string;
  value: string;
  onChange: (url: string) => void;
  disabled?: boolean;
}

/** An image address with an upload button: the file goes to WeldBound's asset store and its public URL fills the field. */
export function ImageField({ label, value, onChange, disabled = false }: Readonly<ImageFieldProps>) {
  const t = useTranslations();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useUploadBoundAsset();

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > BOUND_MAX_ASSET_BYTES) {
      toast.error(t('weldbound.editor.image.tooLarge', { mb: BOUND_MAX_ASSET_BYTES / 1024 / 1024 }));
      return;
    }
    try {
      const res = await upload.mutateAsync(file);
      onChange(res.data.url);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.editor.image.uploadFailed'));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="url"
          inputMode="url"
          value={value}
          disabled={disabled}
          placeholder="https://"
          onChange={(event) => onChange(event.target.value)}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
        <Button type="button" variant="outline" disabled={disabled || upload.isPending} onClick={() => fileRef.current?.click()}>
          {upload.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
          {t('weldbound.editor.image.upload')}
        </Button>
      </div>
      {value && (
        <img src={value} alt="" className="max-h-24 max-w-full rounded border bg-muted object-contain p-1" />
      )}
    </div>
  );
}

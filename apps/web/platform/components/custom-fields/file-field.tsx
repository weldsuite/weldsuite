import { useEffect, useRef } from 'react';
import { Loader2, Paperclip, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useI18n } from '@/lib/i18n/provider';
import { storedFiles } from './field-values';

/** The file(s) a File field holds, each opening in a new tab. */
export function FileFieldValue({ value }: Readonly<{ value: unknown }>) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {storedFiles(value).map((file) =>
        file.url ? (
          <a
            key={`${file.url} ${file.name}`}
            href={file.url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate text-sm text-primary hover:underline"
          >
            {file.name}
          </a>
        ) : (
          <span key={file.name} className="truncate text-sm">
            {file.name}
          </span>
        ),
      )}
    </span>
  );
}

/** Attach, open and remove the file of a File field. `null` is no file. */
export function FileFieldControl({
  id,
  label,
  value,
  onChange,
  onUploadingChange,
  disabled,
}: Readonly<{
  id?: string;
  label: string;
  value: unknown;
  onChange: (value: Record<string, unknown> | null) => void;
  /** A form waits with saving until the file is there. */
  onUploadingChange?: (uploading: boolean) => void;
  disabled?: boolean;
}>) {
  const { t: i18n } = useI18n();
  const t = i18n.weldobjects.fileField;
  const inputRef = useRef<HTMLInputElement>(null);
  const { uploadFile, isUploading } = useFileUpload({ folder: 'custom-fields', isPublic: false });
  const names = storedFiles(value).map((file) => file.name);

  const reportRef = useRef(onUploadingChange);
  reportRef.current = onUploadingChange;
  useEffect(() => {
    if (!isUploading) return;
    reportRef.current?.(true);
    return () => reportRef.current?.(false);
  }, [isUploading]);

  const attach = async (file: File) => {
    const uploaded = await uploadFile(file);
    if (!uploaded) {
      toast.error(t.uploadFailed.replace('{name}', file.name));
      return;
    }
    onChange({
      id: uploaded.id,
      name: uploaded.fileName,
      size: uploaded.fileSize,
      mimeType: uploaded.mimeType,
      key: uploaded.fileKey,
      url: uploaded.url,
    });
  };

  return (
    <div className="flex min-h-8 min-w-0 items-center gap-1.5">
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label={label}
        disabled={disabled || isUploading}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared, so choosing the same file again counts as a change.
          e.target.value = '';
          if (file) void attach(file);
        }}
      />
      {names.length > 0 && !isUploading ? (
        <>
          <FileFieldValue value={value} />
          <Button
            id={id}
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            disabled={disabled}
            aria-label={t.remove.replace('{name}', names.join(', '))}
            onClick={() => onChange(null)}
          >
            <X className="size-3.5" />
          </Button>
        </>
      ) : (
        <Button
          id={id}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || isUploading}
          onClick={() => inputRef.current?.click()}
        >
          {isUploading ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />}
          {isUploading ? t.uploading : t.attach}
        </Button>
      )}
    </div>
  );
}

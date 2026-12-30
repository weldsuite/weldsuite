/**
 * Paste the text of an email or a list, or drop a PDF, photo or CSV: how the
 * assistant is given something to read.
 */
import { useId, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { DropArea } from '@weldsuite/ui/components/drop-area';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useI18n } from '@/lib/i18n/provider';
import { MAX_FILE_BYTES, toBase64 } from '../orders/from-text/model';

export interface ReadSource {
  text?: string;
  file?: { name: string; mime: string; data: string };
}

export function SourceInput({
  label,
  placeholder,
  submitLabel,
  busyLabel,
  busy,
  accept,
  accepts,
  error,
  onSubmit,
  children,
}: Readonly<{
  label: string;
  placeholder: string;
  submitLabel: string;
  busyLabel: string;
  busy: boolean;
  /** For the file dialog. */
  accept: string;
  accepts: (file: File) => boolean;
  error: string | null;
  onSubmit: (source: ReadSource) => void;
  /** More fields, under the text. */
  children?: React.ReactNode;
}>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const ids = { text: useId(), file: useId() };
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > MAX_FILE_BYTES) return setProblem(copy.tooBig);
    if (!accepts(chosen)) return setProblem(copy.badType);
    setProblem(null);
    setFile(chosen);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const words = text.trim();
    if (!words && !file) return;
    let data = '';
    try {
      if (file) data = await toBase64(file);
    } catch {
      return setProblem(copy.readFailed);
    }
    setProblem(null);
    onSubmit({
      ...(words ? { text: words } : {}),
      ...(file ? { file: { name: file.name, mime: file.type, data } } : {}),
    });
  };

  const shownError = problem ?? error;
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={ids.text}>{label}</Label>
        <Textarea
          id={ids.text}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          className="field-sizing-content max-h-[50vh] min-h-40 w-full"
        />
      </div>
      <DropArea onDrop={(files) => choose(files[0])} options={{ multiple: false }} className="rounded-xl border border-dashed p-5 text-center">
        <p className="text-sm font-medium">{copy.dropTitle}</p>
        <p className="text-[13px] text-muted-foreground">{copy.dropHint}</p>
        <Label htmlFor={ids.file} className="mt-2 inline-flex cursor-pointer rounded-md border bg-background px-3 py-1.5 text-sm font-medium focus-within:ring-2 focus-within:ring-ring hover:bg-muted">
          {copy.choose}
          <input id={ids.file} type="file" accept={accept} className="sr-only" onChange={(event) => choose(event.target.files?.[0])} />
        </Label>
        {file ? (
          <p className="mt-2 flex items-center justify-center gap-2 text-sm">
            <FileText aria-hidden="true" className="size-4" />
            <span className="truncate">{file.name}</span>
            <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={copy.removeFile} onClick={() => setFile(null)}>
              <X aria-hidden="true" />
            </Button>
          </p>
        ) : null}
      </DropArea>
      {children}
      {shownError ? (
        <p role="alert" className="text-sm text-destructive">
          {shownError}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || (!text.trim() && !file)}>
        {busy ? busyLabel : submitLabel}
      </Button>
    </form>
  );
}

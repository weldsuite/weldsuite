import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Bold, Image as ImageIcon, Italic, Link, Loader2, RemoveFormatting, Underline, Upload } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { isEditorCommandActive, runEditorCommand } from '@weldsuite/ui/lib/editor-commands';
import { useRovingToolbar } from '@weldsuite/ui/hooks/use-roving-toolbar';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { DarkImageOverlay } from '@/app/weldmail/components/dark-image-overlay';
import { VariablePicker } from '@/app/weldmail/components/variable-picker';
import { sanitizeSignatureHtml } from '@/app/weldmail/lib/signature';
import { escapeHtml } from '@/app/weldmail/lib/link-url';
import { SIGNATURE_IMAGE_ACCEPT, SignatureImageError } from './use-signature-image-upload';

const TOOL_BUTTON =
  'h-7 w-7 text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground';

type Toggle = 'bold' | 'italic' | 'underline';
const TOGGLES: Toggle[] = ['bold', 'italic', 'underline'];

/** A full http(s) address, or null. */
function webUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The signature body: a small rich-text editor with the formatting a signature
 * needs, links, and images uploaded from the computer or linked by URL (a logo
 * on the company site). Pasted HTML from a signature generator is kept, minus
 * anything unsafe; pasted or dropped image files are uploaded. The body of an
 * email template is written in it too.
 */
export function SignatureContentEditor({
  editorRef,
  labelId,
  hintId,
  onUploadImage,
  isUploading,
  placeholder,
  sanitize = sanitizeSignatureHtml,
  allowVariables = false,
  testId = 'signature-content-editor',
}: Readonly<{
  editorRef: React.RefObject<HTMLDivElement | null>;
  /** Id of the visible label that names the editor. */
  labelId: string;
  /** Id of the help text under the editor. */
  hintId: string;
  /** Uploads an image and resolves with its public URL. */
  onUploadImage: (file: File) => Promise<string>;
  isUploading: boolean;
  /** Shown while the editor is empty; the signature's own text when left out. */
  placeholder?: string;
  /** Cleans pasted HTML. */
  sanitize?: (html: string) => string;
  /** Adds the button that inserts a `{{variable}}` (email templates). */
  allowVariables?: boolean;
  testId?: string;
}>) {
  const { t } = useI18n();
  const ts = getTranslations('settings').weldmail.signatures;
  const editorId = useId();
  const toolbarRef = useRovingToolbar<HTMLDivElement>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Where the caret was before a popover took focus, so the insert lands there.
  const savedRange = useRef<Range | null>(null);
  const [active, setActive] = useState<Record<Toggle, boolean>>({ bold: false, italic: false, underline: false });

  // Bold / italic / underline show whether they are on where the caret is.
  useEffect(() => {
    const update = () => {
      const editor = editorRef.current;
      const selection = document.getSelection();
      if (!editor || !selection?.anchorNode || !editor.contains(selection.anchorNode)) return;
      setActive({
        bold: isEditorCommandActive('bold'),
        italic: isEditorCommandActive('italic'),
        underline: isEditorCommandActive('underline'),
      });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [editorRef]);

  const rememberSelection = () => {
    const selection = document.getSelection();
    const editor = editorRef.current;
    if (selection?.rangeCount && editor?.contains(selection.anchorNode)) {
      savedRange.current = selection.getRangeAt(0).cloneRange();
    }
  };

  /** Focuses the editor with the caret back where it was (its end when unknown). */
  const restoreSelection = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = document.getSelection();
    if (!selection) return;
    let range = savedRange.current;
    if (!range || !editor.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const command = (editorCommand: string, value?: string) => {
    editorRef.current?.focus();
    runEditorCommand(editorCommand, value);
  };

  const insertImage = (url: string) => {
    restoreSelection();
    runEditorCommand('insertHTML', sanitizeSignatureHtml(`<img src="${escapeHtml(url)}" alt="">`));
  };

  const uploadAndInsert = async (files: File[]) => {
    for (const file of files) {
      try {
        insertImage(await onUploadImage(file));
      } catch (error) {
        toast.error(error instanceof SignatureImageError ? error.message : ts.messages.imageUploadFailed);
      }
    }
  };

  const imageFiles = (list: FileList | null | undefined) =>
    Array.from(list ?? []).filter((file) => file.type.startsWith('image/'));

  return (
    <div className="rounded-md border border-input focus-within:ring-1 focus-within:ring-ring">
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={ts.formatting}
        aria-controls={editorId}
        className="flex items-center gap-0.5 border-b border-input px-1 py-1"
      >
        <fieldset aria-label={ts.formattingText} className="flex min-w-0 items-center gap-0.5">
          {TOGGLES.map((toggle) => {
            const Icon = { bold: Bold, italic: Italic, underline: Underline }[toggle];
            const label = t.mail.toolbar[toggle];
            return (
              <ToolButton
                key={toggle}
                label={label}
                pressed={active[toggle]}
                onClick={() => {
                  command(toggle);
                  setActive((prev) => ({ ...prev, [toggle]: isEditorCommandActive(toggle) }));
                }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </ToolButton>
            );
          })}
        </fieldset>
        <hr aria-orientation="vertical" className="mx-0.5 h-4 w-px border-0 border-l border-border" />
        <fieldset aria-label={ts.formattingInsert} className="flex min-w-0 items-center gap-0.5">
          <UrlPopover
            label={ts.insertLink}
            fieldLabel={ts.linkPrompt}
            icon={<Link className="h-4 w-4" aria-hidden="true" />}
            onOpen={rememberSelection}
            onSubmit={(url) => {
              restoreSelection();
              runEditorCommand('createLink', url);
            }}
          />
          <ImagePopover
            onOpen={rememberSelection}
            onPickFile={() => fileInputRef.current?.click()}
            onSubmitUrl={insertImage}
            isUploading={isUploading}
          />
          {allowVariables && (
            <VariablePicker
              modal
              side="bottom"
              className={TOOL_BUTTON}
              onOpen={rememberSelection}
              onInsert={(variable) => {
                restoreSelection();
                runEditorCommand('insertText', variable);
              }}
            />
          )}
        </fieldset>
        <hr aria-orientation="vertical" className="mx-0.5 h-4 w-px border-0 border-l border-border" />
        <ToolButton label={t.mail.toolbar.removeFormatting} onClick={() => command('removeFormat')}>
          <RemoveFormatting className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        {isUploading && (
          <output className="ml-auto flex items-center gap-1 pr-1 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {ts.uploading}
          </output>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept={SIGNATURE_IMAGE_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = imageFiles(e.target.files);
          e.target.value = '';
          if (files.length > 0) void uploadAndInsert(files);
        }}
      />
      <div className="relative">
        <div
          id={editorId}
          ref={editorRef}
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-labelledby={labelId}
          aria-describedby={hintId}
          tabIndex={0}
          suppressContentEditableWarning
          data-placeholder={placeholder ?? ts.contentPlaceholder}
          data-testid={testId}
          className="min-h-[140px] max-h-[320px] overflow-y-auto px-3 py-2 text-sm outline-none [&:empty:before]:content-[attr(data-placeholder)] [&:empty:before]:text-muted-foreground [&_img]:max-w-full [&_a]:text-primary [&_a]:underline"
          onBlur={rememberSelection}
          onPaste={(e) => {
            // An image copied on its own (a screenshot, a logo file) is uploaded.
            const files = imageFiles(e.clipboardData.files);
            const html = e.clipboardData.getData('text/html');
            if (files.length > 0 && !html) {
              e.preventDefault();
              rememberSelection();
              void uploadAndInsert(files);
              return;
            }
            // Keep pasted signatures (from a generator or another client), minus anything unsafe.
            if (!html) return;
            e.preventDefault();
            runEditorCommand('insertHTML', sanitize(html));
          }}
          onDrop={(e) => {
            const files = imageFiles(e.dataTransfer.files);
            if (files.length === 0) return;
            e.preventDefault();
            rememberSelection();
            void uploadAndInsert(files);
          }}
        />
        <DarkImageOverlay containerRef={editorRef} />
      </div>
    </div>
  );
}

function ToolButton({
  label,
  pressed,
  onClick,
  children,
}: Readonly<{ label: string; pressed?: boolean; onClick: () => void; children: React.ReactNode }>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={TOOL_BUTTON}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      // Keep the editor's selection, so the command applies to it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** A toolbar button that asks for a web address in a small popover form. */
function UrlPopover({
  label,
  fieldLabel,
  icon,
  onOpen,
  onSubmit,
}: Readonly<{
  label: string;
  fieldLabel: string;
  icon: React.ReactNode;
  onOpen: () => void;
  onSubmit: (url: string) => void;
}>) {
  const { t } = useI18n();
  const ts = getTranslations('settings').weldmail.signatures;
  const [open, setOpen] = useState(false);
  return (
    <Popover
      // Inside the signature dialog: keeps the popover clickable and focus in it.
      modal
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={TOOL_BUTTON}
          title={label}
          aria-label={label}
          onMouseDown={(e) => e.preventDefault()}
        >
          {icon}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <UrlForm
          fieldLabel={fieldLabel}
          submitLabel={ts.insert}
          cancelLabel={t.common.actions.cancel}
          onCancel={() => setOpen(false)}
          onSubmit={(url) => {
            setOpen(false);
            onSubmit(url);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The image button: upload from the computer, or link an image by URL. */
function ImagePopover({
  onOpen,
  onPickFile,
  onSubmitUrl,
  isUploading,
}: Readonly<{
  onOpen: () => void;
  onPickFile: () => void;
  onSubmitUrl: (url: string) => void;
  isUploading: boolean;
}>) {
  const { t } = useI18n();
  const ts = getTranslations('settings').weldmail.signatures;
  const [open, setOpen] = useState(false);
  return (
    <Popover
      // Inside the signature dialog: keeps the popover clickable and focus in it.
      modal
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={TOOL_BUTTON}
          title={ts.insertImage}
          aria-label={ts.insertImage}
          onMouseDown={(e) => e.preventDefault()}
          data-testid="signature-image-btn"
        >
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 p-3">
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start"
          disabled={isUploading}
          onClick={() => {
            setOpen(false);
            onPickFile();
          }}
          data-testid="signature-image-upload-btn"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          {ts.uploadImage}
        </Button>
        <p className="text-xs text-muted-foreground">{ts.imageHint}</p>
        <div className="border-t pt-3">
          <UrlForm
            fieldLabel={ts.imagePrompt}
            submitLabel={ts.insert}
            cancelLabel={t.common.actions.cancel}
            onCancel={() => setOpen(false)}
            onSubmit={(url) => {
              setOpen(false);
              onSubmitUrl(url);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One URL field with Insert and Cancel; checks the address on submit. */
function UrlForm({
  fieldLabel,
  submitLabel,
  cancelLabel,
  onSubmit,
  onCancel,
}: Readonly<{
  fieldLabel: string;
  submitLabel: string;
  cancelLabel: string;
  onSubmit: (url: string) => void;
  onCancel: () => void;
}>) {
  const ts = getTranslations('settings').weldmail.signatures;
  const inputId = useId();
  const errorId = useId();
  const [value, setValue] = useState('https://');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const url = webUrl(value);
    if (!url) {
      setError(ts.messages.invalidUrl);
      return;
    }
    onSubmit(url);
  };

  // Not a <form>: this sits inside the signature dialog, and forms don't nest.
  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{fieldLabel}</Label>
      <Input
        id={inputId}
        type="url"
        inputMode="url"
        autoComplete="url"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        value={value}
        autoFocus
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
        }}
      />
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button type="button" size="sm" onClick={submit}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Signatures in a compose editor: the hook that puts the default one in when a
 * mail is started, and the toolbar button to swap or remove it. Shared by the
 * compose surface (floating panel + full page) and the inline reply box.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Settings2, Signature as SignatureIcon } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@weldsuite/ui/components/command';
import { useMailSignatures } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import {
  applySignature,
  currentSignatureId,
  isSignatureBlockOf,
  pickDefaultSignature,
  rememberSignatures,
  signatureBlockHtml,
  signaturesForAccount,
  userWrittenText,
  type MailSignature,
  type SignatureMode,
} from '@/app/weldmail/lib/signature';

export const SIGNATURE_SETTINGS_HREF = '/settings/apps/weldmail?tab=signatures';

interface UseComposeSignatureOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  accountId: string | undefined;
  /** Puts the default signature in, for this kind of mail. Null: never on its own. */
  autoInsert: SignatureMode | null;
  /**
   * Called with the editor's new content after the user picked another signature,
   * or after the one under text they wrote was brought up to date.
   */
  onChange?: (html: string, text: string) => void;
  /**
   * One mail being written. The default goes in once per session; an editor
   * that stays mounted across mails (the inline reply box) passes a new value
   * for each one.
   */
  session?: string | null;
}

/** Editors whose signature was chosen in the picker for the mail being written. */
const pickedEditors = new WeakSet<HTMLElement>();

export function useComposeSignature({ editorRef, accountId, autoInsert, onChange, session }: UseComposeSignatureOptions) {
  const { data, refetch } = useMailSignatures({ usable: true });
  const loaded = data !== undefined;
  // An opened draft holds a signature that was put in earlier.
  useEffect(() => rememberSignatures(data?.data ?? []), [data]);
  const signatures = signaturesForAccount(data?.data ?? [], accountId);
  const writing = autoInsert !== null;

  // The mail the default was last considered for, and the markup of the block
  // that went in (null: none did). Null until the first mail.
  const placedRef = useRef<{ session: string | null | undefined; html: string | null } | null>(null);

  // Puts the default of `rows` in a body that holds no text and no signature.
  // Called again for the same mail with newer rows, it brings the block it put
  // in up to date, unless the user picked, removed or edited the signature.
  const place = (rows: MailSignature[]) => {
    const editor = editorRef.current;
    if (!editor || !autoInsert) return;
    const placed = placedRef.current?.session === session ? placedRef.current : null;
    const current = signatureBlockHtml(editor);
    const untouched = placed?.html ? current === placed.html : !current && !userWrittenText(editor.innerHTML);
    if (!untouched || pickedEditors.has(editor)) {
      placedRef.current = placed ?? { session, html: null };
      return;
    }
    const next = pickDefaultSignature(signaturesForAccount(rows, accountId), accountId, autoInsert);
    // Unchanged: the block stays, and with it the caret and the undo history.
    if (!placed?.html || !next || !isSignatureBlockOf(placed.html, next)) applySignature(editor, next);
    placedRef.current = { session, html: signatureBlockHtml(editor) };
    // A draft of what was already typed holds the replaced block.
    if (placed?.html && placedRef.current.html !== placed.html && userWrittenText(editor.innerHTML)) {
      onChange?.(editor.innerHTML, editor.textContent ?? '');
    }
  };
  const latestRef = useRef({ place, rows: data?.data });
  useEffect(() => {
    latestRef.current = { place, rows: data?.data };
  });

  // A new mail starts without a choice made in the picker.
  useEffect(() => {
    if (writing && editorRef.current) pickedEditors.delete(editorRef.current);
  }, [writing, session, editorRef]);

  // Once per session, as soon as there are signatures, cached ones included.
  // Deferred a tick so the caller's own setup (writing a handed-over body into
  // the editor) has happened first.
  useEffect(() => {
    if (!loaded || !autoInsert || (placedRef.current && placedRef.current.session === session)) return undefined;
    const timer = setTimeout(() => {
      const { place: placeLatest, rows } = latestRef.current;
      if (placedRef.current?.session !== session || !placedRef.current) placeLatest(rows ?? []);
    }, 0);
    return () => clearTimeout(timer);
  }, [loaded, autoInsert, session]);

  // The cached copy can be old: restored from an earlier page load, or edited
  // on another device while it still counts as fresh. So every mail asks for
  // the current one, without waiting for it.
  useEffect(() => {
    if (!writing) return undefined;
    let cancelled = false;
    void refetch({ cancelRefetch: false }).then((result) => {
      if (!cancelled && result.isSuccess) latestRef.current.place(result.data.data);
    });
    return () => {
      cancelled = true;
    };
  }, [writing, session, refetch]);

  const select = (signature: MailSignature | null) => {
    const editor = editorRef.current;
    if (!editor) return;
    pickedEditors.add(editor);
    applySignature(editor, signature);
    onChange?.(editor.innerHTML, editor.textContent ?? '');
  };

  return {
    signatures,
    select,
    getSelectedId: () => currentSignatureId(editorRef.current),
  };
}

/** The toolbar button: pick a signature, take it out, or go manage them. */
export function SignaturePicker({
  signatures,
  getSelectedId,
  onSelect,
  className,
  iconClassName,
  testId = 'compose-signature-btn',
}: Readonly<{
  signatures: MailSignature[];
  /** Read when the menu opens; the editor is the source of truth. */
  getSelectedId: () => string | null;
  onSelect: (signature: MailSignature | null) => void;
  className?: string;
  iconClassName?: string;
  testId?: string;
}>) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) setSelectedId(getSelectedId());
    setOpen(next);
  };

  const choose = (signature: MailSignature | null) => {
    setOpen(false);
    onSelect(signature);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onMouseDown={(e) => e.preventDefault()}
          className={className}
          title={t.mail.toolbar.signature}
          aria-label={t.mail.toolbar.signature}
          data-testid={testId}
        >
          <SignatureIcon className={cn('h-4 w-4', iconClassName)} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start" side="top" onCloseAutoFocus={(e) => e.preventDefault()}>
        <Command>
          <CommandList>
            <CommandGroup>
              {signatures.length === 0 && (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">{t.mail.toolbar.noSignaturesYet}</div>
              )}
              {signatures.map((signature) => (
                <CommandItem key={signature.id} value={signature.id} onSelect={() => choose(signature)}>
                  <Check className={cn('h-4 w-4', selectedId === signature.id ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate">{signature.name}</span>
                </CommandItem>
              ))}
              {signatures.length > 0 && (
                <CommandItem value="__none" onSelect={() => choose(null)}>
                  <Check className={cn('h-4 w-4', selectedId === null ? 'opacity-100' : 'opacity-0')} />
                  {t.mail.toolbar.noSignature}
                </CommandItem>
              )}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value="__manage"
                onSelect={() => {
                  setOpen(false);
                  router.push(SIGNATURE_SETTINGS_HREF);
                }}
              >
                <Settings2 className="h-4 w-4" />
                {t.mail.toolbar.manageSignatures}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

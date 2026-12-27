import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, MessageSquareText, Paperclip, Plus, StickyNote, X } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Link } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import {
  ComposerActions,
  ComposerFrame,
  ComposerSendButton,
  composerFieldClass,
  composerIconButtonClass,
} from '@weldsuite/ui/components/composer';
import { Popover, PopoverAnchor, PopoverContent } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import {
  useApplyDeskSavedReply,
  useDeskSavedReplies,
  useUploadDeskAttachment,
  type DeskMessageAttachment,
  type DeskSavedReply,
} from '@/hooks/queries/use-desk-queries';
import { NoteMentionList, useNoteMentions } from './note-mention-menu';
import { highlightAfterArrow } from './note-mentions';
import {
  DESK_ATTACHMENT_ACCEPT,
  DESK_ATTACHMENT_MAX_BYTES,
  DESK_ATTACHMENT_MAX_COUNT,
  formatFileSize,
} from './attachments';
import { TranslateDraftButton } from './translation/translate-draft-button';
import { KnowledgeButton } from './knowledge-panel';
import { remainingPlaceholders } from '../lib/saved-reply-variables';
import { EmailRecipients, type EmailComposeMode, type EmailRecipientsState } from './email-recipients';
import {
  draftText,
  useComposerDraft,
  withDraftFile,
  withDraftMode,
  withDraftText,
  type ComposerTab,
} from './composer-drafts';
import {
  isValidRecipient,
  withPendingInput,
  type RecipientsRowHandle,
} from '@/app/weldmail/components/compose-recipients';

export type { ComposerTab } from './composer-drafts';

/** What a forward sends: the email goes on to `to` and `cc`, with the agent's text above it. */
export interface ComposerForward {
  to: string[];
  cc: string[];
  body: string;
  attachments?: DeskMessageAttachment[];
}

/** An email conversation's reply box: who a reply goes to, and Reply all and Forward. */
export interface ComposerEmail {
  /** The customer, who every reply goes to. */
  customer: { name: string | null; email: string } | null;
  /** Reply all's Cc: everyone else on the customer's latest email. */
  replyAllCc: string[];
  /** The mode the box opens in. */
  initialMode: EmailComposeMode;
  /** Sends the newest email on; the box closes once it has gone. */
  onForward: (forward: ComposerForward) => Promise<void>;
}

function emailState(mode: EmailComposeMode, replyAllCc: string[]): EmailRecipientsState {
  const cc = mode === 'replyAll' ? replyAllCc : [];
  return { to: [], toInput: '', cc, ccInput: '', showCc: cc.length > 0 };
}

interface ComposerProps {
  conversationId: string;
  /** `{{customer.name}}`-style values for saved replies. */
  savedReplyVariables: Record<string, unknown>;
  /** `cc`: an email reply's Cc (reply all, or added by hand). `mentions`: the teammates an internal note names. */
  onSend: (
    kind: 'message' | 'note',
    body: string,
    attachments?: DeskMessageAttachment[],
    options?: { cc?: string[]; mentions?: string[] },
  ) => void;
  onTyping?: () => void;
  onStopTyping?: () => void;
  /** The mode the box opens in: a reply (default) or an internal note. */
  initialTab?: ComposerTab;
  /**
   * Given for a box opened from a button (email's reply bar): a close button
   * and Escape in an empty box close it, and so does sending.
   */
  onClose?: () => void;
  /** An email conversation: the To and Cc rows, Reply all and Forward. */
  email?: ComposerEmail;
}

/** "/" at the start of an otherwise empty box opens the saved-reply picker. */
function slashQuery(body: string): string | null {
  const match = /^\/(\S*)$/.exec(body);
  return match ? match[1] : null;
}

/** What goes along with a sent message: a reply's Cc, or a note's mentions (a note has no Cc). */
function sendOptions(cc: string[], mentions: string[]): { cc?: string[]; mentions?: string[] } | undefined {
  if (cc.length > 0) return { cc };
  return mentions.length > 0 ? { mentions } : undefined;
}

/**
 * The reply box of one conversation: render it with the conversation as its
 * `key`. What is written lives in the conversation's draft (`composer-drafts`),
 * so it is still there when the agent comes back.
 */
export function Composer({
  conversationId,
  savedReplyVariables,
  onSend,
  onTyping,
  onStopTyping,
  initialTab = 'reply',
  onClose,
  email,
}: Readonly<ComposerProps>) {
  const t = getTranslations('deskInbox2');
  const tc = getTranslations('common');
  const tm = getTranslations('mail');
  const initialMode = email?.initialMode ?? 'reply';
  const replyAllCc = email?.replyAllCc;
  const [draft, updateDraft] = useComposerDraft(conversationId, { tab: initialTab, mode: initialMode });
  const { tab, mode } = draft;
  const { body, files } = draftText(draft);
  const recipients = draft.recipients ?? emailState(mode, replyAllCc ?? []);
  const setBody = (next: string | ((prev: string) => string)) =>
    updateDraft((prev) => withDraftText(prev, { body: typeof next === 'string' ? next : next(draftText(prev).body) }));
  const [toMissing, setToMissing] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const toFieldRef = useRef<RecipientsRowHandle>(null);
  const ccFieldRef = useRef<RecipientsRowHandle>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  // The picker's highlighted reply. Opened by typing "/", the caret stays in
  // the box, so the box's arrow keys and Enter steer the list (handleKeyDown).
  const [activeReplyId, setActiveReplyId] = useState('');
  const [activeOption, setActiveOption] = useState<{ listId: string; optionId: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pickerListRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(false);
  const upload = useUploadDeskAttachment();
  const applySavedReply = useApplyDeskSavedReply();
  const savedReplies = useDeskSavedReplies(pickerSearch, pickerOpen);
  const mentions = useNoteMentions({
    enabled: tab === 'note',
    body,
    setBody,
    picked: draft.mentions,
    setPicked: (picked) => updateDraft((prev) => ({ ...prev, mentions: picked })),
    boxRef: textareaRef,
  });

  // Grow with the text; the field's max-height (composerFieldClass) caps it.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [body]);

  useEffect(() => {
    mountedRef.current = true;
    // A forward starts in its To row (RecipientsRow focuses it), everything else in the text.
    if (!(email && mode === 'forward' && tab !== 'note')) textareaRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
    // Only when the box opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeMode = (next: EmailComposeMode) => {
    setToMissing(false);
    updateDraft((prev) => {
      const switched = withDraftMode(prev, { mode: next });
      // Reply keeps a Cc typed by hand, but drops reply all's.
      const cc = next === 'reply' && prev.mode !== 'replyAll' ? prev.recipients : undefined;
      return { ...switched, recipients: cc && { ...cc, to: [], toInput: '' } };
    });
    if (next !== 'forward') textareaRef.current?.focus();
  };

  const isForward = Boolean(email) && tab === 'reply' && mode === 'forward';
  const showRecipients = Boolean(email) && tab === 'reply';
  let placeholder = t.composer.replyPlaceholder;
  let sendLabel = t.composer.sendReply;
  if (tab === 'note') {
    placeholder = t.composer.notePlaceholder;
    sendLabel = t.composer.addNote;
  } else if (isForward) {
    placeholder = t.composer.forwardPlaceholder;
    sendLabel = tm.compose.forward;
  }

  const uploading = files.some((f) => !f.attachment);
  const ready = files.flatMap((f) => (f.attachment ? [f.attachment] : []));
  // A forward may go without a note of its own: the email is the message.
  const canSend = !uploading && !forwarding && (isForward || body.trim().length > 0 || ready.length > 0);
  const ccList = withPendingInput(recipients.cc, recipients.ccInput);

  /** What was sent leaves the draft; the box stays in its mode. */
  const clearSent = () =>
    updateDraft((prev) => ({ ...withDraftText(prev, { body: '', files: [] }), recipients: undefined, mentions: [] }));

  const sendForward = async () => {
    if (!email) return;
    const to = withPendingInput(recipients.to, recipients.toInput);
    // Nothing goes out while To is empty or an address is not one (it shows in red, with
    // its own line): the caret goes to the row to fix, so its message is read out.
    if (to.length === 0) {
      setToMissing(true);
      toFieldRef.current?.focus();
      return;
    }
    if (!to.every(isValidRecipient)) {
      toFieldRef.current?.focus();
      return;
    }
    if (!ccList.every(isValidRecipient)) {
      ccFieldRef.current?.focus();
      return;
    }
    setForwarding(true);
    try {
      await email.onForward({ to, cc: ccList, body: body.trim(), attachments: ready.length > 0 ? ready : undefined });
      clearSent();
      onClose?.();
    } catch {
      // The pane says what went wrong; the box keeps what was written.
    } finally {
      setForwarding(false);
    }
  };

  const handleSend = () => {
    if (!canSend) return;
    if (isForward) {
      void sendForward();
      return;
    }
    const cc = showRecipients ? ccList : [];
    if (!cc.every(isValidRecipient)) {
      ccFieldRef.current?.focus();
      return;
    }
    // The message appears in the thread right away (optimistic), so the box
    // clears immediately and the agent can keep typing.
    onSend(tab === 'note' ? 'note' : 'message', body.trim(), ready.length > 0 ? ready : undefined, sendOptions(cc, mentions.mentioned()));
    clearSent();
    mentions.reset();
    if (onClose) onClose();
    else textareaRef.current?.focus();
  };

  const replies = savedReplies.data ?? [];
  const slashMenuOpen = pickerOpen && slashQuery(body) !== null;

  // Either list keeps the caret in the box, which then steers it.
  const menuOpen = slashMenuOpen || mentions.open;

  // Each new list, and each opening, starts on its first reply.
  useEffect(() => {
    setActiveReplyId(savedReplies.data?.[0]?.id ?? '');
  }, [savedReplies.data, pickerOpen]);

  // Screen readers follow the highlighted reply while the caret stays in the
  // box: its id, from the rendered list, goes to aria-activedescendant. The
  // list scrolls to keep it in sight, as it does for the search field.
  useEffect(() => {
    if (!menuOpen) {
      setActiveOption(null);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const list = pickerListRef.current;
      const option = list?.querySelector<HTMLElement>('[cmdk-item][aria-selected="true"]');
      option?.scrollIntoView({ block: 'nearest' });
      setActiveOption(list && option ? { listId: list.id, optionId: option.id } : null);
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen, activeReplyId, savedReplies.data, mentions.activeId]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions.handleKey(e)) return;
    if (pickerOpen && e.key === 'Escape') {
      setPickerOpen(false);
      return;
    }
    if (onClose && e.key === 'Escape' && !body.trim() && files.length === 0) {
      e.preventDefault();
      onClose();
      return;
    }
    // "/" menu: up and down move the highlight (round the ends), Enter takes it.
    if (slashMenuOpen && replies.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const at = replies.findIndex((r) => r.id === activeReplyId);
      setActiveReplyId(replies[highlightAfterArrow(at, e.key === 'ArrowDown', replies.length)].id);
      return;
    }
    const active = replies.find((r) => r.id === activeReplyId) ?? replies[0];
    if (slashMenuOpen && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && active) {
      e.preventDefault();
      void insertSavedReply(active);
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || pickerOpen) return;
    e.preventDefault();
    handleSend();
  };

  const handleChange = (value: string, caret: number) => {
    setBody(value);
    if (mentions.track(value, caret)) setPickerOpen(false);
    const slash = slashQuery(value);
    if (slash === null) {
      if (pickerOpen && value !== '') setPickerOpen(false);
    } else {
      setPickerSearch(slash);
      setPickerOpen(true);
    }
    // Visitors only see typing for replies — never for internal notes or a forward.
    if (tab !== 'reply' || isForward) return;
    if (value.trim() && slash === null) onTyping?.();
    else onStopTyping?.();
  };

  const switchTab = (next: ComposerTab) => {
    updateDraft((prev) => withDraftMode(prev, { tab: next }));
    if (next === 'note') onStopTyping?.();
    textareaRef.current?.focus();
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const room = DESK_ATTACHMENT_MAX_COUNT - files.length;
    const picked = Array.from(list).slice(0, Math.max(room, 0));
    if (list.length > picked.length) toast.error(t.composer.tooManyFiles.replace('{max}', String(DESK_ATTACHMENT_MAX_COUNT)));
    for (const file of picked) {
      if (file.size > DESK_ATTACHMENT_MAX_BYTES) {
        toast.error(t.composer.fileTooLarge.replace('{name}', file.name));
        continue;
      }
      const key = `${file.name}-${crypto.randomUUID()}`;
      updateDraft((prev) => withDraftText(prev, { files: [...draftText(prev).files, { key, name: file.name }] }));
      // mutateAsync, not mutate: mutate's per-call callbacks only fire for the
      // last call on the observer, so earlier files would never resolve.
      upload
        .mutateAsync({ conversationId, file })
        .then((attachment) => updateDraft((prev) => withDraftFile(prev, key, attachment)))
        .catch(() => {
          updateDraft((prev) => withDraftFile(prev, key, null));
          toast.error(t.composer.uploadError.replace('{name}', file.name));
        });
    }
  };

  const insertSavedReply = async (reply: DeskSavedReply) => {
    setPickerOpen(false);
    let content = reply.content;
    try {
      content = await applySavedReply.mutateAsync({ id: reply.id, variables: savedReplyVariables });
    } catch {
      // Fall back to the raw text: the agent can still edit placeholders.
    }
    setBody((prev) => (slashQuery(prev) === null && prev.trim() ? `${prev.trimEnd()}\n${content}` : content));
    // Another ticket is open by now: the text waits in this one's draft.
    if (!mountedRef.current) return;
    textareaRef.current?.focus();
    // A variable we have no value for stays as written: say so, so it is filled in before sending.
    const left = remainingPlaceholders(content);
    if (left.length > 0) toast.warning(t.composer.savedReplyPlaceholders.replace('{placeholders}', left.join(', ')));
  };

  const insertText = (text: string) => {
    setBody((prev) => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text));
    textareaRef.current?.focus();
  };

  return (
    <div className="flex-shrink-0 px-3 md:px-4 pb-3 pt-2 bg-white dark:bg-background" data-testid="desk-inbox-composer">
      <Popover
        open={pickerOpen || mentions.open}
        onOpenChange={(open) => {
          if (!open && mentions.open) mentions.close();
          setPickerOpen(open);
        }}
      >
        <PopoverAnchor asChild>
          <ComposerFrame
            // An internal note keeps its amber tint, so it never reads as a reply.
            className={cn(tab === 'note' && 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20')}
            onClick={(e) => {
              // Clicking the empty parts of the box focuses the field, as in every composer. A click in a menu
              // opened from the box (rendered elsewhere, its events still come here) or in the recipients is not one.
              const target = e.target as HTMLElement;
              if (!e.currentTarget.contains(target) || target.closest('[data-testid="desk-email-recipients"]')) return;
              if (!target.closest('button, input, textarea, a')) textareaRef.current?.focus();
            }}
          >
            {showRecipients && email && (
              <EmailRecipients
                mode={mode}
                onModeChange={changeMode}
                canReplyAll={(replyAllCc?.length ?? 0) > 0}
                customer={email.customer}
                state={recipients}
                onChange={(update) => {
                  updateDraft((prev) => {
                    const current = prev.recipients ?? emailState(prev.mode, replyAllCc ?? []);
                    return { ...prev, recipients: typeof update === 'function' ? update(current) : update };
                  });
                  setToMissing(false);
                }}
                toError={toMissing ? tm.compose.recipientRequired : undefined}
                toRef={toFieldRef}
                ccRef={ccFieldRef}
              />
            )}
            <textarea
              ref={textareaRef}
              value={body}
              rows={1}
              onChange={(e) => handleChange(e.target.value, e.target.selectionStart)}
              onKeyDown={handleKeyDown}
              // A caret moved elsewhere leaves the "@…" it was in.
              onSelect={(e) => mentions.track(e.currentTarget.value, e.currentTarget.selectionStart)}
              aria-controls={activeOption?.listId}
              aria-activedescendant={activeOption?.optionId}
              onBlur={() => onStopTyping?.()}
              onPaste={(e) => {
                if (e.clipboardData.files.length > 0) {
                  e.preventDefault();
                  addFiles(e.clipboardData.files);
                }
              }}
              placeholder={placeholder}
              className={composerFieldClass}
              data-testid="desk-inbox-composer-textarea"
            />
            {files.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-[10px] pb-2" data-testid="desk-inbox-composer-files">
                {files.map((file) => (
                  <span
                    key={file.key}
                    className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 text-xs"
                  >
                    {file.attachment ? (
                      <Paperclip className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
                    ) : (
                      <Loader2 className="h-3 w-3 flex-shrink-0 animate-spin text-muted-foreground" />
                    )}
                    <span className="truncate">{file.name}</span>
                    {file.attachment && (
                      <span className="text-muted-foreground flex-shrink-0">{formatFileSize(file.attachment.filesize)}</span>
                    )}
                    <button
                      type="button"
                      className="flex-shrink-0 text-muted-foreground hover:text-foreground"
                      onClick={() => updateDraft((prev) => withDraftFile(prev, file.key, null))}
                      aria-label={t.composer.removeFile}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <ComposerActions>
              <div className="flex items-center gap-0 min-w-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={DESK_ATTACHMENT_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={composerIconButtonClass}
                  onClick={() => fileInputRef.current?.click()}
                  title={t.composer.attachFile}
                  aria-label={t.composer.attachFile}
                  data-testid="desk-inbox-composer-attach"
                >
                  <Plus className="h-[18px] w-[18px]" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={composerIconButtonClass}
                  onClick={() => {
                    setPickerSearch('');
                    setPickerOpen((open) => !open);
                  }}
                  title={t.composer.savedReplies}
                  aria-label={t.composer.savedReplies}
                  data-testid="desk-inbox-composer-saved-replies"
                >
                  <MessageSquareText className="h-[18px] w-[18px]" />
                </Button>
                <TranslateDraftButton conversationId={conversationId} body={body} disabled={tab === 'note'} onTranslated={setBody} />
                <KnowledgeButton conversationId={conversationId} onInsert={insertText} />
                {/* Pressed: the message goes out as an internal note instead of a reply. */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(
                    composerIconButtonClass,
                    tab === 'note' && 'bg-gray-100 text-gray-700 dark:bg-accent dark:text-foreground',
                  )}
                  onClick={() => switchTab(tab === 'note' ? 'reply' : 'note')}
                  aria-pressed={tab === 'note'}
                  title={t.pane.internalNote}
                  aria-label={t.pane.internalNote}
                  data-testid="desk-inbox-composer-note"
                >
                  <StickyNote className="h-[18px] w-[18px]" />
                </Button>
              </div>
              <div className="flex items-center gap-1">
                {onClose && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={composerIconButtonClass}
                    onClick={onClose}
                    title={tc.actions.close}
                    aria-label={tc.actions.close}
                    data-testid="desk-inbox-composer-close"
                  >
                    <X className="h-[18px] w-[18px]" />
                  </Button>
                )}
                <ComposerSendButton
                  type="button"
                  onClick={handleSend}
                  canSend={canSend}
                  label={sendLabel}
                  data-testid="desk-inbox-composer-send"
                />
              </div>
            </ComposerActions>
          </ComposerFrame>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          className="w-[min(420px,calc(100vw-32px))] p-0"
          onOpenAutoFocus={(e) => {
            // Opened by typing "/" or "@": keep the caret in the composer.
            if (slashQuery(body) !== null || mentions.open) e.preventDefault();
          }}
        >
          {mentions.open ? (
            <NoteMentionList mentions={mentions} listRef={pickerListRef} />
          ) : (
          <Command shouldFilter={false} value={activeReplyId} onValueChange={setActiveReplyId}>
            {slashQuery(body) === null && (
              <CommandInput
                placeholder={t.composer.savedRepliesSearch}
                value={pickerSearch}
                onValueChange={setPickerSearch}
              />
            )}
            <CommandList ref={pickerListRef} className="max-h-72">
              {savedReplies.isLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <CommandEmpty>
                  <span className="block">{t.composer.savedRepliesEmpty}</span>
                  <Link href="/welddesk/saved-replies" className="mt-1 inline-block text-xs text-primary underline-offset-2 hover:underline">
                    {t.composer.savedRepliesManage}
                  </Link>
                </CommandEmpty>
              )}
              {/* The group insets the rows, so a highlighted one floats inside the border. */}
              {(savedReplies.data?.length ?? 0) > 0 && (
                <CommandGroup>
                  {(savedReplies.data ?? []).map((reply) => (
                    <CommandItem
                      key={reply.id}
                      value={reply.id}
                      onSelect={() => void insertSavedReply(reply)}
                      className="flex flex-col items-start gap-0.5"
                    >
                      <span className="flex w-full items-center gap-2">
                        <span className="font-medium truncate">{reply.name}</span>
                        {reply.shortcut && (
                          <span className="ml-auto font-mono text-[11px] text-muted-foreground">/{reply.shortcut}</span>
                        )}
                      </span>
                      <span className="w-full truncate text-xs text-muted-foreground">{reply.content}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

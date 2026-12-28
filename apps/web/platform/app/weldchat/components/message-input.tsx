import { Fragment, useState, useRef, useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { Plus, Smile, AtSign, X, CornerDownRight, MessageSquare, FileText, Baseline, Bold, Italic, Underline, Strikethrough, Code, List, ListOrdered, Mic, Square, Loader2, Pencil, ListChecks } from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { Button } from '@weldsuite/ui/components/button';
import {
  ComposerActions,
  ComposerFrame,
  ComposerNotice,
  ComposerSendButton,
  composerFieldClass,
  composerIconButtonClass,
} from '@weldsuite/ui/components/composer';
import { EmojiPicker } from './emoji-picker';
import { channelOffersThreads } from '../lib/message-menu-rules';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useSendMessage, useEditMessage, useWorkspaceMembers, useChannel, useChannelMembers } from '@/hooks/queries/use-weldchat-queries';
import { useCreateTask } from '@/hooks/queries/use-task-queries';
import { useTypingPublisher } from '@/hooks/weldchat/use-weldchat-typing';
import type { RoomClient } from '@weldsuite/realtime/client';
import { MentionAutocomplete, type MentionSelection } from './mention-autocomplete';
import { PollCreateDialog, type NewPoll } from './poll-create-dialog';
import { SlashCommandPalette } from './slash-command-palette';
import { MergeAlsoPostToggle, MergeSharePicker, useWeldMergeComposer } from './weldmerge-composer';
import type { MergeShareResult } from '@/hooks/queries/use-weldmerge-across-queries';
import { parseMergeSearch, shareMessage } from '../lib/weldmerge-card';
import { useAppApiClient } from '@/lib/api/use-app-api';
import {
  COMPOSE_INPUT_EVENT,
  FOCUS_INPUT_EVENT,
  SEND_FAILED_EVENT,
  useChatContext,
  type ComposeInputDetail,
  type FocusInputDetail,
  type ReplyTo,
  type SendFailedDetail,
} from './chat-context';
import { THREAD_SUGGESTION_DEPTH, stashThreadDraft, takeThreadDraft } from './reply-chain';
import { TypingIndicator } from './typing-indicator';
import { useClipRecorder } from '@/hooks/weldchat/use-clip-recorder';
import { useDraftAutosave } from '@/hooks/weldchat/use-draft-autosave';
import { createDraftStore } from '@/lib/unsent-drafts';
import { useKeepFailedMessage } from '@/hooks/weldchat/use-keep-failed-message';
import type { ChatAttachment, ChatClipAttachment } from '@weldsuite/db/schema';
import { renderChatTokens, encodeEntityToken, dropFileTokens, fileTokenIds } from '../lib/render-tokens';
import {
  completeInlineImage,
  contentToFragment,
  createInlineImage,
  discardInlineImage,
  editorHasContent,
  editorToContent,
  extractMentions,
  getMentionQueryAtCaret,
  insertNodesAtCaret,
  loadContentIntoEditor,
  placeCaretAtEnd,
  replaceMentionQuery,
  type InlineFileView,
} from '../lib/composer-content';
import { storageFullMessage } from '@/lib/storage/storage-full';
import { fitAttachments, isChatUploadTooLarge, MAX_CHAT_UPLOAD_BYTES, MAX_MESSAGE_ATTACHMENTS, uploadChatFile } from '../lib/chat-upload';
import { messagePlainText } from '../lib/render-message-content';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { runEditorCommand, isEditorCommandActive } from '@weldsuite/ui/lib/editor-commands';
import { toPublicPath } from '@/lib/workspace-url-rewrite';

/** A composer attachment — an uploaded file, or a recorded audio/video/screen clip. */
type MessageAttachment = ChatAttachment | ChatClipAttachment;

interface MessageInputProps {
  channelId: string;
  parentId?: string;
  placeholder?: string;
  client?: RoomClient | null;
  /**
   * When provided, replaces the default `useSendMessage` behaviour on
   * submit. Used by the entity-chat empty state, where the channel
   * doesn't exist yet and the first message has to create it. All other
   * UI (mentions, emoji, attachments, toolbar, send button styling)
   * stays identical, so the composer doesn't visually change when the
   * first message lands. The composer clears on submit; when the returned
   * promise rejects (the caller reports why) the text, files and reply
   * target come back, unless something new was typed meanwhile.
   */
  onSubmitOverride?: (payload: {
    content: string;
    mentions: string[];
    attachments: MessageAttachment[];
  }) => Promise<void> | void;
  /**
   * There is no channel yet (a record chat's first message): the @ picker
   * offers every agent the viewer can use, and the message that mentions one
   * brings it into the chat it creates.
   */
  agentsJoinOnSend?: boolean;
  /**
   * Keep the typed text as a chat draft (default). Off for a composer whose
   * text goes somewhere other than a chat channel, such as a pull request's
   * conversation, so it never turns up in another composer.
   */
  saveDraft?: boolean;
  /**
   * For a composer without a channel yet: where its unsent text waits while
   * the person looks at another record. Mount the composer per key.
   */
  unsentKey?: string;
  /**
   * Take focus when the composer mounts or moves to another channel/thread
   * (default). Off for a record's side chat, which mounts next to the record's
   * fields: taking focus there moved the next keystrokes of an inline edit
   * into the chat and sent them as a message (TASK-1461).
   */
  autoFocus?: boolean;
}

/**
 * Render raw content (with `<@…>` tokens) as React nodes for the reply preview.
 * Entity tokens render as a static (non-clickable) violet chip — clicks are
 * intentionally suppressed inside the composer's reply preview.
 */
function renderReplyPreview(text: string, membersMap: Map<string, string>): ReactNode[] {
  return renderChatTokens(text, {
    renderUser: ({ userId, displayName }, key) => (
      <span
        key={key}
        className="inline-block bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded px-1.5 py-0 text-[12px] font-medium align-middle"
      >
        @{displayName ?? membersMap.get(userId) ?? userId}
      </span>
    ),
    renderEntity: ({ entityType, label, entityId }, key) => (
      <span
        key={key}
        className="inline-block bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300 rounded px-1.5 py-0 text-[12px] font-medium align-middle"
      >
        {label || `${entityType}:${entityId}`}
      </span>
    ),
    renderText: (t, key) => <span key={key}>{t}</span>,
  });
}

/** Send fields for a Discord-style inline reply (nothing when not replying). */
function replyFields(replyTo: ReplyTo | null) {
  if (!replyTo) return {};
  return {
    replyToId: replyTo.messageId,
    _replyPreview: { messageId: replyTo.messageId, authorName: replyTo.authorName, content: replyTo.content },
  };
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function isImageFile(fileName: string): boolean {
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'];
  return imageExtensions.some(ext => fileName.toLowerCase().endsWith(ext));
}

/** What was being written when an edit took over the composer; it comes back when the edit ends. */
interface UnsentMessage {
  /** The editor's own nodes, so formatting and images still uploading survive. */
  holder: HTMLDivElement;
  content: string;
  /** Files above the text. */
  strip: MessageAttachment[];
  /** Every file, the ones placed in the text included (what the draft keeps). */
  attachments: MessageAttachment[];
  replyTo: ReplyTo | null;
}

/** What a composer without a channel keeps while another record is open. */
interface KeptMessage {
  content: string;
  attachments: MessageAttachment[];
}

const keptMessages = createDraftStore<KeptMessage>();

/** Bar positions of the recording waveform; each bar keeps its slot as the levels scroll. */
const WAVEFORM_SLOTS = Array.from({ length: 60 }, (_, slot) => slot);

/**
 * Puts a failed message back in the box: after the one put back before it, else in
 * front of what is there. Returns the last node put back, for the next one.
 */
function putNodesBack(box: HTMLElement, nodes: ChildNode[], previous: ChildNode | null): ChildNode | null {
  if (nodes.length === 0) return previous;
  if (!editorHasContent(box)) box.replaceChildren(...nodes);
  else if (previous?.parentNode === box) previous.after('\n', ...nodes);
  else box.prepend(...nodes, '\n');
  return nodes[nodes.length - 1];
}

export function MessageInput({
  channelId,
  parentId,
  placeholder,
  client,
  onSubmitOverride,
  agentsJoinOnSend,
  saveDraft = true,
  unsentKey,
  autoFocus = true,
}: Readonly<MessageInputProps>) {
  const { t } = useI18n();
  const st = useTranslations();
  const { getClient } = useAppApiClient();
  const {
    replyTo: contextReplyTo,
    setReplyTo,
    editingMessage: contextEditingMessage,
    setEditingMessage,
    openThread,
  } = useChatContext();
  // The channel composer and the thread pane composer are mounted together and
  // share this context. Only the composer that owns the message's thread reacts
  // to a reply/edit request (loads the text, takes focus); the other ignores it.
  const ownsRequest = (requestParentId?: string | null) => (requestParentId ?? null) === (parentId ?? null);
  const replyTo = contextReplyTo && ownsRequest(contextReplyTo.parentId) ? contextReplyTo : null;
  const editingMessage =
    contextEditingMessage && ownsRequest(contextEditingMessage.parentId) ? contextEditingMessage : null;
  const [content, setContent] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  // The search term of a "/merge <term>" being typed: its results are offered above the composer.
  const [mergeQuery, setMergeQuery] = useState<string | null>(null);
  const mergeComposer = useWeldMergeComposer({ channelId, parentId });
  const mergeEnabled = mergeComposer.enabled;
  // Attachments shown in the strip above the text. Images pasted into the
  // text live in the editor as `<@file:id>` nodes instead (see knownFilesRef).
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  // Every file this composer uploaded or restored, by id. The editor nodes only
  // carry the id, so a pasted node can't smuggle in a file it didn't upload,
  // and an image deleted then brought back with undo still resolves.
  const knownFilesRef = useRef(new Map<string, MessageAttachment>());
  // Files still going through presign → PUT → confirm. Sending is blocked
  // while > 0 so a pasted screenshot can't be dropped by an early Enter.
  const [uploadingCount, setUploadingCount] = useState(0);
  // The part of uploadingCount that shows as a placeholder in the text rather than in the strip.
  const [inlineUploadingCount, setInlineUploadingCount] = useState(0);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [showToolbar, setShowToolbar] = useState(false);
  const [pollDialogOpen, setPollDialogOpen] = useState(false);
  const [isVoiceRecording, setIsVoiceRecording] = useState(false);
  const [voiceUploading, setVoiceUploading] = useState(false);
  // True only AFTER this session has actually produced a recording — prevents
  // the popup from briefly rendering the Send button when the underlying
  // voiceRecorder.state still holds stale 'recorded' from a previous session.
  const [voiceHasFinished, setVoiceHasFinished] = useState(false);
  const voiceRecorder = useClipRecorder();
  const waveformHistory = useRef<number[]>(new Array(60).fill(0.08));
  const waveformInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioLevelRef = useRef(0);
  const [waveformBars, setWaveformBars] = useState<number[]>(new Array(60).fill(0.08));
  const [activeFormats, setActiveFormats] = useState<Set<string>>(new Set());
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Awaited rather than given callbacks: those are skipped once the composer
  // unmounts or sends its next message, and a failure must always be handled.
  const { mutateAsync: sendMessage, isPending: isSendPending } = useSendMessage();
  const { mutateAsync: editMessage, isPending: isEditPending } = useEditMessage();
  const isPending = isSendPending || isEditPending;
  const { mutateAsync: createTask } = useCreateTask();
  const { onKeystroke, onSend: onTypingSend } = useTypingPublisher(client ?? null);
  const { data: membersData } = useWorkspaceMembers();
  const { data: channelMembersData } = useChannelMembers(channelId || '');

  // Images placed in the text, in the order they appear there.
  const inlineAttachments = useMemo(
    () => fileTokenIds(content).flatMap((id) => knownFilesRef.current.get(id) ?? []),
    [content],
  );
  // What the message carries: the strip's files plus the ones placed in the text.
  const allAttachments = useMemo(() => [...attachments, ...inlineAttachments], [attachments, inlineAttachments]);

  // Set while this composer edits a message. The ref is for callbacks that run between renders.
  const [unsent, setUnsentState] = useState<UnsentMessage | null>(null);
  const unsentRef = useRef<UnsentMessage | null>(null);
  const setUnsent = useCallback((next: UnsentMessage | null) => {
    unsentRef.current = next;
    setUnsentState(next);
  }, []);
  const keepFailedMessage = useKeepFailedMessage();
  // The last node of the message put back most recently: the next one goes after it, so they stay in order.
  const putBackEndRef = useRef<ChildNode | null>(null);

  // Draft autosave — persists content while the user types and restores on mount.
  const { deleteDraft: deleteSavedDraft } = useDraftAutosave({
    channelId,
    threadParentMessageId: parentId,
    // During an edit the draft stays the unsent message, never the edited one.
    content: unsent ? unsent.content : content,
    attachments: unsent ? unsent.attachments : allAttachments,
    enabled: saveDraft,
    onRestore: (restoredContent, restoredAttachments) => {
      const waiting = unsentRef.current;
      if (waiting) {
        // The drafts loaded during an edit: the draft waits for the edit to end.
        if (editorHasContent(waiting.holder) || waiting.strip.length > 0) return;
        for (const att of restoredAttachments) knownFilesRef.current.set(att.id, att);
        const inText = new Set(fileTokenIds(restoredContent));
        loadContentIntoEditor(waiting.holder, restoredContent, membersMap.current, knownFilesRef.current);
        setUnsent({
          ...waiting,
          content: restoredContent,
          strip: restoredAttachments.filter((att) => !inText.has(att.id)),
          attachments: restoredAttachments,
        });
        return;
      }
      // Only restore if the editor is still empty (race guard).
      if (!editorRef.current || editorHasContent(editorRef.current)) return;
      for (const att of restoredAttachments) knownFilesRef.current.set(att.id, att);
      // Files the text places go back into the text; the rest into the strip.
      const placed = new Set(fileTokenIds(restoredContent));
      const strip = restoredAttachments.filter((att) => !placed.has(att.id));
      setContent(restoredContent);
      if (strip.length > 0) setAttachments(strip);
      // Render the content into the contentEditable editor (mentions as chips, files as images).
      loadContentIntoEditor(editorRef.current, restoredContent, membersMap.current, knownFilesRef.current);
    },
  });

  const membersMap = useRef(new Map<string, string>());

  // No channel to keep a draft in yet: what was typed for this record comes back.
  useEffect(() => {
    const kept = unsentKey ? keptMessages.read(unsentKey) : null;
    if (!kept || !editorRef.current || editorHasContent(editorRef.current)) return;
    for (const att of kept.attachments) knownFilesRef.current.set(att.id, att);
    const placed = new Set(fileTokenIds(kept.content));
    setContent(kept.content);
    setAttachments(kept.attachments.filter((att) => !placed.has(att.id)));
    loadContentIntoEditor(editorRef.current, kept.content, membersMap.current, knownFilesRef.current);
  }, [unsentKey]);
  useEffect(() => {
    if (!unsentKey) return;
    const empty = !content.trim() && allAttachments.length === 0;
    keptMessages.keep(unsentKey, empty ? null : { content, attachments: allAttachments });
  }, [unsentKey, content, allAttachments]);
  useEffect(() => {
    const map = new Map<string, string>();
    for (const m of membersData?.data ?? []) {
      if (m.userId && m.name) map.set(m.userId, m.name);
    }
    // Agents in this channel, so their mention chips read "@Name", not the id.
    for (const m of channelMembersData?.data ?? []) {
      if (m.memberType === 'agent' && m.userId && m.name) map.set(m.userId, m.name);
    }
    membersMap.current = map;
  }, [membersData, channelMembersData]);

  // Auto-focus the input when the user opens or switches channels/threads
  useEffect(() => {
    if (autoFocus) editorRef.current?.focus();
  // Only on open / switch: turning the prop on later doesn't move focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, parentId]);

  // A reply chain just moved into this thread: pick up what was being typed.
  useEffect(() => {
    if (!parentId) return;
    const draft = takeThreadDraft(parentId);
    if (!draft || !editorRef.current || editorHasContent(editorRef.current)) return;
    loadContentIntoEditor(editorRef.current, draft, membersMap.current);
    setContent(draft);
    editorRef.current.focus();
    placeCaretAtEnd(editorRef.current);
  }, [parentId]);

  // Auto-focus the input when the user clicks "Reply" on a message — they
  // shouldn't have to click the input separately to start typing.
  useEffect(() => {
    if (replyTo) editorRef.current?.focus();
  }, [replyTo]);

  // Other message actions (emoji reactions, copy link, mark unread, …) close
  // their popovers and steal focus. Listen for an explicit "return focus to
  // input" event so the user can keep typing without clicking back in. A
  // targeted request (Reply in thread) is for one composer only.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<FocusInputDetail | undefined>).detail;
      if (detail && detail.parentId !== (parentId ?? null)) return;
      editorRef.current?.focus();
    };
    window.addEventListener(FOCUS_INPUT_EVENT, handler);
    return () => window.removeEventListener(FOCUS_INPUT_EVENT, handler);
  }, [parentId]);

  // Text handed to this composer (a follow-up about an agent's visual): added
  // after what is typed, not sent.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ComposeInputDetail>).detail;
      const editor = editorRef.current;
      if (!detail || !editor || detail.parentId !== (parentId ?? null)) return;
      const typed = editorToContent(editor).trimEnd();
      const next = typed ? `${typed} ${detail.content}` : detail.content;
      loadContentIntoEditor(editor, next, membersMap.current, knownFilesRef.current);
      setContent(next);
      editor.focus();
      placeCaretAtEnd(editor);
    };
    window.addEventListener(COMPOSE_INPUT_EVENT, handler);
    return () => window.removeEventListener(COMPOSE_INPUT_EVENT, handler);
  }, [parentId]);

  const clearInput = useCallback(() => {
    setContent('');
    setAttachments([]);
    knownFilesRef.current = new Map();
    setReplyTo(null);
    setEditingMessage(null);
    setSlashQuery(null);
    setMergeQuery(null);
    setMentionQuery(null);
    if (editorRef.current) {
      editorRef.current.innerHTML = '';
    }
    // Delete the draft now that the message has been sent.
    deleteSavedDraft();
  }, [setReplyTo, setEditingMessage, deleteSavedDraft]);

  // The edit is over: the composer goes back to what was being written before it.
  const restoreUnsent = useCallback(() => {
    const waiting = unsentRef.current;
    setUnsent(null);
    setMentionQuery(null);
    setSlashQuery(null);
    const editor = editorRef.current;
    editor?.replaceChildren(...(waiting ? Array.from(waiting.holder.childNodes) : []));
    setContent(editor ? editorToContent(editor) : '');
    if (!waiting) return;
    // A file whose upload finished during the edit belongs to the unsent message too.
    if (waiting.strip.length > 0) setAttachments((added) => [...waiting.strip, ...added]);
    if (waiting.replyTo) setReplyTo(waiting.replyTo);
    if (editor && document.activeElement === editor) placeCaretAtEnd(editor);
  }, [setUnsent, setReplyTo]);

  // Esc / the banner's X on an edit: drop the edit AND the text it loaded, so
  // the old message text isn't left behind as if it were a new draft.
  const cancelEditing = useCallback(() => {
    setEditingMessage(null);
    restoreUnsent();
  }, [setEditingMessage, restoreUnsent]);

  useEffect(() => {
    if (!editingMessage) {
      // Ended from outside this composer (another message is being answered).
      if (unsentRef.current) restoreUnsent();
      return;
    }
    const editor = editorRef.current;
    if (editor) {
      // Set aside what was being written. Going from one edit to another keeps what is already aside.
      if (!unsentRef.current) {
        const holder = document.createElement('div');
        holder.append(...Array.from(editor.childNodes));
        setUnsent({ holder, content: editorToContent(holder), strip: attachments, attachments: allAttachments, replyTo });
        setAttachments([]);
      }
      // Show the images the message places in its text; the tokens stay as they are.
      const files = new Map<string, InlineFileView>();
      for (const att of editingMessage.attachments ?? []) {
        if (att.url) files.set(att.id, { url: att.url, fileName: att.fileName ?? '' });
      }
      loadContentIntoEditor(editor, editingMessage.content, membersMap.current, files);
      setContent(editingMessage.content);
      editor.focus();
      placeCaretAtEnd(editor);
    }
    setReplyTo(null);
  // Only when an edit starts, changes to another message or ends.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingMessage?.messageId, setReplyTo]);

  // A message from here could not be sent: put it back, in front of what was
  // typed since (or in the message set aside, during an edit).
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<SendFailedDetail>).detail;
      const editor = editorRef.current;
      if (!editor || event.defaultPrevented) return;
      if (detail.channelId !== channelId || detail.parentId !== (parentId ?? null)) return;
      event.preventDefault();

      const waiting = unsentRef.current;
      const box = waiting ? waiting.holder : editor;
      const wasEmpty = !editorHasContent(box);
      for (const att of [...detail.strip, ...detail.inline]) knownFilesRef.current.set(att.id, att);
      const nodes = Array.from(contentToFragment(detail.content, membersMap.current, knownFilesRef.current).childNodes);
      putBackEndRef.current = putNodesBack(box, nodes, putBackEndRef.current);
      const next = editorToContent(box);
      if (waiting) {
        setUnsent({
          ...waiting,
          content: next,
          strip: [...waiting.strip, ...detail.strip],
          attachments: [...waiting.attachments, ...detail.strip, ...detail.inline],
          replyTo: waiting.replyTo ?? (wasEmpty ? detail.replyTo : null),
        });
        return;
      }
      setContent(next);
      if (detail.strip.length > 0) setAttachments((current) => [...current, ...detail.strip]);
      // Text typed since is not a reply to that message.
      if (wasEmpty && detail.replyTo && !replyTo) setReplyTo(detail.replyTo);
      if (document.activeElement === editor) placeCaretAtEnd(editor);
    };
    window.addEventListener(SEND_FAILED_EVENT, handler);
    return () => window.removeEventListener(SEND_FAILED_EVENT, handler);
  }, [channelId, parentId, replyTo, setReplyTo, setUnsent]);

  // Discord-style nudge: replying deep into a reply chain in the channel
  // suggests continuing the conversation in a thread on the chain's root.
  const { data: channelData } = useChannel(channelId);
  // The channel can switch file attachments off (default: on until told otherwise).
  const attachmentsEnabled = channelData?.data?.attachmentsEnabled !== false;
  const [dismissedThreadSuggestions, setDismissedThreadSuggestions] = useState<Set<string>>(new Set());
  const threadRootId = replyTo?.rootId ?? null;
  const showThreadSuggestion =
    !parentId &&
    !editingMessage &&
    !!threadRootId &&
    (replyTo?.depth ?? 0) >= THREAD_SUGGESTION_DEPTH &&
    // Not in a DM, where threads aren't offered.
    channelOffersThreads(channelData?.data) &&
    !dismissedThreadSuggestions.has(threadRootId);

  const continueInThread = useCallback(() => {
    if (!threadRootId) return;
    stashThreadDraft(threadRootId, content);
    setContent('');
    setMentionQuery(null);
    setReplyTo(null);
    if (editorRef.current) editorRef.current.innerHTML = '';
    deleteSavedDraft();
    openThread(threadRootId);
  }, [threadRootId, content, setReplyTo, deleteSavedDraft, openThread]);

  const dismissThreadSuggestion = useCallback(() => {
    if (!threadRootId) return;
    setDismissedThreadSuggestions((prev) => new Set(prev).add(threadRootId));
  }, [threadRootId]);

  // "/createtask" is always swallowed (never posted), even without a title,
  // so the palette can guide the user.
  const handleCreateTaskCommand = useCallback(
    (text: string): void => {
      const match = /^\/createtask\s+(\S[\s\S]*)$/i.exec(text);
      if (!match) return;
      const title = match[1].trim();
      if (!title) return;
      const t2 = t.weldchat.slashCommandPalette;
      void createTask({ title })
        .then(() => {
          toast.success(t2.taskCreated, {
            description: title,
            action: {
              label: t2.viewTask,
              onClick: () => {
                window.location.href = toPublicPath('/weldflow/my-tasks');
              },
            },
          });
        })
        .catch(() => {
          toast.error(t2.taskCreateFailed);
        });
    },
    [createTask, t],
  );

  // Say that a message could not be sent and give it back: to the composer of
  // its channel or thread, or as that place's draft when it is no longer open.
  const returnFailedMessage = useCallback(
    (failed: Pick<SendFailedDetail, 'content' | 'strip' | 'inline' | 'replyTo'>) => {
      toast.error(t.weldchat.messageInput.sendFailed);
      const detail: SendFailedDetail = { channelId, parentId: parentId ?? null, ...failed };
      const nobodyTookIt = window.dispatchEvent(new CustomEvent(SEND_FAILED_EVENT, { detail, cancelable: true }));
      if (!nobodyTookIt) return;
      keepFailedMessage({
        channelId,
        parentId: detail.parentId,
        content: failed.content,
        attachments: [...failed.strip, ...failed.inline],
      }).catch((err: unknown) => console.error('Keeping an unsent message as a draft failed:', err));
    },
    [channelId, parentId, keepFailedMessage, t],
  );

  const handleSend = useCallback(() => {
    const raw = editorRef.current ? editorToContent(editorRef.current) : content;
    if (uploadingCount > 0) return;
    // An edit keeps the message's own file tokens; a new message only places
    // files this composer uploaded or restored.
    const known = knownFilesRef.current;
    const trimmed = (editingMessage ? raw : dropFileTokens(raw, (id) => known.has(id))).trim();
    const inline = fileTokenIds(trimmed).flatMap((id) => known.get(id) ?? []);
    const outgoing = [...attachments, ...inline];
    if (!trimmed && outgoing.length === 0) return;

    // Intercept slash commands that should never be posted as a message.
    if (trimmed.startsWith('/createtask')) {
      handleCreateTaskCommand(trimmed);
      clearInput();
      return;
    }

    // WeldMerge slash commands are never posted as text. /issue creates an issue; /merge
    // is completed from the picker, so a typed one that reaches here found nothing to share.
    if (mergeComposer.runSlashCommand(trimmed, clearInput)) return;

    onTypingSend();

    if (editingMessage) {
      const edited = { ...editingMessage, content: trimmed };
      editMessage({ channelId, messageId: edited.messageId, content: trimmed }).then(
        () => toast.success(t.weldchat.messageContextMenu.messageEdited),
        () => {
          toast.error(t.weldchat.messageContextMenu.messageEditFailed);
          // Open the edit again with the new text, unless something else is being written by now.
          const editor = editorRef.current;
          if (editor && !unsentRef.current && !editorHasContent(editor)) setEditingMessage(edited);
        },
      );
      cancelEditing();
      return;
    }

    if (onSubmitOverride) {
      const files = knownFilesRef.current;
      const strip = attachments;
      const target = replyTo;
      Promise.resolve(onSubmitOverride({ content: trimmed, mentions: extractMentions(trimmed), attachments: outgoing })).catch(() => {
        const editor = editorRef.current;
        if (!editor && unsentKey && !keptMessages.read(unsentKey)) {
          // Another record is open by now: the message waits for the person to come back.
          keptMessages.keep(unsentKey, { content: trimmed, attachments: outgoing });
        }
        if (!editor || editorHasContent(editor)) return;
        knownFilesRef.current = files;
        setContent(trimmed);
        setAttachments(strip);
        setReplyTo(target);
        loadContentIntoEditor(editor, trimmed, membersMap.current, files);
        placeCaretAtEnd(editor);
      });
      clearInput();
      return;
    }

    // Discord-style reply: stays where it was written (channel or this thread)
    // and quotes the message it answers, instead of opening a thread on it.
    const mentions = extractMentions(trimmed);
    // The provider gets plain text: mentions as @Name, no internal tokens.
    const plainText = messagePlainText(trimmed, membersMap.current);
    sendMessage({
      channelId,
      content: trimmed,
      parentId,
      ...replyFields(replyTo),
      mentions: mentions.length > 0 ? mentions : undefined,
      attachments: outgoing.length > 0 ? outgoing : undefined,
      _optimisticId: `opt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
    }).then(
      // Only once it is sent: a message that came back is sent again.
      () => mergeComposer.commentOnPullRequest(plainText),
      () => returnFailedMessage({ content: trimmed, strip: attachments, inline, replyTo }),
    );
    clearInput();
  }, [content, channelId, parentId, attachments, uploadingCount, sendMessage, editMessage, editingMessage, setEditingMessage, onTypingSend, replyTo, setReplyTo, handleCreateTaskCommand, clearInput, cancelEditing, returnFailedMessage, onSubmitOverride, unsentKey, t, mergeComposer]);

  // /merge <term>: share the picked issue or pull request as a card.
  const handleMergePick = useCallback(
    (result: MergeShareResult) => {
      const { content: text, metadata } = shareMessage(result);
      sendMessage(
        { channelId, content: text, parentId, metadata, _optimisticId: `opt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}` },
      ).catch(() => toast.error(t.weldmerge.across.chat.slash.shareFailed));
      clearInput();
    },
    [channelId, parentId, sendMessage, clearInput, t],
  );

  const handlePollCreate = useCallback(
    ({ question, options, multiple }: NewPoll) => {
      sendMessage(
        {
          channelId,
          content: question,
          parentId,
          poll: { options, multiple },
          _optimisticId: `opt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
        },
      ).catch(() => toast.error(t.weldchat.poll.postFailed));
    },
    [channelId, parentId, sendMessage, t],
  );

  const handleClipReady = useCallback((clipAttachment: ChatClipAttachment) => {
    sendMessage({
      channelId,
      content: '',
      parentId,
      ...replyFields(replyTo),
      attachments: [clipAttachment],
      _optimisticId: `opt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
    }).catch(() => returnFailedMessage({ content: '', strip: [clipAttachment], inline: [], replyTo }));
    setReplyTo(null);
  }, [channelId, parentId, sendMessage, replyTo, setReplyTo, returnFailedMessage]);

  // Voice recording inline handlers
  // Pre-warm flag — true once we've fired startPreview from a pointerdown,
  // so the click handler doesn't redundantly call it.
  const voicePrewarmedRef = useRef(false);

  // Fired on pointerdown of the mic button — kicks off `getUserMedia` BEFORE
  // the click event fires (~50–250ms head-start) so the stream is already
  // open by the time the user releases. Without this, the user sees ~1s of
  // dead time between click and the recorder actually starting.
  // Deliberately NOT wired to hover: pointerdown is the earliest signal that
  // still means "the user wants to record".
  const prewarmVoiceRecording = useCallback(() => {
    if (voicePrewarmedRef.current) return;
    if (voiceRecorder.state !== 'idle') return;
    voicePrewarmedRef.current = true;
    voiceRecorder.setMode('audio');
    // Don't await — we want this to run in the background. The auto-start
    // useEffect below will fire `startRecording` as soon as state flips.
    void voiceRecorder.startPreview();
  }, [voiceRecorder]);

  const startVoiceRecording = useCallback(() => {
    setIsVoiceRecording(true);
    // If the pre-warm finished before this click, the stream is already
    // open and `state === 'previewing'` — fire startRecording directly so we
    // don't wait an extra React render cycle for the auto-start useEffect.
    if (voiceRecorder.state === 'previewing' && voiceRecorder.stream) {
      voiceRecorder.startRecording();
      return;
    }
    if (!voicePrewarmedRef.current) {
      voiceRecorder.setMode('audio');
      void voiceRecorder.startPreview();
    }
  }, [voiceRecorder]);

  // Auto-start recording once preview is ready
  useEffect(() => {
    if (isVoiceRecording && voiceRecorder.state === 'previewing') {
      voiceRecorder.startRecording();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVoiceRecording, voiceRecorder.state]);

  // Keep audio level ref in sync
  useEffect(() => {
    audioLevelRef.current = voiceRecorder.audioLevel;
  }, [voiceRecorder.audioLevel]);

  // Sample audio level into waveform history
  useEffect(() => {
    if (isVoiceRecording && voiceRecorder.state === 'recording') {
      waveformHistory.current = new Array(60).fill(0.08);
      waveformInterval.current = setInterval(() => {
        waveformHistory.current = [...waveformHistory.current.slice(1), Math.max(0.08, Math.min(1, audioLevelRef.current * 2))];
        setWaveformBars([...waveformHistory.current]);
      }, 80);
    } else if (waveformInterval.current) {
      clearInterval(waveformInterval.current);
      waveformInterval.current = null;
    }
    return () => {
      if (waveformInterval.current) {
        clearInterval(waveformInterval.current);
        waveformInterval.current = null;
      }
    };
  }, [isVoiceRecording, voiceRecorder.state]);

  // Mark "has finished" only on the actual 'recording' → 'recorded'
  // transition during THIS popup. Watching for state==='recorded' alone is
  // unsafe — a stale 'recorded' from a previous session could already be in
  // scope when isVoiceRecording flips back to true, and the effect would
  // immediately trip voiceHasFinished even though the new recording is just
  // starting (which is exactly the bug that left the Send arrow visible
  // while the waveform was still animating).
  const prevVoiceStateRef = useRef(voiceRecorder.state);
  useEffect(() => {
    if (
      isVoiceRecording &&
      prevVoiceStateRef.current === 'recording' &&
      voiceRecorder.state === 'recorded'
    ) {
      setVoiceHasFinished(true);
    }
    prevVoiceStateRef.current = voiceRecorder.state;
  }, [isVoiceRecording, voiceRecorder.state]);

  const cancelVoiceRecording = useCallback(() => {
    voiceRecorder.reset();
    setIsVoiceRecording(false);
    setVoiceHasFinished(false);
    voicePrewarmedRef.current = false;
    waveformHistory.current = new Array(60).fill(0.08);
    setWaveformBars(new Array(60).fill(0.08));
  }, [voiceRecorder]);

  const sendVoiceRecording = useCallback(async () => {
    if (!voiceRecorder.blob) return;
    setVoiceUploading(true);

    const ext = voiceRecorder.blob.type.includes('mp4') ? 'mp4' : 'webm';
    const fileName = `voice-${Date.now()}.${ext}`;
    try {
      const client = await getClient();
      const file = new File([voiceRecorder.blob], fileName, { type: voiceRecorder.blob.type });
      const uploaded = await uploadChatFile(client, file, channelId);

      const clipAttachment: ChatClipAttachment = {
        id: uploaded.id,
        fileName,
        fileSize: voiceRecorder.blob.size,
        mimeType: voiceRecorder.blob.type,
        url: uploaded.url,
        clipType: 'audio',
        durationSeconds: voiceRecorder.duration,
      };

      handleClipReady(clipAttachment);
    } catch (err) {
      console.error('Voice clip upload failed:', err);
      toast.error(storageFullMessage(err) ?? t.weldchat.messageInput.uploadFailed.replace('{fileName}', fileName));
    } finally {
      voiceRecorder.reset();
      setIsVoiceRecording(false);
      setVoiceUploading(false);
      setVoiceHasFinished(false);
      voicePrewarmedRef.current = false;
    }
  }, [voiceRecorder, getClient, handleClipReady, channelId, t]);

  const handleInput = useCallback(() => {
    if (!editorRef.current) return;
    // Clear leftover empty elements so :empty placeholder shows
    if (!editorHasContent(editorRef.current)) {
      editorRef.current.innerHTML = '';
    }
    const raw = editorToContent(editorRef.current);
    setContent(raw);
    onKeystroke();

    // The mention popup follows the "@query" the caret is at the end of.
    setMentionQuery(getMentionQueryAtCaret(editorRef.current));

    const text = editorRef.current.innerText;
    setMergeQuery(mergeEnabled ? parseMergeSearch(text) : null);
    if (text.startsWith('/')) {
      const firstSpace = text.indexOf(' ');
      // /invite stays open past the first space so we can show the agent picker
      if (firstSpace === -1 || text.slice(0, firstSpace) === '/invite') {
        setSlashQuery(text);
      } else {
        setSlashQuery(null);
      }
    } else {
      setSlashQuery(null);
    }
  }, [onKeystroke, mergeEnabled]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && (replyTo || editingMessage)) {
      e.preventDefault();
      e.stopPropagation();
      if (editingMessage) cancelEditing();
      else setReplyTo(null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
    // Shift+Enter inside a list: insert a new list item instead of <br>
    if (e.key === 'Enter' && e.shiftKey) {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const li = node instanceof HTMLElement ? node.closest('li') : node?.parentElement?.closest('li');
      if (li) {
        e.preventDefault();
        const newLi = document.createElement('li');
        newLi.appendChild(document.createElement('br'));
        li.after(newLi);
        const range = document.createRange();
        range.setStart(newLi, 0);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    }
  }, [handleSend, replyTo, editingMessage, setReplyTo, cancelEditing]);

  const handleMentionSelect = useCallback((selection: MentionSelection) => {
    const editor = editorRef.current;
    if (!editor) return;

    let token: string;
    if (selection.kind === 'user') {
      token = `<@${selection.userId}>`;
      // Agents aren't in the workspace directory: label the chip with the picked name.
      if (!membersMap.current.has(selection.userId)) membersMap.current.set(selection.userId, selection.name);
    } else if (selection.kind === 'entity') {
      token = encodeEntityToken(selection.type, selection.id, selection.title);
    } else {
      token = '<@everyone>';
    }

    // Swap only the "@query" at the caret for the chip. The rest of the editor
    // (earlier chips, formatting, typed text) is left exactly as it was.
    const chip = contentToFragment(token, membersMap.current).firstChild;
    if (chip && replaceMentionQuery(editor, chip)) {
      setContent(editorToContent(editor));
    }
    setMentionQuery(null);
  }, []);

  const triggerMention = useCallback(() => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const textNode = document.createTextNode('@');
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editorRef.current.appendChild(document.createTextNode('@'));
      placeCaretAtEnd(editorRef.current);
    }
    setMentionQuery('');
  }, []);

  const updateActiveFormats = useCallback(() => {
    const formats = new Set<string>();
    if (isEditorCommandActive('bold')) formats.add('bold');
    if (isEditorCommandActive('italic')) formats.add('italic');
    if (isEditorCommandActive('underline')) formats.add('underline');
    if (isEditorCommandActive('strikeThrough')) formats.add('strikeThrough');
    if (isEditorCommandActive('insertUnorderedList')) formats.add('insertUnorderedList');
    if (isEditorCommandActive('insertOrderedList')) formats.add('insertOrderedList');
    // Check if cursor is inside a <code> element
    const sel = window.getSelection();
    if (sel?.anchorNode) {
      const node = sel.anchorNode;
      const codeEl = node instanceof HTMLElement ? node.closest('code') : node.parentElement?.closest('code');
      if (codeEl && editorRef.current?.contains(codeEl)) formats.add('code');
    }
    setActiveFormats(formats);
  }, []);

  // Listen for selection changes to update active format states
  useEffect(() => {
    if (!showToolbar) return;
    document.addEventListener('selectionchange', updateActiveFormats);
    return () => document.removeEventListener('selectionchange', updateActiveFormats);
  }, [showToolbar, updateActiveFormats]);

  const applyFormat = useCallback((command: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();

    if (command === 'code') {
      // Re-read selection after focus
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      // Check if cursor is already inside a <code> — toggle off
      const node = sel.anchorNode;
      const codeEl = node instanceof HTMLElement ? node.closest('code') : node?.parentElement?.closest('code');
      if (codeEl) {
        const text = codeEl.textContent || '';
        const textNode = document.createTextNode(text);
        codeEl.replaceWith(textNode);
        const range = document.createRange();
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else if (!sel.isCollapsed) {
        // Wrap selected text in <code>
        const range = sel.getRangeAt(0);
        const fragment = range.extractContents();
        const code = document.createElement('code');
        code.className = 'bg-gray-100 dark:bg-gray-800 text-[13px] px-1 py-0.5 rounded font-mono';
        code.appendChild(fragment);
        range.insertNode(code);
        range.setStartAfter(code);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        // No selection — insert an empty code block and place cursor inside
        const code = document.createElement('code');
        code.className = 'bg-gray-100 dark:bg-gray-800 text-[13px] px-1 py-0.5 rounded font-mono';
        code.innerHTML = '&ZeroWidthSpace;';
        const range = sel.getRangeAt(0);
        range.insertNode(code);
        range.setStart(code, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      handleInput();
    } else if (command === 'insertUnorderedList' || command === 'insertOrderedList') {
      runEditorCommand(command);
      // Ensure the editor updates content state
      handleInput();
    } else {
      runEditorCommand(command);
    }
    updateActiveFormats();
  }, [updateActiveFormats, handleInput]);

  // Upload one or more File objects (paperclip, paste and the drag-and-drop
  // overlay all land here). By default they join the strip above the text;
  // files `inline` picks are placed at the caret as images in the text, shown
  // from a local preview while they upload. Files over the size limit, or past
  // the per-message count, are refused before anything is uploaded.
  const uploadFiles = useCallback(async (
    files: FileList | File[],
    options: { inline?: (file: File) => boolean } = {},
  ) => {
    const picked = Array.from(files);
    if (picked.length === 0 || !attachmentsEnabled) return;
    const maxMb = MAX_CHAT_UPLOAD_BYTES / (1024 * 1024);
    for (const file of picked.filter(isChatUploadTooLarge)) {
      toast.error(
        t.weldchat.messageInput.fileTooLarge.replace('{fileName}', file.name).replace('{size}', String(maxMb)),
      );
    }
    const { accepted: list, rejected } = fitAttachments(
      picked.filter((file) => !isChatUploadTooLarge(file)),
      attachments.length + inlineAttachments.length + uploadingCount,
    );
    if (rejected.length > 0) {
      toast.error(t.weldchat.messageInput.tooManyAttachments.replace('{count}', String(MAX_MESSAGE_ATTACHMENTS)));
    }
    if (list.length === 0) return;

    const editor = editorRef.current;
    const isInline = options.inline;
    // One slot per file in `list`: its node in the text, or null for the strip.
    const placeholders = list.map((file) =>
      editor && isInline?.(file)
        ? createInlineImage(null, { url: URL.createObjectURL(file), fileName: file.name })
        : null,
    );
    const inlineNodes = placeholders.filter((node): node is HTMLSpanElement => node !== null);
    if (editor && inlineNodes.length > 0) {
      insertNodesAtCaret(editor, inlineNodes);
      setInlineUploadingCount((n) => n + inlineNodes.length);
    }
    // An inline file is done once its node is filled in (or removed); a strip
    // file once the whole batch lands in `attachments`.
    const settleInline = () => {
      setUploadingCount((n) => n - 1);
      setInlineUploadingCount((n) => n - 1);
    };
    const syncEditor = () => {
      if (editor) setContent(editorToContent(editor));
    };

    setUploadingCount((n) => n + list.length);
    try {
      const client = await getClient();
      // `list` is capped at MAX_MESSAGE_ATTACHMENTS, so upload in parallel and
      // append the results in the order the files were picked. A successful file
      // stays counted in `uploadingCount` until the batch lands in `attachments`,
      // so a second selection can't push past the cap in between.
      const uploadedAttachments = await Promise.all(list.map(async (file, i) => {
        const placeholder = placeholders[i];
        try {
          const uploaded = await uploadChatFile(client, file, channelId);
          const attachment: MessageAttachment = {
            id: uploaded.id,
            fileName: file.name,
            fileSize: file.size,
            mimeType: uploaded.mimeType,
            url: uploaded.url,
          };
          if (!placeholder) return attachment;
          knownFilesRef.current.set(attachment.id, attachment);
          // Also when the node was deleted while uploading: undo can bring it back.
          completeInlineImage(placeholder, attachment.id, attachment.url);
          settleInline();
          syncEditor();
          return null;
        } catch (err) {
          console.error('File upload failed:', err);
          toast.error(storageFullMessage(err) ?? t.weldchat.messageInput.uploadFailed.replace('{fileName}', file.name));
          if (placeholder) {
            discardInlineImage(placeholder);
            settleInline();
            syncEditor();
          } else {
            setUploadingCount((n) => n - 1);
          }
          return null;
        }
      }));
      const added = uploadedAttachments.filter((a): a is NonNullable<typeof a> => a !== null);
      if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
      setUploadingCount((n) => n - added.length);
    } catch (err) {
      // getClient() failed before any file started — release them all.
      console.error('File upload failed:', err);
      setUploadingCount((n) => n - list.length);
      if (inlineNodes.length > 0) {
        for (const node of inlineNodes) discardInlineImage(node);
        setInlineUploadingCount((n) => n - inlineNodes.length);
        syncEditor();
      }
    }
  }, [getClient, t, attachmentsEnabled, attachments.length, inlineAttachments.length, uploadingCount, channelId]);

  // Pasting a screenshot (or an image copied from another app) into the
  // contentEditable would otherwise inline an <img> that htmlToContent
  // drops on send. Route clipboard files through the upload instead: images
  // are placed where the caret is, other files join the strip.
  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length === 0) return;
    e.preventDefault();
    // Edits can't change attachments, and a channel can turn attachments off.
    if (editingMessage || !attachmentsEnabled) return;
    const stamp = Date.now();
    const named = files.map((file, i) => {
      // Clipboard images arrive as a generic "image.png" (or unnamed);
      // give each a distinct name so previews and downloads are clear.
      if (file.name && file.name !== 'image.png') return file;
      const ext = file.type.split('/')[1]?.split('+')[0] || 'png';
      const suffix = files.length > 1 ? `-${i + 1}` : '';
      return new File([file], `pasted-image-${stamp}${suffix}.${ext}`, { type: file.type });
    });
    void uploadFiles(named, { inline: (file) => file.type.startsWith('image/') });
  }, [editingMessage, attachmentsEnabled, uploadFiles]);

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await uploadFiles(files);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [uploadFiles]);

  // Listen for files dropped onto the chat surface (see ChatDropZone). The
  // event carries channelId + optional parentId so the file lands in the
  // correct composer — a thread panel's MessageInput shouldn't swallow drops
  // meant for the main channel and vice versa.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{
        channelId: string;
        parentId?: string | null;
        files: File[];
      }>).detail;
      if (detail?.channelId !== channelId) return;
      const targetParent = detail.parentId ?? null;
      const ownParent = parentId ?? null;
      if (targetParent !== ownParent) return;
      void uploadFiles(detail.files);
    };
    window.addEventListener('weldchat:dropped-files', handler);
    return () => window.removeEventListener('weldchat:dropped-files', handler);
  }, [channelId, parentId, uploadFiles]);

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const insertEmoji = (emoji: string) => {
    if (editorRef.current) {
      editorRef.current.focus();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode(emoji));
        range.collapse(false);
      } else {
        editorRef.current.innerText += emoji;
      }
      setContent(editorToContent(editorRef.current));
    }
    setEmojiPickerOpen(false);
  };

  const hasContent = content.trim() || attachments.length > 0;
  const isUploading = uploadingCount > 0;
  // Inline uploads show as placeholders in the text, not in the strip.
  const isStripUploading = uploadingCount > inlineUploadingCount;
  const canSend = Boolean(hasContent) && !isPending && !isUploading;

  // Room above attachment thumbnails for their remove buttons; a reply or edit
  // strip sits at the box's own 10px padding.
  const containerTopPadding = attachments.length > 0 || isStripUploading ? 'pt-[20px]' : 'pt-[10px]';

  return (
    <div className="px-2 pb-2 md:px-4 md:pb-4 flex-shrink-0 relative">
      {/* Badge styles */}
      <style>{`
        .mention-badge {
          display: inline-block;
          background: rgb(239 246 255);
          color: rgb(37 99 235);
          border-radius: 4px;
          padding: 2px 4px;
          font-weight: 500;
          font-size: 14px;
          line-height: 18px;
          height: 22px;
          vertical-align: middle;
          cursor: default;
          user-select: none;
        }
        .dark .mention-badge {
          background: rgb(23 37 84);
          color: rgb(96 165 250);
        }
        .entity-mention-badge {
          display: inline-block;
          background: rgb(245 243 255);
          color: rgb(109 40 217);
          border-radius: 4px;
          padding: 2px 6px;
          font-weight: 500;
          font-size: 14px;
          line-height: 18px;
          height: 22px;
          vertical-align: middle;
          cursor: default;
          user-select: none;
        }
        .dark .entity-mention-badge {
          background: rgb(46 16 101);
          color: rgb(196 181 253);
        }
        .inline-image {
          display: inline-block;
          vertical-align: bottom;
          margin: 2px 2px;
          min-width: 40px;
          min-height: 40px;
          border-radius: 8px;
          border: 1px solid rgb(229 231 235);
          background: rgb(249 250 251);
          overflow: hidden;
          cursor: default;
          user-select: none;
        }
        .dark .inline-image {
          border-color: rgb(255 255 255 / 0.1);
          background: rgb(255 255 255 / 0.05);
        }
        .inline-image img {
          display: block;
          max-height: 120px;
          max-width: min(240px, 100%);
          object-fit: contain;
        }
        .inline-image[data-pending] {
          opacity: 0.55;
          animation: pulse 1.5s ease-in-out infinite;
        }
        [contenteditable] ul, [contenteditable] ol {
          padding-left: 1.5em;
          margin: 2px 0;
        }
        [contenteditable] ul {
          list-style-type: disc;
        }
        [contenteditable] ol {
          list-style-type: decimal;
        }
        [contenteditable] li {
          padding: 1px 0;
        }
      `}</style>

      <div className="absolute left-0 right-0 bottom-full pointer-events-none">
        <TypingIndicator channelId={channelId} client={client} />
      </div>

      <ComposerFrame
        className={containerTopPadding}
        data-chat-composer-root=""
        onClick={(e) => {
          // Focus editor when clicking anywhere in the container (but not on buttons/popovers)
          const target = e.target as HTMLElement;
          if (!target.closest('button') && !target.closest('[role="dialog"]') && editorRef.current) {
            editorRef.current.focus();
          }
        }}
      >
        {/* ============ Normal Message Input ============ */}
          {editingMessage && (
            <ComposerNotice
              icon={<Pencil />}
              onDismiss={cancelEditing}
              dismissLabel={t.weldchat.messageInput.cancelEditing}
            >
              {t.weldchat.messageContextMenu.editMessage}
            </ComposerNotice>
          )}

            {/* Long reply chain → suggest continuing in a thread */}
            {showThreadSuggestion && (
              <ComposerNotice
                icon={<MessageSquare />}
                onDismiss={dismissThreadSuggestion}
                dismissLabel={t.weldchat.messageInput.dismissThreadSuggestion}
                actions={
                  <Button
                    type="button"
                    size="sm"
                    onClick={continueInThread}
                    className="h-6 shrink-0 rounded-md px-2 text-[12px]"
                  >
                    {t.weldchat.messageInput.createThread}
                  </Button>
                }
              >
                {t.weldchat.messageInput.threadSuggestion}
              </ComposerNotice>
            )}

            {/* Reply preview */}
            {replyTo && (
              <ComposerNotice
                icon={<CornerDownRight />}
                onDismiss={() => setReplyTo(null)}
                dismissLabel={t.weldchat.messageInput.cancelReply}
              >
                <p className="line-clamp-2">
                  &ldquo;{renderReplyPreview(replyTo.content, membersMap.current)}&rdquo;
                </p>
              </ComposerNotice>
            )}

            {/* Attachment previews */}
            {(attachments.length > 0 || isStripUploading) && (
              <div className="flex flex-wrap gap-2 mb-3 px-[10px]">
                {attachments.map((att, i) => (
                  <div key={att.id} className="relative group">
                    {isImageFile(att.fileName) && att.url ? (
                      <div className="relative">
                        <img
                          src={att.url}
                          alt={att.fileName}
                          className="h-20 w-20 rounded-lg border border-gray-200 dark:border-border object-contain bg-gray-50 dark:bg-secondary"
                        />
                        <Button
                          variant="ghost"
                          onClick={() => removeAttachment(i)}
                          className="absolute -top-1.5 -right-1.5 p-1 bg-gray-900 dark:bg-accent rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <X className="h-3 w-3 text-white" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 bg-gray-100 dark:bg-secondary rounded-lg px-3 py-2 text-sm">
                        <FileText className="h-4 w-4 text-gray-400 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-gray-700 dark:text-muted-foreground truncate max-w-[120px]">{att.fileName}</p>
                          <p className="text-xs text-muted-foreground">{formatFileSize(att.fileSize)}</p>
                        </div>
                        <Button
                          variant="ghost"
                          onClick={() => removeAttachment(i)}
                          className="p-0.5 hover:bg-gray-200 dark:hover:bg-accent rounded"
                        >
                          <X className="h-3.5 w-3.5 text-gray-400" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {isStripUploading && (
                  <output className="flex items-center gap-2 bg-gray-100 dark:bg-secondary rounded-lg px-3 py-2 text-sm text-gray-500 dark:text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin flex-shrink-0" />
                    {t.weldchat.messageInput.uploading}
                  </output>
                )}
              </div>
            )}

            {mergeComposer.threadPullRequestId && (
              <MergeAlsoPostToggle checked={mergeComposer.alsoPost} onCheckedChange={mergeComposer.setAlsoPost} />
            )}

            {/* ContentEditable input area */}
            <div className="relative">
              {mergeEnabled && mergeQuery !== null && (
                <MergeSharePicker query={mergeQuery} onPick={handleMergePick} onDismiss={() => setMergeQuery(null)} />
              )}

              {slashQuery !== null && (
                <SlashCommandPalette
                  mergeEnabled={mergeEnabled}
                  query={slashQuery}
                  onDismiss={() => setSlashQuery(null)}
                  onSelect={(cmd) => {
                    setContent(cmd);
                    setSlashQuery(null);
                    if (editorRef.current) {
                      editorRef.current.innerText = cmd;
                      editorRef.current.focus();
                      placeCaretAtEnd(editorRef.current);
                    }
                  }}
                />
              )}

              {mentionQuery !== null && slashQuery === null && (
                <div className="absolute bottom-full -left-[10px] -right-[10px] mb-6 z-50 [&>div]:static [&>div]:mb-0 [&>div]:rounded-xl">
                  <MentionAutocomplete
                    query={mentionQuery}
                    channelId={channelId}
                    agentsJoinOnSend={agentsJoinOnSend}
                    onSelect={handleMentionSelect}
                    onDismiss={() => setMentionQuery(null)}
                  />
                </div>
              )}

              {/* Formatting toolbar: compact 28px buttons. Its line runs into
                  the box's border (out past the box's 10px padding, in the
                  border's colour); the icons still line up with the text below
                  (14px row padding + 6px button inset = 10px + 10px). */}
              {showToolbar && (
                <div className="-mx-[10px] mb-1.5 flex items-center gap-0.5 border-b border-gray-200 px-[14px] pb-1.5 dark:border-border">
                  {[
                    [
                      { icon: Bold, command: 'bold', title: st('sweep.weldchat.messageInput.bold') },
                      { icon: Italic, command: 'italic', title: st('sweep.weldchat.messageInput.italic') },
                      { icon: Underline, command: 'underline', title: st('sweep.weldchat.messageInput.underline') },
                      { icon: Strikethrough, command: 'strikeThrough', title: st('sweep.weldchat.messageInput.strikethrough') },
                      { icon: Code, command: 'code', title: st('sweep.weldchat.messageInput.code') },
                    ],
                    [
                      { icon: List, command: 'insertUnorderedList', title: st('sweep.weldchat.messageInput.bulletList') },
                      { icon: ListOrdered, command: 'insertOrderedList', title: st('sweep.weldchat.messageInput.numberedList') },
                    ],
                  ].map((group, index) => (
                    <Fragment key={group[0].command}>
                      {index > 0 && <div className="mx-1 h-4 w-px bg-gray-200 dark:bg-border" />}
                      {group.map(({ icon: Icon, command, title }) => (
                        <Button
                          key={command}
                          variant="ghost"
                          size="icon"
                          onMouseDown={(e) => { e.preventDefault(); applyFormat(command); }}
                          aria-pressed={activeFormats.has(command)}
                          // Hovered and switched on look the same (as the row below's
                          // toggles do), so pointing at a format previews its "on".
                          className={cn(
                            composerIconButtonClass,
                            "size-7 rounded-md",
                            activeFormats.has(command) && "bg-gray-100 text-gray-700 dark:bg-accent dark:text-foreground"
                          )}
                          title={title}
                        >
                          <Icon className="size-4" />
                        </Button>
                      ))}
                    </Fragment>
                  ))}
                </div>
              )}

              <div
                ref={editorRef}
                contentEditable={!isVoiceRecording}
                data-testid="chat-composer"
                onInput={handleInput}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                data-placeholder={placeholder || t.weldchat.messageInput.placeholder}
                className={cn(composerFieldClass, isVoiceRecording && "pointer-events-none opacity-50")}
                role="textbox"
                aria-multiline="true"
                aria-label={placeholder || t.weldchat.messageInput.placeholder}
                tabIndex={isVoiceRecording ? -1 : 0}
              />
            </div>

            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileSelect}
              accept="image/*,.pdf,.doc,.docx,.txt,.xls,.xlsx"
            />

            {/* Bottom Actions */}
            <ComposerActions>
              {/* Left - Plus and Emoji */}
              <div className="flex items-center gap-0">
                {attachmentsEnabled && (
                <Button
                  variant="ghost"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isPending}
                  size="icon"
                  className={composerIconButtonClass}
                  title={t.weldchat.messageInput.addAttachment}
                >
                  <Plus className="h-[18px] w-[18px]" />
                </Button>
                )}
                <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      disabled={isPending}
                      size="icon"
                      className={cn(
                        composerIconButtonClass,
                        emojiPickerOpen && "bg-gray-100 text-gray-700 dark:bg-accent dark:text-foreground"
                      )}
                      title={t.weldchat.messageInput.emoji}
                    >
                      <Smile className="h-[18px] w-[18px]" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="top" sideOffset={8} className="w-[min(370px,calc(100vw-24px))] p-0">
                    <EmojiPicker onSelect={insertEmoji} />
                  </PopoverContent>
                </Popover>
                <Button
                  variant="ghost"
                  onClick={triggerMention}
                  disabled={isPending}
                  size="icon"
                  className={composerIconButtonClass}
                  title={t.weldchat.messageInput.mentionSomeone}
                >
                  <AtSign className="h-[18px] w-[18px]" />
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setShowToolbar(prev => !prev)}
                  disabled={isPending}
                  size="icon"
                  className={cn(
                    composerIconButtonClass,
                    showToolbar && "bg-gray-100 text-gray-700 dark:bg-accent dark:text-foreground"
                  )}
                  title={t.weldchat.messageInput.formatting}
                >
                  <Baseline className="h-[18px] w-[18px]" />
                </Button>
                {/* A poll is a chat message of its own: not where the text goes elsewhere, or before there is a chat. */}
                {!onSubmitOverride && (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => setPollDialogOpen(true)}
                      disabled={isPending}
                      size="icon"
                      className={composerIconButtonClass}
                      title={t.weldchat.poll.create}
                    >
                      <ListChecks className="h-[18px] w-[18px]" />
                    </Button>
                    <PollCreateDialog open={pollDialogOpen} onOpenChange={setPollDialogOpen} onCreate={handlePollCreate} />
                  </>
                )}
                {attachmentsEnabled && (
                <>
                <div className="relative">
                  <Button
                    variant="ghost"
                    onPointerDown={(e) => {
                      // Pre-warm on press — NOT on hover. Hovering is not
                      // intent to record, and a hover pre-warm turned the
                      // browser's microphone indicator on just from the
                      // cursor passing over this button.
                      if (e.button !== 0 || isPending || isVoiceRecording) return;
                      prewarmVoiceRecording();
                    }}
                    onClick={() => { if (!isVoiceRecording) startVoiceRecording(); }}
                    disabled={isPending || isVoiceRecording}
                    size="icon"
                    className={cn(
                      composerIconButtonClass,
                      isVoiceRecording && "bg-gray-100 text-gray-700 dark:bg-accent dark:text-foreground"
                    )}
                    title={t.weldchat.messageInput.recordVoiceClip}
                  >
                    <Mic className="h-[18px] w-[18px]" />
                  </Button>

                  {/* Voice recorder popup */}
                  {isVoiceRecording && (
                    <div className="absolute bottom-full left-0 mb-2 z-50">
                      <div className="bg-popover border border-border rounded-[16px] shadow-lg px-3 py-3 flex items-center gap-2 w-[min(320px,calc(100vw-32px))]">
                        {/* Cancel */}
                        <Button
                          variant="ghost"
                          onClick={cancelVoiceRecording}
                          disabled={voiceUploading}
                          className="p-[7px] text-muted-foreground hover:text-foreground hover:bg-gray-100 dark:hover:bg-accent rounded-[10px] transition-colors disabled:opacity-50 flex-shrink-0"
                          title={t.weldchat.messageInput.cancel}
                        >
                          <X className="h-4 w-4" />
                        </Button>

                        {/* Waveform */}
                        <div className="flex-1 flex items-center gap-2 overflow-hidden">
                          <div className="flex-1 flex items-center gap-[2px] h-8 overflow-hidden" style={{ willChange: 'contents' }}>
                            {WAVEFORM_SLOTS.map((slot) => (
                              <div
                                key={slot}
                                className="bg-blue-400 flex-shrink-0"
                                style={{ width: 1, height: `${Math.min(1, waveformBars[slot] ?? 0) * 100}%`, minHeight: 1 }}
                              />
                            ))}
                          </div>
                        </div>

                        {/* Timer */}
                        <span className="text-xs font-mono tabular-nums text-muted-foreground flex-shrink-0">
                          {formatDuration(voiceRecorder.duration)}
                        </span>

                        {/* Stop — shown immediately on click for instant
                            visual feedback. Gated on `voiceHasFinished` (a
                            local flag flipped only AFTER this session's
                            recorder reaches 'recorded') so any stale
                            voiceRecorder.state from a prior session can't
                            briefly render the Send button first. */}
                        {!voiceHasFinished && !voiceUploading && (
                          <Button
                            variant="ghost"
                            onClick={() => {
                              if (voiceRecorder.state === 'recording') {
                                voiceRecorder.stopRecording();
                              } else {
                                cancelVoiceRecording();
                              }
                            }}
                            className="w-7 h-7 flex items-center justify-center bg-red-500 hover:bg-red-600 text-white rounded-full transition-colors flex-shrink-0"
                            title={t.weldchat.messageInput.stopRecording}
                          >
                            <Square className="h-3 w-3 fill-current" />
                          </Button>
                        )}

                        {voiceHasFinished && !voiceUploading && (
                          <Button
                            variant="ghost"
                            onClick={sendVoiceRecording}
                            className="w-7 h-7 rounded-lg flex items-center justify-center bg-primary text-primary-foreground hover:bg-primary/90 transition-all flex-shrink-0"
                            title={t.weldchat.messageInput.sendVoiceClip}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="h-3.5 w-3.5 text-primary-foreground">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                            </svg>
                          </Button>
                        )}

                        {voiceUploading && (
                          <div className="w-7 h-7 rounded-full flex items-center justify-center bg-primary/50 flex-shrink-0">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-foreground" />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                </>
                )}
              </div>

              {/* Right - Send */}
              <div className="flex items-center gap-2">
                <ComposerSendButton
                  type="button"
                  onClick={handleSend}
                  canSend={canSend}
                  label={t.weldchat.messageInput.sendMessage}
                  data-testid="chat-send"
                />
              </div>
            </ComposerActions>
      </ComposerFrame>
    </div>
  );
}

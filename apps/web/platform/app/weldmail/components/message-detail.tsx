
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshSidebarBadges } from '@/hooks/use-sidebar-badges';
import { usePathname, useRouter } from '@/lib/router';
import { formatAiBody } from '@/app/weldmail/lib/format-ai-body';
import {
  Reply,
  ReplyAll,
  Forward,
  Star,
  Trash,
  Trash2,
  Archive,
  MoreVertical,
  ChevronDown,
  Tag,
  Loader2,
  AlertTriangle,
  Ban,
  MailX,
  Eye,
  Copy,
  ExternalLink,
  ListFilter,
  Flag,
  Inbox,
  X,
  Clock,
  CircleCheck,
  CircleX,
  CircleMinus,
  Pin,
  ChevronLeft,
  FileText,
  PenLine,
  BellOff,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { CloseDoneButtons } from '@weldsuite/ui/components/close-done-buttons';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor, getLabelColor as getListLabelColor } from '@/components/shared/conversation-list/utils';
import { Badge } from '@weldsuite/ui/components/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Calendar } from '@weldsuite/ui/components/calendar';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { cn } from '@/lib/utils';
import { joinRecipientList, parseRecipientList } from '@/app/weldmail/lib/recipient-list';
import { formatLocalized, formatMediumDateNow, formatShortDateNow } from '@/lib/i18n/date-locale';
import { format, isThisYear, isToday } from 'date-fns';
import { ComposeSurface } from '@/app/weldmail/components/compose-surface';
import { useMailGroups } from '@/hooks/queries/use-mail-group-queries';
import { fromAddressFor, groupToPreselect, resolveSendAsGroup, sendAsGroupsFor } from '@/app/weldmail/lib/send-as';
import type { ComposeAiOptions } from '@/app/weldmail/components/compose-ai-island';
import { withPendingInput } from '@/app/weldmail/components/compose-recipients';
import { toast } from 'sonner';
import { useCustomerPanelOptional } from '@/contexts/customer-panel-context';
import { useComposeSafe } from '@/contexts/compose-context';
import { useMailThreadListSafe } from '@/app/weldmail/contexts/mail-thread-list-context';
import { getNextThreadHref } from '@/app/weldmail/lib/next-thread';
import { folderHidesOnArchive } from '@/app/weldmail/lib/optimistic-thread-list';
import { mailApi } from '../lib/api-client';
import { currentMailHref } from '../lib/mail-urls';
import { MAIL_ACTION_EVENT, takeMailAction, type MailAction } from '../lib/mail-action';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { IsolatedHtmlContent } from './isolated-html-content';
import {
  MAX_EMAIL_SIZE_BYTES,
  mailUploadFailureText,
  emailSizeExceedsLimit,
  uploadMailAttachments,
} from '@/app/weldmail/lib/upload-attachments';
import {
  useArchiveThread,
  useTrashThread,
  useMarkThreadAsSpam,
  useBlockSender,
  useDeleteMailDraft,
  useGenerateAutoDraft,
  useGenerateAIReply,
  useGenerateEmailDraft,
  useMailAttachments,
  useMailAccounts,
  usePinThread,
  useToggleMailStar,
  useToggleMailImportant,
  useSnoozeEmail,
  useUnsnoozeEmail,
} from '@/hooks/queries/use-mail-queries';
import { useReportPhishing } from '@/hooks/queries/use-mail-security-queries';
import { useSenderUnsubscribe } from '../hooks/use-sender-unsubscribe';
import { MAIL_RULES_SETTINGS_HREF, writeRulePrefill } from '../lib/rule-prefill';
import { useMuteToggle } from '../hooks/use-mute-toggle';
import { MutedBadge } from './muted-badge';
import { useOpenAtMessage } from '../hooks/use-open-at-message';
import { UnsubscribeSenderButton } from './unsubscribe-sender-button';
import { isSystemLabel } from '../lib/label-config';
import { hasLabel, userLabelsOf, withLabel, withoutLabel } from '../lib/message-labels';
import { SNOOZE_PRESETS } from '../lib/snooze-presets';
import { buildComposeBodies } from '../lib/compose-body';
import { appendQuotedOriginal, quoteSender } from '../lib/reply-quote';
import {
  OPTIMISTIC_ID_PREFIX,
  addressListToEmails,
  addressToEmail,
  changedReplyRecipients,
  hasExtraReplyAllRecipients,
  newestStoredMessage,
  recipientsForReplyTo,
  resolveReplyTarget,
} from '../lib/reply-recipients';
import { findMailAccount, optimisticReplyFrom, replySender, senderColorKey } from '../lib/account-display';
import { ReplyAccountAvatar } from './mail-account-avatar';
import { useNotifySendError } from '../lib/use-notify-send-error';
import {
  applySignature,
  pickDefaultSignature,
  quoteWithSignature,
  replaceBodyKeepingSignature,
  signaturePositionIn,
  userWrittenText,
  type SignatureMode,
} from '../lib/signature';
import { useComposeSignature } from './compose-signature';
import { useDraftAutosave } from '../lib/use-draft-autosave';
import type { DraftFields } from '../lib/draft-autosave';
import type { ComposeFile } from '../lib/compose-file';
import { forwardRequest, type ForwardedOriginal } from '../lib/forwarded-original';
import { ForwardedOriginalNote } from './forwarded-original';
import { AttachmentChip, type AttachmentChipData } from './attachment-chip';
import { MailThreatBanner } from './mail-threat-banner';
import { ThreadSummary } from './thread-summary';
import { DraftAnswer, draftAnswerHtml } from './draft-answer';
import { FollowUpNotice } from './follow-up-notice';
import { useFollowUpAfterSend } from '../lib/use-follow-up-after-send';
import { useSaveMailAttachment } from './use-save-mail-attachment';
import type { Mail as MailTypes } from '@/lib/api/types/apps/mail.types';
import { CustomerDetailPanel } from './customer-detail-panel';
import { CalendarInviteCard } from './calendar-invite-card';
import { useCancelScheduledEmail } from './cancel-scheduled-dialog';
import { TaskDialog } from '@/app/weldcrm/task-dialog';
import { useI18n } from '@/lib/i18n/provider';
import { isFeatureAvailable } from '@/lib/edition';
import { useAiCreditsToast } from '@/hooks/use-ai-credits-toast';
import { copyText } from '@/lib/clipboard';
import { MailAiBadge } from '@/components/ai/mail-ai-badge';

type EmailMessage = MailTypes.Email;

// Extract email from "Name <email>" format or return the string if it's just an email
function extractEmail(sender: string): string {
  const match = /<([^<>]+)>/.exec(sender);
  if (match) return match[1];
  // Check if the string itself is an email
  if (sender.includes('@')) return sender;
  return '';
}

// Extract name from "Name <email>" format
function extractName(sender: string): string {
  const match = /^([^<]+)</.exec(sender);
  if (match) return match[1].trim();
  // If no angle brackets, check if it's just an email
  if (sender.includes('@')) {
    return sender.split('@')[0].split('.').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
  }
  return sender;
}

// `from` may be a plain "Name <email>" string (legacy) or a structured
// Mail.EmailAddress object (some app-api routes already return one); collapse
// down to the string extractName/extractEmail already expect.
function fromDisplayString(from: string | MailTypes.EmailAddress | undefined): string {
  if (!from) return '';
  if (typeof from === 'string') return from;
  return from.name ? `${from.name} <${from.email}>` : from.email;
}

// The sender's address of a message, as the header shows it.
function senderAddressOf(msg: EmailMessage): string {
  return msg.fromEmail || extractEmail(fromDisplayString(msg.from));
}

// The color the menu on the left gives a label: its own, else one picked from its name.
function getLabelColor(labelName: string, labelData?: Pick<MailTypes.Label, 'color'>): string {
  return getListLabelColor(labelName, labelData?.color ? { [labelName]: labelData.color } : undefined);
}

// Lazy gap between the "From:", "Sent:", "To:" and "Subject:" quote-header labels.
const QUOTE_HEADER_GAP = String.raw`[\s\S]{0,300}?`;
// Generic "From: ... Sent: ... To: ... Subject:" quote header, optionally preceded by tags/bold markup.
const GENERIC_QUOTE_HEADERS_RE = new RegExp(
  String.raw`(?:<[^>]*>\s*)*(?:<(?:b|strong)>)?\s*From\s*:\s*(?:<\/(?:b|strong)>)?${QUOTE_HEADER_GAP}\bSent\s*:${QUOTE_HEADER_GAP}\bTo\s*:${QUOTE_HEADER_GAP}\bSubject\s*:`,
  'i',
);

function parseMainContent(bodyHtml?: string, bodyText?: string): { main: string; quoted: string } {
  const content = bodyHtml || bodyText || '';
  if (!content) return { main: '', quoted: '' };

  // Gmail quote detection
  const gmailQuoteIndex = content.search(/<div[^>]*class="[^"]*gmail_quote[^"]*"/i);
  if (gmailQuoteIndex !== -1) {
    return {
      main: content.substring(0, gmailQuoteIndex).trim(),
      quoted: content.substring(gmailQuoteIndex).trim(),
    };
  }

  // Outlook-style: <hr> followed by From: header (any content between, generous limit)
  const outlookHrQuote = content.search(/<hr[^>]*>[\s\S]{0,500}?\bFrom\s*:/i);
  if (outlookHrQuote !== -1) {
    return {
      main: content.substring(0, outlookHrQuote).trim(),
      quoted: content.substring(outlookHrQuote).trim(),
    };
  }

  // Outlook blockquote style
  const outlookBlockquote = content.search(/<blockquote[^>]*>[\s\S]{0,200}?\bFrom\s*:/i);
  if (outlookBlockquote !== -1) {
    return {
      main: content.substring(0, outlookBlockquote).trim(),
      quoted: content.substring(outlookBlockquote).trim(),
    };
  }

  // Generic: "From:" + "Sent:" + "To:" + "Subject:" pattern in any HTML
  const genericQuoteHeaders = content.search(GENERIC_QUOTE_HEADERS_RE);
  if (genericQuoteHeaders !== -1) {
    return {
      main: content.substring(0, genericQuoteHeaders).trim(),
      quoted: content.substring(genericQuoteHeaders).trim(),
    };
  }

  // Plain text fallback: line starting with "From:" followed by "Sent:"
  if (!bodyHtml && bodyText) {
    const textQuote = content.search(/^From\s*:.*\nSent\s*:/im);
    if (textQuote !== -1) {
      return {
        main: content.substring(0, textQuote).trim(),
        quoted: content.substring(textQuote).trim(),
      };
    }
  }

  return { main: content, quoted: '' };
}

function ThreadMessageContent({ threadMsg }: Readonly<{ threadMsg: EmailMessage }>) {
  const { t } = useI18n();
  const [showQuoted, setShowQuoted] = useState(false);
  const { main, quoted } = parseMainContent(threadMsg.bodyHtml, threadMsg.bodyText);
  const isHtml = !!threadMsg.bodyHtml;

  let mainContent: React.ReactNode;
  if (main) {
    mainContent = isHtml ? (
      <IsolatedHtmlContent html={main} linkProtection={{ messageId: threadMsg.id }} />
    ) : (
      <div className="whitespace-pre-wrap wrap-anywhere">{main}</div>
    );
  } else if (threadMsg.bodyText) {
    mainContent = <div className="whitespace-pre-wrap wrap-anywhere">{threadMsg.bodyText}</div>;
  } else {
    mainContent = <div className="text-muted-foreground italic">{t.mail.messageDetail.noContent}</div>;
  }

  return (
    <div className="px-3 md:px-4 pb-5 pt-0 overflow-x-auto group/email">
      <MailThreatBanner threats={threadMsg.threats} className="mb-3" />
      <div className="text-sm text-foreground leading-relaxed">
        {mainContent}
        {quoted && (
          <>
            <Button
              variant="ghost"
              type="button"
              onClick={() => setShowQuoted(!showQuoted)}
              className={cn("mt-2 inline-flex items-center justify-center h-5 w-8 text-[10px] font-mono font-medium text-muted-foreground bg-muted border border-border rounded-md hover:bg-muted-foreground/20 transition-all", !showQuoted && "opacity-0 group-hover/email:opacity-100")}
              title={showQuoted ? t.mail.messageDetail.hideQuotedText : t.mail.messageDetail.showQuotedText}
            >
              ···
            </Button>
            {showQuoted && (
              <div className="mt-2">
                {isHtml ? (
                  <IsolatedHtmlContent html={quoted} linkProtection={{ messageId: threadMsg.id }} />
                ) : (
                  <div className="whitespace-pre-wrap wrap-anywhere">{quoted}</div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ScheduledBanner({ messageId, scheduledFor, accountId, folder }: Readonly<{
  messageId: string;
  scheduledFor: string | Date;
  accountId: string;
  folder: string;
}>) {
  const { t } = useI18n();
  const router = useRouter();
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [newDate, setNewDate] = useState<Date | undefined>(new Date(scheduledFor));
  const [newTime, setNewTime] = useState(() => format(new Date(scheduledFor), 'HH:mm'));
  // Cancelling asks first and puts the mail back in Drafts; the pane then closes.
  const cancelScheduled = useCancelScheduledEmail(() => router.push(`/weldmail/${accountId}/${folder}`));

  const handleReschedule = async () => {
    if (!newDate) return;
    setIsRescheduling(true);
    try {
      const scheduled = new Date(newDate);
      const [hours, minutes] = newTime.split(':').map(Number);
      scheduled.setHours(hours, minutes, 0, 0);

      if (scheduled <= new Date()) {
        toast.error(t.mail.messageDetail.scheduledTimeMustBeFuture);
        setIsRescheduling(false);
        return;
      }

      const result = await mailApi.scheduled.reschedule(messageId, scheduled);
      if (result.success) {
        toast.success(t.mail.messageDetail.rescheduled.replace('{date}', formatLocalized(scheduled, 'PPp')));
        window.dispatchEvent(new Event('mail:refresh'));
        setShowReschedule(false);
      } else {
        toast.error(result.error || t.mail.messageDetail.failedToReschedule);
      }
    } catch {
      toast.error(t.mail.messageDetail.failedToReschedule);
    } finally {
      setIsRescheduling(false);
    }
  };

  const scheduledDate = new Date(scheduledFor);
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() + 7);

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-blue-50 border-b border-blue-100 flex-shrink-0">
      <div className="flex items-center gap-2 text-sm text-blue-700">
        <Clock className="h-4 w-4" />
        <span className="font-medium">
          {t.mail.messageDetail.scheduledFor.replace('{date}', formatLocalized(scheduledDate, 'PPp'))}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Popover open={showReschedule} onOpenChange={setShowReschedule}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-xs">
              <PenLine className="h-3 w-3 mr-1" />
              {t.mail.messageDetail.reschedule}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-3" align="end">
            <div className="space-y-3">
              <Calendar
                mode="single"
                selected={newDate}
                onSelect={setNewDate}
                disabled={(date) =>
                  date < new Date(new Date().setHours(0, 0, 0, 0)) || date > maxDate
                }
              />
              <div className="flex items-center gap-2">
                <input aria-label={t.mail.a11y.sendTime}
                  type="time"
                  value={newTime}
                  onChange={(e) => setNewTime(e.target.value)}
                  className="flex-1 h-8 px-2 text-sm border border-border rounded-md bg-background"
                />
                <Button
                  size="sm"
                  className="h-8"
                  onClick={handleReschedule}
                  disabled={isRescheduling || !newDate}
                >
                  {isRescheduling ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    t.mail.messageDetail.save
                  )}
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
          onClick={() => cancelScheduled.requestCancel(accountId, messageId)}
        >
          <X className="h-3 w-3 mr-1" />
          {t.mail.messageDetail.cancel}
        </Button>
      </div>
      {cancelScheduled.dialog}
    </div>
  );
}

interface ThreadDraft {
  id: string;
  to: string[];
  subject: string;
  body: string;
  htmlBody: string;
  inReplyTo: string;
  updatedAt: string;
}

// "jane.doe@example.com" -> "Jane Doe"
function emailToDisplayName(email: string): string {
  return email.split('@')[0].split('.').map((p: string) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}

// The api-worker mail list / thread routes resolve sender avatars from the
// shared `contacts` table and project them onto `from.avatarUrl` for every
// message, so we just read them off the message object — no extra fetch.
function getSenderAvatarUrl(m: { from?: unknown }): string | undefined {
  if (typeof m.from === 'object' && m.from !== null) {
    const url = (m.from as { avatarUrl?: string | null }).avatarUrl;
    return url ?? undefined;
  }
  return undefined;
}

// `name` is the label as stored on the message (system labels are upper-case).
// Sent, Drafts and Scheduled are not offered: mail gets those by being sent,
// never by hand.
const SYSTEM_LABEL_ITEMS = [
  { name: 'INBOX', Icon: Inbox, labelKey: 'labelInbox' },
  { name: 'STARRED', Icon: Star, labelKey: 'labelStarred' },
  { name: 'IMPORTANT', Icon: Flag, labelKey: 'labelImportant' },
  { name: 'ARCHIVE', Icon: Archive, labelKey: 'labelArchive' },
  { name: 'SPAM', Icon: AlertTriangle, labelKey: 'labelSpam' },
  { name: 'TRASH', Icon: Trash, labelKey: 'labelTrash' },
] as const;

/** A label the user made, as opposed to a system folder's row in the label list. */
// The folder list a message view returns to: the unified view's own list, or
// the account's.
function mailListPath(isUnified: boolean, accountId: string, folder: string): string {
  return isUnified ? `/weldmail/unified/${folder}` : `/weldmail/${accountId}/${folder}`;
}

function isUserLabel(label: MailTypes.Label & { isSystem?: boolean | null }): boolean {
  return !label.isSystem && !isSystemLabel(label.name.toLowerCase());
}

function LabelsMenuContent({ messageLabels, availableLabels, isUpdatingLabels, onToggleLabel }: Readonly<{
  messageLabels: string[];
  availableLabels: MailTypes.Label[];
  isUpdatingLabels: boolean;
  onToggleLabel: (labelName: string) => void;
}>) {
  const { t } = useI18n();
  // The label list also carries a row per system folder; those are offered
  // once, above.
  const customLabels = availableLabels.filter((label) => isUserLabel(label));
  // Toggling a label keeps the menu open, so several can be set in one go.
  const keepOpen = (e: Event) => e.preventDefault();
  return (
    <>
      <DropdownMenuLabel>{t.mail.messageDetail.systemLabels}</DropdownMenuLabel>
      {SYSTEM_LABEL_ITEMS.map(({ name, Icon, labelKey }) => (
        <DropdownMenuCheckboxItem
          key={name}
          checked={hasLabel(messageLabels, name)}
          disabled={isUpdatingLabels}
          onCheckedChange={() => onToggleLabel(name)}
          onSelect={keepOpen}
        >
          <Icon className="text-muted-foreground" />
          {t.mail.messageDetail[labelKey]}
        </DropdownMenuCheckboxItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t.mail.messageDetail.customLabels}</DropdownMenuLabel>
      {customLabels.length === 0 ? (
        <DropdownMenuItem disabled>{t.mail.messageDetail.noCustomLabels}</DropdownMenuItem>
      ) : (
        customLabels.map((label) => (
          <DropdownMenuCheckboxItem
            key={label.name}
            checked={messageLabels.includes(label.name)}
            disabled={isUpdatingLabels}
            onCheckedChange={() => onToggleLabel(label.name)}
            onSelect={keepOpen}
          >
            <span aria-hidden className="flex size-4 items-center justify-center">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: getLabelColor(label.name, label) }} />
            </span>
            {label.name}
          </DropdownMenuCheckboxItem>
        ))
      )}
    </>
  );
}

function LabelBadge({ labelName, color, onRemove }: Readonly<{
  labelName: string;
  color: string;
  onRemove: (labelName: string) => void;
}>) {
  const { t } = useI18n();
  const removeLabel = t.mail.messageDetail.removeLabelNamed.replace('{label}', labelName);
  return (
    <span
      className="relative shrink-0 whitespace-nowrap px-2 py-0.5 rounded text-[12px] font-medium cursor-default group"
      style={{
        backgroundColor: `${color}15`,
        color: color,
      }}
    >
      {labelName}
      <Button
        variant="ghost"
        size="icon"
        onClick={(e) => { e.stopPropagation(); onRemove(labelName); }}
        aria-label={removeLabel}
        title={removeLabel}
        className="absolute -top-1.5 -right-1.5 size-4 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 rounded-full bg-background border border-border shadow-sm hover:bg-muted transition-opacity"
      >
        <X className="size-2.5 text-muted-foreground" />
      </Button>
    </span>
  );
}

function LabelBadges({ messageLabels: allLabels, availableLabels, onRemove }: Readonly<{
  messageLabels: string[];
  availableLabels: MailTypes.Label[];
  onRemove: (labelName: string) => void;
}>) {
  // Folder, star, pin and the other system labels show as icons and folders, not chips.
  const messageLabels = userLabelsOf(allLabels);
  if (messageLabels.length === 0) return null;
  const renderBadge = (labelName: string) => {
    const labelData = availableLabels.find((l) => l.name === labelName);
    return (
      <LabelBadge
        key={labelName}
        labelName={labelName}
        color={getLabelColor(labelName, labelData)}
        onRemove={onRemove}
      />
    );
  };

  return (
    <div className="hidden md:flex gap-1.5 ml-2 min-w-0 overflow-x-clip">
      {messageLabels.slice(0, 8).map((label) => renderBadge(label))}
      {messageLabels.length > 8 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" className="px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted rounded transition-colors">
              +{messageLabels.length - 8}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-2" align="start">
            <div className="flex flex-col gap-1.5">
              {messageLabels.slice(8).map((label) => renderBadge(label))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

// Removes every `<...>` run (leftmost, up to the first `>`), in a single linear pass.
function stripHtmlTags(html: string): string {
  let result = '';
  let pos = 0;
  while (pos < html.length) {
    const open = html.indexOf('<', pos);
    if (open === -1) break;
    const close = html.indexOf('>', open + 1);
    if (close === -1) break;
    result += html.slice(pos, open);
    pos = close + 1;
  }
  return result + html.slice(pos);
}

function draftPreviewText(html: string | undefined): string | undefined {
  return html ? stripHtmlTags(html).substring(0, 150) : undefined;
}

function DraftReplyCard({ draft, className, deleteButtonClassName, onOpen, onDelete }: Readonly<{
  draft: ThreadDraft;
  className: string;
  deleteButtonClassName: string;
  onOpen: () => void;
  onDelete: () => void;
}>) {
  const { t } = useI18n();
  return (
    <div className={className}>
      <button
        type="button"
        aria-label={t.mail.messageDetail.draft}
        onClick={onOpen}
        className="absolute inset-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      <div className="px-3 md:px-4 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-6 h-6 rounded-md flex items-center justify-center bg-orange-100 flex-shrink-0">
            <FileText className="h-3.5 w-3.5 text-orange-600" />
          </div>
          <div className="min-w-0 text-left flex items-center gap-2 flex-1">
            <Badge variant="secondary" className="text-xs px-1.5 py-0 bg-orange-100 text-orange-700 hover:bg-orange-100 flex-shrink-0">{t.mail.messageDetail.draft}</Badge>
            <span className="text-sm text-muted-foreground truncate">
              {draft.to.length > 0 ? `${t.mail.messageDetail.toPrefix}: ${draft.to.join(', ')}` : t.mail.messageDetail.noRecipients}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="text-xs text-muted-foreground">{formatLocalized(new Date(draft.updatedAt), 'MMM d, p')}</span>
          <Button
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className={cn(deleteButtonClassName, 'relative z-[1]')}
            title={t.mail.messageDetail.deleteDraft}
          >
            <Trash className="h-3.5 w-3.5 text-muted-foreground" />
          </Button>
        </div>
      </div>
      {(draft.body || draft.htmlBody) && (
        <div className="px-3 md:px-4 pb-3 pt-0">
          <div className="text-sm text-muted-foreground truncate">
            {draftPreviewText(draft.body) || draftPreviewText(draft.htmlBody)}
          </div>
        </div>
      )}
    </div>
  );
}

function SenderAvatar({ email, avatarUrl, sender, fallbackClassName }: Readonly<{
  email?: string | null;
  avatarUrl?: string;
  sender: string;
  fallbackClassName: string;
}>) {
  return (
    <MemberAvatar
      email={email}
      name={extractName(sender)}
      picture={avatarUrl}
      maxInitials={1}
      className="size-[28px] flex-shrink-0 rounded-[calc(32%+1px)]"
      fallbackClassName={fallbackClassName}
      fallbackStyle={{ backgroundColor: getAvatarColor(senderColorKey(sender)) }}
      alt={extractName(sender)}
    />
  );
}

/**
 * The earlier messages shown open: the unread ones, and the clicked message
 * (it is only among them when it isn't the newest).
 */
function initialExpandedIds(thread: EmailMessage[], clickedId: string): Set<string> {
  return new Set([...thread.filter((t) => !t.isRead).map((t) => t.id), clickedId]);
}

/**
 * When a message was sent, beside the sender: the time for today, otherwise
 * the day (and the year when it isn't this one).
 */
function MessageDate({ date }: Readonly<{ date: Date | undefined }>) {
  const value = date ?? new Date(0);
  // The time in the UI language's own clock, as the message list shows it.
  let label = formatLocalized(value, 'p');
  if (!isToday(value)) label = `${isThisYear(value) ? formatShortDateNow(value) : formatMediumDateNow(value)}, ${label}`;
  return (
    <span className="mr-1 whitespace-nowrap text-[12px] text-muted-foreground" title={formatLocalized(value, 'PPpp')}>
      {label}
    </span>
  );
}

/** "to me", "to Sanne Bakker, Tom": who a message went to, your own address as "me". */
function recipientsLine(
  msg: { to?: string[] | MailTypes.EmailAddress[]; cc?: string[] | MailTypes.EmailAddress[] },
  labels: { toWord: string; me: string },
  selfEmail: string | undefined,
): string {
  const self = selfEmail?.toLowerCase();
  const names = [...addressListToEmails(msg.to), ...addressListToEmails(msg.cc)]
    .filter(Boolean)
    .map((email) => (email.toLowerCase() === self ? labels.me : emailToDisplayName(email)));
  return names.length ? `${labels.toWord} ${names.join(', ')}` : '';
}

/** One SPF, DKIM or DMARC result, as the details popover shows it. */
function AuthResult({ name, status }: Readonly<{ name: string; status: string | null | undefined }>) {
  if (!status) return null;
  const passed = status === 'pass';
  const failed = status === 'fail' || status === 'softfail';
  let Icon = CircleMinus;
  if (passed) Icon = CircleCheck;
  else if (failed) Icon = CircleX;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <Icon
        aria-hidden="true"
        className={cn('size-3.5', passed && 'text-green-600 dark:text-green-500', failed && 'text-red-600 dark:text-red-500', !passed && !failed && 'text-muted-foreground')}
      />
      {name} {status}
    </span>
  );
}

/**
 * The arrow after "to me": the message's details, as Gmail's "show details"
 * lists them (from, reply-to, recipients, date, subject, and the sender
 * checks the server ran). The sender's address lives here rather than on the
 * header line.
 */
function MessageDetailsPopover({ msg, open, onOpenChange, onSelect, triggerClassName }: Readonly<{
  msg: EmailMessage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (email: string, name: string) => void;
  triggerClassName?: string;
}>) {
  const { t } = useI18n();
  const d = t.mail.messageDetail.details;
  const fromDisplay = fromDisplayString(msg.from);
  const fromEmail = msg.fromEmail || extractEmail(fromDisplay);
  const fromName = extractName(fromDisplay);
  const replyTo = msg.replyTo?.email && msg.replyTo.email.toLowerCase() !== fromEmail?.toLowerCase() ? msg.replyTo : null;
  const groups: Array<[label: string, emails: string[]]> = [
    [d.to, addressListToEmails(msg.to)],
    [d.cc, addressListToEmails(msg.cc)],
    [d.bcc, addressListToEmails(msg.bcc)],
  ];
  const hasAuth = Boolean(msg.spfStatus || msg.dkimStatus || msg.dmarcStatus);
  // Nothing vouches for the sender: no SPF, DKIM or DMARC pass.
  const unverified = hasAuth && ![msg.spfStatus, msg.dkimStatus, msg.dmarcStatus].includes('pass');

  const person = (email: string, name: string | undefined, key: string) => (
    <Button
      key={key}
      variant="link"
      type="button"
      onClick={() => onSelect(email, name || emailToDisplayName(email))}
      className="h-auto p-0 font-normal text-foreground text-left justify-start whitespace-normal break-all block max-w-full"
    >
      {name && name !== email ? (
        <>
          <span className="font-medium">{name}</span> <span className="text-muted-foreground">&lt;{email}&gt;</span>
        </>
      ) : (
        email
      )}
    </Button>
  );
  const row = (label: string, value: React.ReactNode) => (
    <>
      <dt className="text-right text-muted-foreground whitespace-nowrap">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </>
  );

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={d.show} title={d.show} className={cn('size-5 text-muted-foreground', triggerClassName)}>
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))] p-4" align="start">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px] leading-snug">
          {fromEmail && row(d.from, person(fromEmail, fromName, 'from'))}
          {replyTo && row(d.replyTo, person(replyTo.email, replyTo.name, 'reply-to'))}
          {groups.map(([label, emails]) =>
            emails.length > 0 ? (
              <React.Fragment key={label}>
                {row(label, <div className="space-y-0.5">{emails.map((email, i) => person(email, undefined, `${label}:${email}:${i}`))}</div>)}
              </React.Fragment>
            ) : null,
          )}
          {msg.date && row(d.date, formatLocalized(msg.date, 'PPp'))}
          {msg.subject && row(d.subject, msg.subject)}
          {hasAuth &&
            row(
              d.security,
              <div className="space-y-1">
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <AuthResult name="SPF" status={msg.spfStatus} />
                  <AuthResult name="DKIM" status={msg.dkimStatus} />
                  <AuthResult name="DMARC" status={msg.dmarcStatus} />
                </div>
                {unverified && (
                  <p className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400" data-testid="mail-sender-unverified">
                    <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                    {d.unverified}
                  </p>
                )}
              </div>,
            )}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function MessageBodyContent({ messageId, mainContent, isHtml, bodyHtml, bodyText }: Readonly<{
  messageId: string;
  mainContent: string;
  isHtml: boolean;
  bodyHtml?: string;
  bodyText?: string;
}>) {
  const { t } = useI18n();
  if (mainContent) {
    return isHtml ? (
      <IsolatedHtmlContent html={mainContent} linkProtection={{ messageId }} />
    ) : (
      <div className="whitespace-pre-wrap wrap-anywhere">{mainContent}</div>
    );
  }
  if (bodyHtml) return <IsolatedHtmlContent html={bodyHtml} linkProtection={{ messageId }} />;
  if (bodyText) return <div className="whitespace-pre-wrap wrap-anywhere">{bodyText}</div>;
  return <div className="text-muted-foreground italic">{t.mail.messageDetail.noContent}</div>;
}

function QuotedContent({ messageId, quotedContent, isHtml, showQuoted, onToggle }: Readonly<{
  messageId: string;
  quotedContent: string;
  isHtml: boolean;
  showQuoted: boolean;
  onToggle: () => void;
}>) {
  const { t } = useI18n();
  return (
    <>
      <Button
        variant="ghost"
        type="button"
        onClick={onToggle}
        className={cn("mt-2 inline-flex items-center justify-center h-5 w-8 text-[10px] font-mono font-medium text-muted-foreground bg-muted border border-border rounded-md hover:bg-muted-foreground/20 transition-all", !showQuoted && "opacity-0 group-hover/email:opacity-100")}
        title={showQuoted ? t.mail.messageDetail.hideQuotedText : t.mail.messageDetail.showQuotedText}
      >
        ···
      </Button>
      {showQuoted && (
        <div className="mt-2">
          {isHtml ? (
            <IsolatedHtmlContent html={quotedContent} linkProtection={{ messageId }} />
          ) : (
            <div className="whitespace-pre-wrap wrap-anywhere">{quotedContent}</div>
          )}
        </div>
      )}
    </>
  );
}

function AttachmentsSection({ hasLoadedAttachments, otherAttachments }: Readonly<{
  hasLoadedAttachments: boolean;
  otherAttachments: AttachmentChipData[];
}>) {
  const { t } = useI18n();
  const saveAttachment = useSaveMailAttachment();
  const download = (att: { id: string; fileName: string }) => saveAttachment(att.id, att.fileName);
  return (
    <div className="mt-4 md:mt-6 space-y-2">
      {hasLoadedAttachments ? (
        otherAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {otherAttachments.map((att) => (
              <AttachmentChip key={att.id} att={att} onDownload={download} />
            ))}
          </div>
        )
      ) : (
        <div className="text-sm text-muted-foreground">{t.mail.messageDetail.loadingAttachments}</div>
      )}
    </div>
  );
}

/**
 * An earlier message of the conversation, as in Gmail: collapsed it is one
 * row (avatar, sender, snippet, date, star); open it adds the sender's
 * address, who it went to, reply and more, and the body under the name.
 */
function ThreadMessageCard({
  threadMsg,
  isExpanded,
  isStarred,
  toLine,
  canReplyAll,
  onToggle,
  onToggleStar,
  onOpenContact,
  onReply,
  onReplyAll,
}: Readonly<{
  threadMsg: EmailMessage;
  isExpanded: boolean;
  isStarred: boolean;
  toLine: string;
  canReplyAll: boolean;
  onToggle: () => void;
  onToggleStar: () => void;
  onOpenContact: (email: string, name: string) => void;
  onReply: () => void;
  onReplyAll: () => void;
}>) {
  const { t } = useI18n();
  const sender = fromDisplayString(threadMsg.from);
  const senderEmail = threadMsg.fromEmail || extractEmail(sender);
  const starLabel = isStarred ? t.mail.messageDetail.removeStar : t.mail.messageDetail.addStar;
  const [recipientsOpen, setRecipientsOpen] = useState(false);
  // Date and star, plus reply and more once open, at the end of the row.
  const controls = (
    <div className="relative z-[1] flex items-center flex-shrink-0">
      <MessageDate date={threadMsg.date} />
      <Button variant="ghost" size="icon" type="button" onClick={onToggleStar} aria-label={starLabel} title={starLabel} className="size-7 text-muted-foreground">
        <Star className={cn('size-4', isStarred && 'text-yellow-500 fill-yellow-500')} />
      </Button>
      {isExpanded && (
        <>
          <Button variant="ghost" size="icon" type="button" onClick={onReply} aria-label={t.mail.compose.reply} title={t.mail.compose.reply} className="size-7 text-muted-foreground">
            <Reply className="size-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" type="button" aria-label={t.mail.messageDetail.moreActions} title={t.mail.messageDetail.moreActions} className="size-7 text-muted-foreground">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={onReply}>
                <Reply /> {t.mail.compose.reply}
              </DropdownMenuItem>
              {canReplyAll && (
                <DropdownMenuItem onClick={onReplyAll}>
                  <ReplyAll /> {t.mail.compose.replyAll}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => toast.success(t.mail.messageDetail.forwardComingSoon)}>
                <Forward /> {t.mail.compose.forward}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
  return (
    <div className="border-b border-border" data-thread-message={threadMsg.id}>
      <div className={cn('relative flex items-center gap-3 px-3 md:px-4', isExpanded ? 'py-4' : 'py-3')}>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={sender}
          onClick={onToggle}
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
        <SenderAvatar
          email={senderEmail}
          avatarUrl={getSenderAvatarUrl(threadMsg)}
          sender={sender}
          fallbackClassName="text-white text-sm font-medium"
        />
        {/* Collapsed, a message is one line (Gmail): the name in a fixed
            column, so the previews line up, then as much preview as fits. */}
        <div className={cn('min-w-0 flex-1 pointer-events-none', !isExpanded && 'flex items-center gap-3')}>
          {/* The name column gives way only once the preview is gone (a narrow pane). */}
          <div className={cn('flex min-w-0', !isExpanded && 'w-[120px]')}>
            <Button
              variant="link"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenContact(senderEmail, extractName(sender));
              }}
              className="pointer-events-auto relative z-[1] h-auto p-0 text-[14px] leading-[18px] font-semibold text-foreground min-w-0 shrink justify-start"
              title={t.mail.messageDetail.viewContactDetails}
            >
              <span className="truncate">{extractName(sender)}</span>
            </Button>
          </div>
          {isExpanded ? (
            <div className="flex items-center gap-0.5 min-w-0 text-[12px] leading-4 text-muted-foreground">
              <span className="truncate">{toLine}</span>
              <MessageDetailsPopover
                msg={threadMsg}
                open={recipientsOpen}
                onOpenChange={setRecipientsOpen}
                onSelect={(email, name) => {
                  setRecipientsOpen(false);
                  onOpenContact(email, name);
                }}
                triggerClassName="pointer-events-auto relative z-[1] -my-0.5"
              />
            </div>
          ) : (
            <div className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{threadMsg.preview}</div>
          )}
        </div>
        {controls}
      </div>
      {isExpanded && (
        <ThreadMessageContent threadMsg={threadMsg} />
      )}
    </div>
  );
}

function InlineAiBar({
  isAgentInline,
  inputRef,
  prompt,
  placeholder,
  isGenerating,
  onPromptChange,
  onEnter,
  onCreate,
  onEscape,
  onCancel,
  onInsert,
}: Readonly<{
  isAgentInline: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  prompt: string;
  placeholder: string;
  isGenerating: boolean;
  onPromptChange: (value: string) => void;
  onEnter: () => void;
  onCreate: () => void;
  onEscape: () => void;
  onCancel: () => void;
  onInsert: () => void;
}>) {
  const { t } = useI18n();
  return (
    <div className={cn("flex items-center gap-2 px-3 py-3", isAgentInline && "border-t border-border/50")}>
      <PenLine className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
      <textarea aria-label={placeholder}
        ref={inputRef}
        value={prompt}
        onChange={(e) => {
          onPromptChange(e.target.value);
          e.target.style.height = 'auto';
          e.target.style.height = e.target.scrollHeight + 'px';
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            onEnter();
          }
          if (e.key === 'Escape') onEscape();
        }}
        placeholder={placeholder}
        className="flex-1 text-sm outline-none bg-transparent placeholder-muted-foreground/60 resize-none overflow-hidden min-h-[24px] mt-[3px] ml-[3px]"
        rows={1}
      />
      <MailAiBadge className="flex-shrink-0" />
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t.mail.messageDetail.cancelButton}
        </Button>
        {prompt.trim() ? (
          <Button
            size="sm"
            onClick={onCreate}
            disabled={isGenerating}
          >
            {isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : t.mail.messageDetail.createButton}
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={onInsert}
          >
            {t.mail.messageDetail.insertButton}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The desktop header's close/done pair. Embedded outside WeldMail (`onClose`),
 * close is a back arrow to the embedding view; in WeldMail it closes the message.
 */
function MessageCloseDoneButtons({
  onClose,
  onDone,
  labels,
}: Readonly<{ onClose?: () => void; onDone: () => void; labels: { back: string; close: string; done: string } }>) {
  return (
    <CloseDoneButtons
      className="hidden md:flex"
      onClose={onClose ?? (() => window.history.back())}
      back={Boolean(onClose)}
      closeLabel={onClose ? labels.back : labels.close}
      onDone={onDone}
      doneLabel={labels.done}
    />
  );
}

interface MessageDetailProps {
  message: EmailMessage;
  thread?: EmailMessage[];
  accountId: string;
  folder: string;
  availableLabels?: MailTypes.Label[];
  onLabelsChange?: (labels: string[]) => void;
  threadId?: string | null;
  drafts?: ThreadDraft[];
  /**
   * Embedded outside WeldMail (e.g. a CRM panel tab): closing the message, and
   * archiving or deleting it, calls this instead of navigating to the mailbox list.
   */
  onClose?: () => void;
}

/** The reply box's signature mode, and the session that re-arms it for each mail it opens for. */
const BLANK_DRAFT: DraftFields = { subject: '', to: [], cc: [], bcc: [], body: '', htmlBody: '' };

type ReplyMode = 'reply' | 'replyAll' | 'forward';

function replyModeOf(isForwarding: boolean, isReplyingAll: boolean): ReplyMode {
  if (isForwarding) return 'forward';
  return isReplyingAll ? 'replyAll' : 'reply';
}

/** What the reply box forwards; nothing when it answers. */
function forwardIn(mode: ReplyMode, original: ForwardedOriginal): ForwardedOriginal | null {
  return mode === 'forward' ? original : null;
}

const MAIL_ACTION_MODES: Record<MailAction, ReplyMode> = {
  reply: 'reply',
  replyAll: 'replyAll',
  forward: 'forward',
  forwardAttachment: 'forward',
};

/** The reply box, for what runs outside a render. */
interface ReplyBoxHandle {
  report: () => void;
  open: (target: EmailMessage, mode: ReplyMode, asAttachment?: boolean) => void;
  /** Keeps what is written to another message as a draft; resolves to whether the box can be used. */
  keep: (targetId: string) => Promise<boolean>;
}

/** "Re: " or "Fwd: " in front of a subject that doesn't have it yet. */
function withSubjectPrefix(subject: string, forwarding: boolean): string {
  if (forwarding) return /^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`; // i18n-ignore: reply and forward prefixes are mail convention
  return /^re:/i.test(subject) ? subject : `Re: ${subject}`; // i18n-ignore: reply and forward prefixes are mail convention
}

function inlineSignature(isReplying: boolean, isForwarding: boolean, round: number, messageId: string | null) {
  let mode: SignatureMode | null = null;
  if (isForwarding) mode = 'forward';
  else if (isReplying) mode = 'reply';
  return { mode, session: mode ? `${round}:${mode}:${messageId}` : null };
}

/** A star / important flag: its column, or its system label. */
function isFlagged(column: boolean | null | undefined, labels: string[] | null | undefined, label: string): boolean {
  return Boolean(column) || hasLabel(labels, label);
}

/** The toolbar and menu wording that follows the message's state. */
function messageActionLabels(
  md: ReturnType<typeof useI18n>['t']['mail']['messageDetail'],
  state: Readonly<{ isStarred: boolean; isPinned: boolean; isImportant: boolean; inThread: boolean }>,
) {
  return {
    star: state.isStarred ? md.removeStar : md.addStar,
    pin: state.isPinned ? md.unpin : md.pin,
    archive: state.inThread ? md.archiveConversation : md.archivedSingle,
    remove: state.inThread ? md.deleteConversation : md.movedSingleToTrash,
    important: state.isImportant ? md.markAsNotImportant : md.markAsImportant,
  };
}

export function MessageDetail({ message, thread = [], accountId, folder, availableLabels = [], onLabelsChange, threadId, drafts = [], onClose }: Readonly<MessageDetailProps>) {
  const { t, plural } = useI18n();
  const notifySendError = useNotifySendError();
  const router = useRouter();
  const pathname = usePathname();
  const archiveThreadMutation = useArchiveThread();
  const toggleStarMutation = useToggleMailStar();
  const toggleImportantMutation = useToggleMailImportant();
  const queryClient = useQueryClient();
  const snoozeMutation = useSnoozeEmail();
  const unsnoozeMutation = useUnsnoozeEmail();
  const pinThreadMutation = usePinThread();
  const trashThreadMutation = useTrashThread();
  const markThreadAsSpamMutation = useMarkThreadAsSpam();
  const blockSenderMutation = useBlockSender();
  const reportPhishingMutation = useReportPhishing();
  const deleteDraftMutation = useDeleteMailDraft();
  const generateAutoDraftMutation = useGenerateAutoDraft();
  const generateAIReplyMutation = useGenerateAIReply();
  const handleAiCreditsError = useAiCreditsToast();
  const generateEmailDraftMutation = useGenerateEmailDraft();
  const { getClient } = useAppApiClient();
  const [isReplying, setIsReplying] = useState(false);
  const [isReplyingAll, setIsReplyingAll] = useState(false);
  const [isForwarding, setIsForwarding] = useState(false);
  // Forward the original as an .eml file instead of quoting it.
  const [forwardAsAttachment, setForwardAsAttachment] = useState(false);
  // Original attachments the sender removed from the forward.
  const [excludedForwardAttachmentIds, setExcludedForwardAttachmentIds] = useState<string[]>([]);
  const [replyToMessageId, setReplyToMessageId] = useState<string | null>(null);
  const [composeData, setComposeData] = useState({ to: '', subject: '', body: '' });
  const [attachedFiles, setAttachedFiles] = useState<ComposeFile[]>([]);
  const editorRef = useRef<HTMLDivElement>(null);
  const replyBoxRef = useRef<ReplyBoxHandle | null>(null);
  // Counts reply boxes opened, so reopening one on the same message gets its signature again.
  const [composeRound, setComposeRound] = useState(0);
  const inline = inlineSignature(isReplying, isForwarding, composeRound, replyToMessageId);
  // Puts the default signature in a newly opened reply / forward.
  const replySignatures = useComposeSignature({ editorRef, accountId, autoInsert: inline.mode, session: inline.session }).signatures;
  // The Reply / Forward row stays at the bottom of the pane while the thread
  // scrolls under it (Gmail), and gets a top border only while it floats there.
  const showActionBar = !((isReplying || isForwarding) && replyToMessageId);
  const [actionBarFloating, setActionBarFloating] = useState(false);
  // A callback ref, so the watch follows whichever bar element is mounted
  // (opening a thread from the list can replace it without a re-run of an effect).
  const actionBarRef = useCallback((bar: HTMLDivElement | null) => {
    if (!bar) return;
    // The bar sits 1px past the bottom edge while stuck, so it is never fully in view then.
    const observer = new IntersectionObserver(
      ([entry]) => setActionBarFloating(entry.intersectionRatio < 1),
      { root: bar.parentElement, threshold: [1] },
    );
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  const [messageLabels, setMessageLabels] = useState<string[]>(message.labels || []);
  // The labels follow the message when it is refetched (a thread action, a
  // change made elsewhere); local edits in between bridge the gap.
  const serverLabelsKey = (message.labels ?? []).join('|');
  useEffect(() => {
    setMessageLabels(message.labels ?? []);
    // The key carries the content; the array identity changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.id, serverLabelsKey]);
  const [isUpdatingLabels, setIsUpdatingLabels] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [localThread, setLocalThread] = useState<EmailMessage[]>(thread);
  // Earlier messages start collapsed to one line, except unread ones (as in
  // Gmail) and the one that was clicked, when that isn't the newest.
  const [expandedThreadIds, setExpandedThreadIds] = useState<Set<string>>(() => initialExpandedIds(thread, message.id));
  // The conversation opens on the clicked message, not the top of the thread.
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  useOpenAtMessage(scrollAreaRef, message.id);
  // Stars set on earlier messages before the server confirms them.
  const [threadStarOverrides, setThreadStarOverrides] = useState<Record<string, boolean>>({});
  const [showAllRecipients, setShowAllRecipients] = useState(false);
  const [userLabels, setUserLabels] = useState<{ id: string; name: string; color?: string | null }[]>([]);
  const [showAddTaskDialog, setShowAddTaskDialog] = useState(false);

  // AI state
  const [isAutoGenerating, setIsAutoGenerating] = useState(false);
  const [isAutoDraft, setIsAutoDraft] = useState(false);
  const [isAgentInline, setIsAgentInline] = useState(false);
  const [inlineAiPrompt, setInlineAiPrompt] = useState('');
  const [isInlineAiGenerating, setIsInlineAiGenerating] = useState(false);
  const inlineAiInputRef = useRef<HTMLTextAreaElement>(null);

  // Customer panel context. Only WeldMail's layout provides it; embedded
  // elsewhere there is no contact side panel to open.
  const customerPanel = useCustomerPanelOptional();

  // Compose context for floating panel
  const composeContext = useComposeSafe();
  const threadList = useMailThreadListSafe();

  // Close the detail pane and stay in the current mailbox (unified or
  // per-account). Never jump to the conversation's own account inbox —
  // that would yank the user out of the unified view.
  const isUnifiedView = threadList?.isUnified ?? pathname.startsWith('/weldmail/unified/');
  const listPath = mailListPath(isUnifiedView, accountId, folder);
  const handleBackToList = () => {
    if (onClose) {
      onClose();
      return;
    }
    router.push(listPath);
  };

  // Sync local thread with prop
  useEffect(() => {
    setLocalThread(thread);
    setExpandedThreadIds(initialExpandedIds(thread, message.id));
  }, [thread, message.id]);

  // Fetch user labels on mount
  useEffect(() => {
    const fetchLabels = async () => {
      try {
        const result = await mailApi.labels.list(accountId);
        if (result.success && result.data) {
          // The legacy `Mail.Label` client type predates `isSystem`; the
          // `/mail-labels` route actually returns it (see `MailLabelRow`).
          const labels = result.data as Array<MailTypes.Label & { isSystem?: boolean | null }>;
          setUserLabels(
            labels
              .filter((l) => !l.isSystem && !isSystemLabel(l.name.toLowerCase()))
              .map((l) => ({ id: l.id ?? '', name: l.name, color: l.color }))
          );
        }
      } catch {
        // Silently fail - labels just won't be available
      }
    };
    void fetchLabels();
  }, [accountId]);

  // What the newest card's buttons and menu act on: the message that card shows,
  // which is not always the one that was opened. A reply sent a moment ago has
  // no server id yet; the newest stored message stands in for it.
  const cardMessage = useMemo(() => newestStoredMessage([message, ...thread]) ?? message, [message, thread]);

  // Star and pin are server state: the STARRED / PINNED system labels (the
  // star also has its `isStarred` column). The override only bridges the
  // moment between the click and the refetch.
  const serverStarred = isFlagged(cardMessage.isStarred, cardMessage.labels, 'STARRED');
  const serverPinned = [message, ...thread].some((m) => hasLabel(m.labels, 'PINNED'));
  const [starOverride, setStarOverride] = useState<boolean | null>(null);
  const [pinOverride, setPinOverride] = useState<boolean | null>(null);
  useEffect(() => setStarOverride(null), [cardMessage.id, serverStarred]);
  useEffect(() => setPinOverride(null), [message.id, serverPinned]);
  const isStarred = starOverride ?? serverStarred;
  const isPinned = pinOverride ?? serverPinned;

  // Important works like the star: the IMPORTANT label plus the `isImportant` column.
  const serverImportant = isFlagged(cardMessage.isImportant, cardMessage.labels, 'IMPORTANT');
  const [importantOverride, setImportantOverride] = useState<boolean | null>(null);
  useEffect(() => setImportantOverride(null), [cardMessage.id, serverImportant]);
  const isImportant = importantOverride ?? serverImportant;
  const actionLabels = messageActionLabels(t.mail.messageDetail, { isStarred, isPinned, isImportant, inThread: Boolean(threadId) });

  const { isMuted, toggleMute, menuLabel: muteMenuLabel } = useMuteToggle({
    accountId,
    messageId: message.id,
    threadId,
    serverMuted: [message, ...thread].some((m) => hasLabel(m.labels, 'muted')),
  });

  // Snoozed mail carries the SNOOZED label until it wakes or is unsnoozed.
  const snoozedMessageIds = [message, ...thread]
    .filter((m) => hasLabel(m.labels, 'SNOOZED'))
    .map((m) => m.id);
  const isSnoozed = snoozedMessageIds.length > 0;

  const handleTogglePin = () => {
    const next = !isPinned;
    setPinOverride(next);
    const onError = () => {
      setPinOverride(null);
      toast.error(t.mail.messageDetail.failedToUpdateLabels);
    };
    const onSuccess = () =>
      toast.success(next ? t.mail.messageDetail.emailPinned : t.mail.messageDetail.emailUnpinned);
    if (threadId) {
      pinThreadMutation.mutate({ accountId, threadId, on: next }, { onSuccess, onError });
      return;
    }
    const request = next
      ? mailApi.messages.addLabel(accountId, message.id, 'PINNED')
      : mailApi.messages.removeLabel(accountId, message.id, 'PINNED');
    request.then((result) => (result.success ? onSuccess() : onError())).catch(onError);
  };

  // Compute the newest message (shown at top) and older messages (shown in thread)
  const { newestMessage, olderMessages } = useMemo(() => {
    const allMessages = [message, ...localThread];
    allMessages.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
    return {
      newestMessage: allMessages[0],
      olderMessages: allMessages.slice(1),
    };
  }, [message, localThread]);

  // The header's sender as a mailing list this mailbox can unsubscribe from.
  const senderUnsubscribe = useSenderUnsubscribe(accountId, senderAddressOf(newestMessage));

  // The mailbox a reply goes out from. Its address is excluded from reply-all
  // recipients; its avatar sits beside the reply box.
  const { data: accountsData } = useMailAccounts();
  const sendingAccount = useMemo(() => findMailAccount(accountsData?.data, accountId), [accountsData, accountId]);
  const accountEmail = sendingAccount?.email;

  // Every reply is addressed from the stored message it will actually answer
  // (`resolveReplyTarget`): a reply sent a moment ago is only an optimistic
  // placeholder until the thread refetches, and the server answers the newest
  // stored message in its place. The To field must show what gets sent.
  const allThreadMessages = useMemo(() => [message, ...localThread], [message, localThread]);
  // Without the optimistic replies: what the server has to summarise.
  const storedMessages = useMemo(() => [message, ...thread], [message, thread]);
  const replyRecipientsFor = (picked: EmailMessage, all: boolean) =>
    recipientsForReplyTo(allThreadMessages, picked, newestMessage, { all, selfEmail: accountEmail });
  const replyTargetFor = (picked: EmailMessage) =>
    resolveReplyTarget(allThreadMessages, picked.id, newestMessage);
  const canReplyAll = hasExtraReplyAllRecipients(replyTargetFor(newestMessage), accountEmail);

  // Sending as a group: a reply to (or forward of) mail that came in through a group
  // address the mailbox may send as goes out as that group, until the sender picks
  // otherwise (`null` = the mailbox itself).
  const { data: groupsData } = useMailGroups();
  const sendAsGroups = sendAsGroupsFor(groupsData?.data, accountId);
  const [fromChoice, setFromChoice] = useState<string | null | undefined>(undefined);
  // The message the open box belongs to: what a reply answers, a forward sends on.
  const answeredMessage = resolveReplyTarget(allThreadMessages, replyToMessageId, newestMessage);
  const composeFromAddress =
    fromChoice === undefined ? (groupToPreselect(groupsData?.data, accountId, [answeredMessage])?.email ?? null) : fromChoice;
  // Only a group this mailbox may really send as goes on the request.
  const sendAsAddress = fromAddressFor(groupsData?.data, accountId, accountEmail, composeFromAddress);
  // Who the reply goes out as, for its avatar and the reply shown before the
  // server's copy arrives: the group, else the mailbox.
  const replyFrom = replySender(sendingAccount, resolveSendAsGroup(groupsData?.data, accountId, sendAsAddress));

  // Fetch attachments for the newest message
  const { data: attachmentsData } = useMailAttachments(
    newestMessage?.id || '',
    !!newestMessage?.hasAttachments,
  );
  const attachments = attachmentsData?.data || [];

  // Calendar invites (.ics) get a dedicated "Add to Weld Calendar" card; the
  // remaining attachments render as the usual download chips.
  const isIcsAttachment = (att: { contentType?: string | null; fileName?: string | null }) =>
    (att.contentType || '').toLowerCase().includes('text/calendar') ||
    (att.fileName || '').toLowerCase().endsWith('.ics');
  // A single invite frequently arrives as two MIME parts — an inline
  // `text/calendar` body part AND a named `invite.ics` attachment (Gmail and
  // Outlook both do this) — which would otherwise render two identical cards.
  // The two parts carry byte-identical payloads, so collapse by content size;
  // genuinely different invites differ in size.
  const calendarInvites = (() => {
    const ics = attachments.filter((att) => isIcsAttachment(att));
    const seenSizes = new Set<number>();
    return ics.filter((att) => {
      const size = att.size;
      if (typeof size !== 'number') return true;
      if (seenSizes.has(size)) return false;
      seenSizes.add(size);
      return true;
    });
  })();
  const otherAttachments = attachments.filter((att) => !isIcsAttachment(att));

  const { main: mainContent, quoted: quotedContent } = parseMainContent(newestMessage.bodyHtml, newestMessage.bodyText);
  const isHtml = !!newestMessage.bodyHtml;
  const [showQuoted, setShowQuoted] = useState(false);
  // Gmail-style: Check labels array instead of folder
  // System labels are stored upper-case; compare without regard to casing.
  const isInTrashFolder = hasLabel(messageLabels, 'TRASH') || folder?.toLowerCase() === 'trash';
  const isInSpamFolder = hasLabel(messageLabels, 'SPAM') || folder?.toLowerCase() === 'spam';

  const toggleThreadExpanded = (id: string) => {
    setExpandedThreadIds((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id);
      else newSet.add(id);
      return newSet;
    });
  };

  const addOptimisticMessage = (body: string, to: string[], html?: string) => {
    const optimisticMsg: EmailMessage = {
      id: `${OPTIMISTIC_ID_PREFIX}${Date.now()}`,
      messageId: '',
      subject: message.subject,
      // We sent it, so it is from this mailbox or the group it went out as (not
      // whoever the last mail went to), named as the server's copy will be: the
      // same name and avatar.
      from: optimisticReplyFrom(replyFrom, newestMessage.to?.[0]),
      fromEmail: replyFrom?.email || addressToEmail(newestMessage.to?.[0]),
      to,
      cc: [],
      bcc: [],
      bodyText: body,
      // Prefer the exact HTML that was sent to the server so the optimistic
      // render matches the reloaded (server) version. Falling back to a naive
      // newline->`<br>` conversion loses whitespace/line breaks, which is why
      // sent replies briefly appeared with their spacing collapsed until reload.
      bodyHtml: html || body.replaceAll('\n', '<br>'),
      preview: body.substring(0, 100),
      date: new Date(),
      isRead: true,
      isStarred: false,
      isImportant: false,
      isDraft: false,
      isSpam: false,
      isDeleted: false,
      hasAttachments: false,
      size: body.length,
      labels: ['SENT'],
      folder: 'Sent',
    };
    setLocalThread(prev => [...prev, optimisticMsg]);
    // The current newestMessage will move to olderMessages, expand it
    setExpandedThreadIds(prev => new Set([...prev, newestMessage.id]));
  };

  // The reply box's To row shows the addresses as chips (like compose); what
  // is still typed is kept apart and added when forwarding.
  const [replyToInput, setReplyToInput] = useState('');
  const [followUpDays, setFollowUpDays] = useState<number | null>(null);
  const followUpAfterSend = useFollowUpAfterSend();
  const replyToList = useMemo(() => parseRecipientList(composeData.to), [composeData.to]);
  const setReplyToList: React.Dispatch<React.SetStateAction<string[]>> = (action) =>
    setComposeData((prev) => {
      const next = typeof action === 'function' ? action(parseRecipientList(prev.to)) : action;
      return { ...prev, to: joinRecipientList(next) };
    });

  const resetCompose = () => {
    setReplyToInput('');
    setFollowUpDays(null);
    setIsReplying(false);
    setIsReplyingAll(false);
    setIsForwarding(false);
    setForwardAsAttachment(false);
    setExcludedForwardAttachmentIds([]);
    setReplyToMessageId(null);
    setComposeData({ to: '', subject: '', body: '' });
    setFromChoice(undefined);
    setAttachedFiles([]);
    setComposeRound((round) => round + 1);
    replyDraftStartedRef.current = false;
    if (editorRef.current) editorRef.current.innerHTML = '';
  };

  // The reply box saves a draft like a new mail does, from the first thing
  // written in it. Just opening the box makes no draft.
  const replyDraft = useDraftAutosave({ accountId, takesHandoff: false });
  const replyDraftStartedRef = useRef(false);
  const [replyHasContent, setReplyHasContent] = useState(false);
  const isKeepingReplyRef = useRef(false);
  const isReplyBoxOpen = (isReplying || isForwarding) && replyToMessageId !== null;
  const replyMode = replyModeOf(isForwarding, isReplyingAll);
  const composeForward = forwardIn(replyMode, {
    messageId: answeredMessage.id,
    asAttachment: forwardAsAttachment,
    excludedAttachmentIds: excludedForwardAttachmentIds,
  });
  // The draft of the open box is the box itself, so it has no card next to it.
  const draftReplies = drafts.filter((d) => !isReplyBoxOpen || d.id !== replyDraft.draftId);

  const replyDraftFields = (): DraftFields => {
    const html = editorRef.current?.innerHTML || '';
    return {
      subject: composeData.subject || message.subject,
      to: withPendingInput(parseRecipientList(composeData.to), replyToInput),
      cc: [],
      bcc: [],
      ...buildComposeBodies(html),
      inReplyTo: answeredMessage.messageId || undefined,
      fromAddress: sendAsAddress ?? null,
      attachments: attachedFiles,
      forward: composeForward,
      contentText: userWrittenText(html),
    };
  };

  // Reports the box to the autosave. Resolves to whether it holds something to
  // keep: text, files, or the people a forward goes to (a reply's are filled in).
  const reportReplyDraft = (): boolean => {
    if (!isReplyBoxOpen) {
      setReplyHasContent(false);
      return false;
    }
    const fields = replyDraftFields();
    const hasContent = Boolean(
      fields.contentText?.trim() || attachedFiles.length > 0 || (isForwarding && fields.to.length > 0),
    );
    setReplyHasContent(hasContent);
    if (!hasContent && !replyDraftStartedRef.current) return false;
    if (!replyDraftStartedRef.current) {
      replyDraftStartedRef.current = true;
      replyDraft.schedule(BLANK_DRAFT);
    }
    // Emptied again before a draft was made: there is nothing to save.
    replyDraft.schedule(hasContent || replyDraft.draftId ? fields : BLANK_DRAFT);
    return hasContent;
  };

  /** The mail is out: the draft it was written in must leave Drafts. */
  const finishReplyDraft = async () => {
    await replyDraft.discard();
    replyDraft.restart();
  };

  // Closes the box with what is in it kept as a draft. Resolves to false, with
  // the box still open, when that failed.
  const keepReplyAsDraft = async (): Promise<boolean> => {
    if (!isReplyBoxOpen) return true;
    if (isKeepingReplyRef.current) return false;
    isKeepingReplyRef.current = true;
    try {
      if (reportReplyDraft()) {
        if (!(await replyDraft.saveAndRestart(replyDraftFields()))) {
          toast.error(t.mail.composePage.failedToSaveDraft);
          return false;
        }
        toast.success(t.mail.composePage.draftSaved);
      } else {
        // Emptied by hand: a draft made earlier goes with it.
        if ((await replyDraft.discard()) === 'failed') {
          toast.error(t.mail.compose.failedToDiscardDraft);
          return false;
        }
        replyDraft.restart();
      }
      cancelCompose();
      return true;
    } finally {
      isKeepingReplyRef.current = false;
    }
  };

  const uploadAttachedFiles = async (textContent: string, htmlContent: string) => {
    if (emailSizeExceedsLimit(textContent, htmlContent, attachedFiles)) {
      toast.error(t.mail.composePage.emailSizeExceeded.replace('{mb}', String(MAX_EMAIL_SIZE_BYTES / (1024 * 1024))));
      return null;
    }
    if (attachedFiles.length === 0) return [];
    try {
      const client = await getClient();
      return await uploadMailAttachments(client, accountId, attachedFiles);
    } catch (err) {
      toast.error(mailUploadFailureText(err, t.mail.composePage.failedToUpload));
      return null;
    }
  };

  /** Sends a reply; resolves to whether it is out. What was sent shows in the thread right away. */
  const sendReply = async (reply: {
    editorHtml: string;
    target: EmailMessage;
    recipients: string[];
    all: boolean;
    uploadFiles: typeof uploadAttachedFiles;
    followUp: number | null;
    /** Part of the sending: no second send can start before it is done. */
    onSent?: () => Promise<void>;
  }): Promise<boolean> => {
    const { editorHtml, target, recipients, all } = reply;
    // The text part keeps line breaks (between the reply and its signature too).
    // Both parts carry the quoted original, like any other mail client's reply;
    // the signature goes under the quote when it is set up to.
    const { body: textContent, htmlBody: htmlContent } = quoteWithSignature(
      editorHtml,
      signaturePositionIn(editorHtml, replySignatures),
      (bodies) =>
        appendQuotedOriginal(
          bodies,
          {
            sender: quoteSender(target.from, target.fromEmail),
            sentAt: target.date,
            html: target.bodyHtml ?? target.htmlBody,
            text: target.bodyText ?? target.textBody,
          },
          t.mail.messageDetail.quotedReplyHeader,
          navigator.language,
        ),
    );
    setIsSending(true);
    try {
      const attachments = await reply.uploadFiles(textContent, htmlContent);
      if (attachments === null) return false;
      // Reply to the message the user picked: the server derives the threading
      // headers from it, and the recipients too unless the user changed them.
      const result = await mailApi.messages.reply(accountId, target.id, {
        body: textContent,
        htmlBody: htmlContent,
        replyAll: all,
        ...changedReplyRecipients(target, recipients, { all, selfEmail: accountEmail }),
        fromAddress: sendAsAddress,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      if (!result.success) {
        notifySendError(result, t.mail.messageDetail.failedToSendReply);
        return false;
      }
      toast.success(t.mail.messageDetail.replySent);
      void followUpAfterSend(result.data?.messageId, reply.followUp);
      addOptimisticMessage(textContent, recipients, htmlContent);
      await reply.onSent?.();
      return true;
    } catch {
      toast.error(t.mail.messageDetail.failedToSendReply);
      return false;
    } finally {
      setIsSending(false);
    }
  };

  const handleSendReply = async () => {
    if (isSending) return;
    const editorHtml = editorRef.current?.innerHTML || '';
    if (!userWrittenText(editorHtml) && attachedFiles.length === 0) {
      toast.error(t.mail.composePage.enterMessage);
      return;
    }
    const recipients = withPendingInput(parseRecipientList(composeData.to), replyToInput);
    if (recipients.length === 0) {
      toast.error(t.mail.composePage.atLeastOneRecipient);
      return;
    }
    await sendReply({
      editorHtml,
      target: answeredMessage,
      recipients,
      all: isReplyingAll,
      uploadFiles: uploadAttachedFiles,
      followUp: followUpDays,
      onSent: async () => {
        await finishReplyDraft();
        resetCompose();
      },
    });
  };

  // The draft answer under the newest message, sent as it is: to the people a
  // plain reply goes to, with the signature the reply box would have put in.
  const draftAnswerRecipients = replyRecipientsFor(newestMessage, false);
  const draftAnswerSignature = pickDefaultSignature(replySignatures, accountId, 'reply');
  const sendDraftAnswer = async (body: string): Promise<boolean> => {
    if (isSending) return false;
    if (draftAnswerRecipients.length === 0) {
      toast.error(t.mail.composePage.atLeastOneRecipient);
      return false;
    }
    const editor = document.createElement('div');
    editor.innerHTML = draftAnswerHtml(body);
    applySignature(editor, draftAnswerSignature);
    return sendReply({
      editorHtml: editor.innerHTML,
      target: replyTargetFor(newestMessage),
      recipients: draftAnswerRecipients,
      all: false,
      uploadFiles: () => Promise.resolve([]),
      followUp: null,
    });
  };

  const handleSendForward = async () => {
    if (isSending) return;
    const toAddresses = withPendingInput(parseRecipientList(composeData.to), replyToInput);
    if (toAddresses.length === 0) {
      toast.error(t.mail.composePage.atLeastOneRecipient);
      return;
    }
    const htmlContent = editorRef.current?.innerHTML || '';
    const textContent = buildComposeBodies(htmlContent).body;
    setIsSending(true);
    try {
      const attachments = await uploadAttachedFiles(textContent, htmlContent);
      if (attachments === null) return;
      const result = await mailApi.messages.forward(accountId, answeredMessage.id, {
        to: toAddresses,
        body: textContent || undefined,
        htmlBody: htmlContent || undefined,
        fromAddress: sendAsAddress,
        attachments: attachments.length > 0 ? attachments : undefined,
        ...(composeForward ? forwardRequest(composeForward) : {}),
      });
      if (result.success) {
        toast.success(t.mail.messageDetail.emailForwarded);
        void followUpAfterSend(result.data?.messageId, followUpDays);
        addOptimisticMessage(textContent || `Forwarded: ${answeredMessage.subject}`, toAddresses, htmlContent || undefined);
        await finishReplyDraft();
        resetCompose();
      } else {
        notifySendError(result, t.mail.messageDetail.failedToForwardEmail);
      }
    } catch {
      toast.error(t.mail.messageDetail.failedToForwardEmail);
    } finally {
      setIsSending(false);
    }
  };

  const toggleThreadStar = (msg: EmailMessage) => {
    const next = !(threadStarOverrides[msg.id] ?? !!msg.isStarred);
    setThreadStarOverrides((prev) => ({ ...prev, [msg.id]: next }));
    toggleStarMutation.mutate(
      { id: msg.id, isStarred: next },
      {
        onError: () => {
          setThreadStarOverrides((prev) => {
            const rest = { ...prev };
            delete rest[msg.id];
            return rest;
          });
          toast.error(t.mail.messageDetail.failedToUpdateLabels);
        },
      },
    );
  };

  const handleToggleStar = () => {
    const next = !isStarred;
    setStarOverride(next);
    toggleStarMutation.mutate(
      { id: cardMessage.id, isStarred: next },
      {
        onSuccess: () =>
          toast.success(next ? t.mail.messageDetail.starAdded : t.mail.messageDetail.starRemoved),
        onError: () => {
          setStarOverride(null);
          toast.error(t.mail.messageDetail.failedToUpdateLabels);
        },
      },
    );
  };

  // Deleting from Trash removes every trashed message of the conversation, not
  // only the open one, and asks first: it can't be undone.
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);
  const trashedIdsInConversation = useMemo(() => {
    const ids = allThreadMessages
      .filter((m) => !m.id.startsWith(OPTIMISTIC_ID_PREFIX))
      .filter((m) => m.id === message.id || hasLabel(m.labels, 'TRASH'))
      .map((m) => m.id);
    return [...new Set(ids)];
  }, [allThreadMessages, message.id]);

  const handlePermanentDelete = async () => {
    const results = await Promise.allSettled(
      trashedIdsInConversation.map((id) => mailApi.messages.delete(accountId, id)),
    );
    const failed = results.some((r) => r.status === 'rejected' || !r.value.success);
    // Whatever went is gone: refresh either way.
    window.dispatchEvent(new Event('mail:refresh'));
    if (failed) {
      toast.error(t.mail.messageDetail.failedToDeletePermanently);
      return;
    }
    setConfirmPermanentDelete(false);
    toast.success(plural(trashedIdsInConversation.length, t.mail.messageDetail.deletedPermanently));
    handleBackToList();
  };

  const handleDelete = async () => {
    if (isInTrashFolder) {
      setConfirmPermanentDelete(true);
    } else if (threadId) {
      // Thread-level: Trash all messages in the conversation
      trashThreadMutation.mutate({ accountId, threadId }, {
        onSuccess: (result) => {
          toast.success(plural(result.trashedCount ?? 1, t.mail.messageDetail.movedToTrash));
          // Refresh the list and leave the trashed conversation.
          window.dispatchEvent(new Event('mail:refresh'));
          handleBackToList();
        },
        onError: () => {
          toast.error(t.mail.messageDetail.failedToMoveToTrash);
        },
      });
    } else {
      // Gmail-style: Add "trash" label, remove "inbox" label
      try {
        // TRASH is a location label: adding it takes the mail out of the inbox.
        const result = await mailApi.messages.addLabel(accountId, message.id, 'TRASH');
        if (!result.success) throw new Error(result.error);
        const newLabels = result.data?.labels ?? withLabel(withoutLabel(messageLabels, 'INBOX'), 'TRASH');
        setMessageLabels(newLabels);
        onLabelsChange?.(newLabels);
        toast.success(t.mail.messageDetail.movedSingleToTrash);
        // Refresh the list and leave the trashed message.
        window.dispatchEvent(new Event('mail:refresh'));
        handleBackToList();
      } catch {
        toast.error(t.mail.messageDetail.failedToMoveSingleToTrash);
      }
    }
  };

  const handleArchive = async (): Promise<boolean> => {
    if (threadId) {
      try {
        const result = await archiveThreadMutation.mutateAsync({ accountId, threadId });
        toast.success(plural(result.archivedCount ?? 1, t.mail.messageDetail.archivedMessages));
        window.dispatchEvent(new Event('mail:refresh'));
        return true;
      } catch {
        toast.error(t.mail.messageDetail.failedToArchive);
        return false;
      }
    }
    // Gmail-style: Remove INBOX, add ARCHIVE (system labels are uppercase)
    try {
      const hasInbox = messageLabels.some((l) => l.toLowerCase() === 'inbox');
      if (hasInbox) {
        await mailApi.messages.removeLabel(accountId, message.id, 'INBOX');
      }
      await mailApi.messages.addLabel(accountId, message.id, 'ARCHIVE');
      const newLabels = messageLabels
        .filter((l) => l.toLowerCase() !== 'inbox')
        .concat(messageLabels.some((l) => l.toLowerCase() === 'archive') ? [] : ['ARCHIVE']);
      setMessageLabels(newLabels);
      onLabelsChange?.(newLabels);
      toast.success(t.mail.messageDetail.archivedSingle);
      window.dispatchEvent(new Event('mail:refresh'));
      return true;
    } catch {
      toast.error(t.mail.messageDetail.failedToArchiveSingle);
      return false;
    }
  };

  // Drop the row from the left list immediately, then open the next
  // conversation. The archive request runs in the background; a failed
  // mutation puts the row back. Last item falls back to closing the pane.
  const handleArchiveAndNext = async () => {
    const current = { messageId: message.id, threadId };
    const list = threadList;
    const nextHref = list ? getNextThreadHref(list.threads, current, list) : null;
    const shouldHide = !!list && folderHidesOnArchive(list.folder);
    if (shouldHide) list?.hideThread(current);
    if (nextHref) router.push(nextHref);
    else handleBackToList();
    const archived = await handleArchive();
    if (!archived && shouldHide) list?.unhideThread(current);
  };

  // The menu entry reads "Not spam" exactly when `isInSpamFolder`, so that is
  // the state the action toggles. (The labels used to be compared lower-case
  // while the stored one is "SPAM": "Not spam" then marked the mail as spam again.)
  const handleMarkAsSpam = async () => {
    const isCurrentlySpam = isInSpamFolder;

    if (threadId) {
      // Thread-level: Mark all messages as spam/not spam. "Not spam" adds INBOX,
      // which is a location label and so takes the thread out of Spam.
      markThreadAsSpamMutation.mutate({ accountId, threadId, isSpam: !isCurrentlySpam }, {
        onSuccess: () => {
          toast.success(isCurrentlySpam ? t.mail.messageDetail.markedConversationAsNotSpam : t.mail.messageDetail.markedConversationAsSpam);
          // The conversation left this folder.
          window.dispatchEvent(new Event('mail:refresh'));
          handleBackToList();
        },
        onError: () => {
          toast.error(t.mail.messageDetail.failedToUpdateSpamStatus);
        },
      });
    } else {
      try {
        // SPAM and INBOX are location labels: adding one replaces the other.
        const target = isCurrentlySpam ? 'INBOX' : 'SPAM';
        const result = await mailApi.messages.addLabel(accountId, message.id, target);
        if (!result.success) throw new Error(result.error);
        const newLabels =
          result.data?.labels ??
          withLabel(withoutLabel(withoutLabel(messageLabels, isCurrentlySpam ? 'SPAM' : 'INBOX'), 'TRASH'), target);
        setMessageLabels(newLabels);
        onLabelsChange?.(newLabels);
        toast.success(isCurrentlySpam ? t.mail.messageDetail.markedAsNotSpam : t.mail.messageDetail.markedAsSpam);
        window.dispatchEvent(new Event('mail:refresh'));
        handleBackToList();
      } catch {
        toast.error(t.mail.messageDetail.failedToUpdateSpamStatus);
      }
    }
  };

  // Gmail's "Report spam and unsubscribe", offered only when WeldMail can do the
  // unsubscribing itself (one-click or an unsubscribe email), never a web page.
  // Spam either way: the user asked for both, and the hook reports a failed unsubscribe.
  const handleReportSpamAndUnsubscribe = async () => {
    await senderUnsubscribe.unsubscribeInPlace();
    await handleMarkAsSpam();
  };

  // The sender the newest card shows: the one the user is looking at when they
  // block or filter. Our own address (or a group we send as) is never offered.
  const senderEmail = (newestMessage.fromEmail || addressToEmail(newestMessage.from)).trim().toLowerCase();
  const isOwnMessage = [accountEmail, ...sendAsGroups.map((group) => group.email)].some(
    (email) => email?.trim().toLowerCase() === senderEmail,
  );

  /** Move a message that has no thread to Spam. False when the move failed. */
  const moveLoneMessageToSpam = async (): Promise<boolean> => {
    try {
      const result = await mailApi.messages.addLabel(accountId, message.id, 'SPAM');
      return result.success;
    } catch {
      return false;
    }
  };

  const handleFilterLikeThis = () => {
    writeRulePrefill({ accountId, from: senderEmail });
    router.push(MAIL_RULES_SETTINGS_HREF);
  };

  const handleReportPhishing = () => {
    reportPhishingMutation.mutate(cardMessage.id, {
      onSuccess: ({ blockedSender }) => {
        toast.success(
          blockedSender
            ? t.mail.messageDetail.phishingReported.replace('{email}', blockedSender)
            : t.mail.messageDetail.phishingReportedForged,
        );
        window.dispatchEvent(new Event('mail:refresh'));
        handleBackToList();
      },
      onError: () => {
        toast.error(t.mail.messageDetail.failedToReportPhishing);
      },
    });
  };

  const handleBlockSender = () => {
    if (!senderEmail) return;
    blockSenderMutation.mutate({ accountId, email: senderEmail, threadId: threadId ?? undefined }, {
      onSuccess: async () => {
        // The hook moves a thread to Spam; a lone message is moved here. The
        // rule exists by now, so a failed move gets its own message.
        if (!threadId && !(await moveLoneMessageToSpam())) {
          toast.error(t.mail.messageDetail.senderBlockedMoveFailed.replace('{email}', senderEmail));
          return;
        }
        toast.success(t.mail.messageDetail.senderBlocked.replace('{email}', senderEmail));
        window.dispatchEvent(new Event('mail:refresh'));
        handleBackToList();
      },
      onError: () => {
        toast.error(t.mail.messageDetail.failedToBlockSender);
      },
    });
  };

  const handleMarkAsRead = async (isRead: boolean) => {
    const result = await mailApi.messages.update(accountId, cardMessage.id, { isRead });
    if (result.success) {
      toast.success(isRead ? t.mail.messageDetail.markedAsRead : t.mail.messageDetail.markedAsUnread);
      refreshSidebarBadges(queryClient);
    } else {
      toast.error(isRead ? t.mail.messageDetail.failedToMarkAsRead : t.mail.messageDetail.failedToMarkAsUnread);
    }
  };

  const handleToggleImportance = () => {
    const next = !isImportant;
    setImportantOverride(next);
    toggleImportantMutation.mutate(
      { id: cardMessage.id, isImportant: next },
      {
        onSuccess: () =>
          toast.success(next ? t.mail.messageDetail.markedAsImportant : t.mail.messageDetail.markedAsNotImportant),
        onError: () => {
          setImportantOverride(null);
          toast.error(t.mail.messageDetail.failedToUpdateLabels);
        },
      },
    );
  };

  const handleSnooze = (preset: (typeof SNOOZE_PRESETS)[number]) => {
    snoozeMutation.mutate(
      { accountId, messageId: message.id, data: { until: preset.until(new Date()).toISOString() } },
      {
        onSuccess: () => {
          toast.success(t.mail.messageList[preset.toastKey]);
          window.dispatchEvent(new Event('mail:refresh'));
          handleBackToList();
        },
        onError: () => toast.error(t.mail.messageList.failedToSnooze),
      },
    );
  };

  const handleUnsnooze = () => {
    unsnoozeMutation.mutate(
      { accountId, messageIds: snoozedMessageIds },
      {
        onSuccess: () => {
          toast.success(t.mail.messageList.unsnoozed);
          window.dispatchEvent(new Event('mail:refresh'));
        },
        onError: () => toast.error(t.mail.messageList.failedToUnsnooze),
      },
    );
  };

  // Starring and marking important through the label picker must show in the
  // header star and the menu at once, like their own buttons do.
  const bridgeFlagLabel = (labelName: string, on: boolean) => {
    if (cardMessage.id !== message.id) return;
    if (hasLabel([labelName], 'STARRED')) setStarOverride(on);
    else if (hasLabel([labelName], 'IMPORTANT')) setImportantOverride(on);
  };

  const handleToggleLabel = async (labelName: string) => {
    setIsUpdatingLabels(true);
    const labelApplied = hasLabel(messageLabels, labelName);

    try {
      if (labelApplied) {
        // Remove label (works for both system and user labels)
        const result = await mailApi.messages.removeLabel(accountId, message.id, labelName);
        if (result.success) {
          const newLabels = result.data?.labels ?? withoutLabel(messageLabels, labelName);
          setMessageLabels(newLabels);
          onLabelsChange?.(newLabels);
          bridgeFlagLabel(labelName, false);
          toast.success(t.mail.messageDetail.labelRemoved.replace('{label}', labelName));
        } else {
          toast.error(result.error || t.mail.messageDetail.failedToUpdateLabels);
        }
      } else {
        // Add label (works for both system and user labels)
        const result = await mailApi.messages.addLabel(accountId, message.id, labelName);
        if (result.success) {
          // A location label (Inbox, Archive, Spam, Trash) replaces the
          // previous one, so the server's array is the truth.
          const newLabels = result.data?.labels ?? [...messageLabels, labelName];
          setMessageLabels(newLabels);
          onLabelsChange?.(newLabels);
          bridgeFlagLabel(labelName, true);
          toast.success(t.mail.messageDetail.labelAdded.replace('{label}', labelName));
        } else {
          toast.error(result.error || t.mail.messageDetail.failedToUpdateLabels);
        }
      }
    } catch {
      toast.error(t.mail.messageDetail.failedToUpdateLabels);
    } finally {
      setIsUpdatingLabels(false);
    }
  };

  // Get the RFC messageId for the message being replied to (for inReplyTo header)
  const getReplyToRfcMessageId = (): string | undefined => {
    if (!replyToMessageId) return undefined;
    const allMsgs = [message, ...localThread];
    const target = allMsgs.find(m => m.id === replyToMessageId);
    return target?.messageId || undefined;
  };

  const cancelCompose = () => {
    resetCompose();
    setIsAutoDraft(false);
    setInlineAiPrompt('');
  };

  const closeInlineAi = () => {
    setIsAutoDraft(false);
    setIsAgentInline(false);
    setInlineAiPrompt('');
  };

  const insertInlineAi = () => {
    setIsAutoDraft(false);
    setInlineAiPrompt('');
  };

  const generateInlineAiReply = (getSuccessMessage: (editor: HTMLDivElement) => string, failureMessage: string) => {
    if (!inlineAiPrompt.trim() || isInlineAiGenerating) return;
    setIsInlineAiGenerating(true);
    // Like the send itself: never a placeholder's id, which the server doesn't know.
    const aiTargetId = replyToMessageId
      ? resolveReplyTarget(allThreadMessages, replyToMessageId, newestMessage).id
      : undefined;
    generateAIReplyMutation.mutateAsync({ userPrompt: inlineAiPrompt, messageId: aiTargetId, accountId })
      .then((result) => {
        const editor = editorRef.current;
        if (result.success && result.body && editor) {
          replaceBodyKeepingSignature(editor, formatAiBody(result.body));
          replyBoxRef.current?.report();
          setIsAgentInline(false);
          toast.success(getSuccessMessage(editor));
        } else {
          toast.error(failureMessage);
        }
      })
      .catch((err) => {
        if (!handleAiCreditsError(err)) toast.error(failureMessage);
      })
      .finally(() => {
        setIsInlineAiGenerating(false);
        setInlineAiPrompt('');
      });
  };

  const handleEnterInlineAi = () => generateInlineAiReply(
    () => t.mail.messageDetail.draftUpdated,
    t.mail.messageDetail.failedToUpdateDraft,
  );

  const handleCreateInlineAi = () => generateInlineAiReply(
    (editor) => (editor.textContent?.trim() ? t.mail.messageDetail.draftUpdated : t.mail.messageDetail.aiContentGenerated),
    t.mail.messageDetail.failedToGenerateContent,
  );

  // What the reply box hands to the floating panel or the full-page compose. The
  // draft it already made goes along, so there is never a second one.
  const handOverReply = () => {
    reportReplyDraft();
    if (replyDraftStartedRef.current) replyDraft.handOff();
    return {
      to: joinRecipientList(withPendingInput(parseRecipientList(composeData.to), replyToInput)),
      cc: '',
      bcc: '',
      subject: composeData.subject || message.subject,
      body: editorRef.current?.innerHTML || '',
      inReplyTo: isReplying ? getReplyToRfcMessageId() : undefined,
      forward: composeForward,
      accountId,
      fromAddress: sendAsAddress ?? null,
      attachedFiles,
      scheduledTime: null,
      followUpDays,
      onSent: undefined,
    };
  };

  const minimizeComposeToPanel = () => {
    if (!composeContext) return;
    composeContext.openCompose(handOverReply(), currentMailHref());
    cancelCompose();
  };

  const expandComposeToFullScreen = () => {
    if (!composeContext) return;
    const data = handOverReply();
    composeContext.setPreviousUrl(currentMailHref());
    composeContext.updateComposeData(data);
    cancelCompose();
    // Pass inReplyTo and returnUrl via URL params for reliability
    const params = new URLSearchParams();
    if (data.inReplyTo) params.set('inReplyTo', data.inReplyTo);
    params.set('returnUrl', currentMailHref());
    router.push(`/weldmail/${accountId}/${folder}/compose?${params.toString()}`);
  };

  // AI island in the reply box: a draft of the reply (or forward note) with the
  // picked tone and length, written into the body above the signature.
  const handleReplyAiGenerate = async (prompt: string, options: ComposeAiOptions): Promise<boolean> => {
    const target = allThreadMessages.find((m) => m.id === replyToMessageId) ?? newestMessage;
    try {
      const result = await generateEmailDraftMutation.mutateAsync({
        prompt,
        accountId,
        replyToMessageId: isForwarding ? undefined : target.id,
        ...options,
      });
      const body = result.success ? result.data?.body : undefined;
      if (!body || !editorRef.current) {
        toast.error(t.mail.floatingCompose.failedToGenerateContent);
        return false;
      }
      replaceBodyKeepingSignature(editorRef.current, formatAiBody(body));
      replyBoxRef.current?.report();
      return true;
    } catch (err) {
      if (!handleAiCreditsError(err)) toast.error(t.mail.floatingCompose.failedToGenerateContent);
      return false;
    }
  };

  const renderComposeBox = () => {
    const onSend = isReplying ? handleSendReply : handleSendForward;
    if (!isReplying && !isForwarding) return null;

    let ModeIcon = Reply;
    let modeLabel = t.mail.compose.reply;
    if (isForwarding) {
      ModeIcon = Forward;
      modeLabel = t.mail.compose.forward;
    } else if (isReplyingAll) {
      ModeIcon = ReplyAll;
      modeLabel = t.mail.compose.replyAll;
    }

    // Gmail's reply: the sender's avatar beside the reply box. The sender is
    // the mailbox the reply goes out from, or the group it goes out as, so this
    // is its avatar as the account switcher, the From row and the thread show
    // it (a shared mailbox is not the person typing). The box is the compose
    // window itself (To row, AI island, toolbar), without Subject, Cc/Bcc and
    // scheduling, which a reply does not use.
    return (
      <div className="flex items-start gap-3 px-3 md:px-4 pt-2 pb-4">
        <ReplyAccountAvatar account={replyFrom} />
        <ComposeSurface
          key={composeRound}
          className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border shadow-sm"
          testIdPrefix="reply"
          accountId={accountId}
          fromAddress={composeFromAddress}
          onFromAddressChange={setFromChoice}
          recipientsLabel={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" type="button" title={modeLabel} aria-label={modeLabel} className="h-8 gap-1">
                  <ModeIcon className="size-4" />
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem onClick={() => switchComposeMode('reply')}>
                  <Reply /> {t.mail.compose.reply}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => switchComposeMode('replyAll')}>
                  <ReplyAll /> {t.mail.compose.replyAll}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => switchComposeMode('forward')}>
                  <Forward /> {t.mail.compose.forward}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
          onMinimize={minimizeComposeToPanel}
          onExpand={expandComposeToFullScreen}
          // Closing keeps what was written as a draft, like a new mail.
          onClose={() => void keepReplyAsDraft()}
          closeTitle={replyHasContent ? t.mail.composePage.saveAndCloseDraft : undefined}
          onDiscard={handleDiscardReply}
          discardNeedsConfirm={replyHasContent}
          // A reply has no From row, unless this mailbox may answer as a group.
          showFromRow={sendAsGroups.length > 0}
          showSubjectRow={false}
          allowCcBcc={false}
          allowSchedule={false}
          toRecipients={replyToList}
          setToRecipients={setReplyToList}
          toInput={replyToInput}
          setToInput={setReplyToInput}
          showCc={false}
          showBcc={false}
          onShowCc={() => undefined}
          onShowBcc={() => undefined}
          cc=""
          bcc=""
          onCcChange={() => undefined}
          onBccChange={() => undefined}
          subject={composeData.subject}
          onSubjectChange={(subject) => setComposeData((prev) => ({ ...prev, subject }))}
          editorRef={editorRef}
          onBodyInput={() => void reportReplyDraft()}
          onBodyBlur={() => undefined}
          signatureMode={null}
          attachedFiles={attachedFiles}
          onAttachedFilesChange={setAttachedFiles}
          scheduledTime={null}
          onScheduledTimeChange={() => undefined}
          followUpDays={followUpDays}
          onFollowUpDaysChange={setFollowUpDays}
          isReply={!isForwarding}
          onAiGenerate={handleReplyAiGenerate}
          onSend={() => void onSend()}
          isSending={isSending}
          bodyExtras={
            composeForward && (
              <ForwardedOriginalNote
                forward={composeForward}
                onExcludeAttachment={(id) => setExcludedForwardAttachmentIds((prev) => [...prev, id])}
              />
            )
          }
          footerOverride={
            isAutoDraft ? (
              <InlineAiBar
                isAgentInline={isAgentInline}
                inputRef={inlineAiInputRef}
                prompt={inlineAiPrompt}
                placeholder={userWrittenText(editorRef.current?.innerHTML ?? '') ? t.mail.messageDetail.aiEditPlaceholder : t.mail.messageDetail.aiReplyPlaceholder}
                isGenerating={isInlineAiGenerating}
                onPromptChange={setInlineAiPrompt}
                onEnter={handleEnterInlineAi}
                onCreate={handleCreateInlineAi}
                onEscape={closeInlineAi}
                onCancel={isAgentInline ? closeInlineAi : () => void keepReplyAsDraft()}
                onInsert={insertInlineAi}
              />
            ) : undefined
          }
        />
      </div>
    );
  };

  const openDraft = (draft: ThreadDraft) => {
    router.push(`/weldmail/${accountId}/${folder}/compose?draftId=${draft.id}&returnUrl=${encodeURIComponent(currentMailHref())}`);
  };

  const deleteDraft = (draftId: string) => {
    deleteDraftMutation.mutate(draftId, {
      onSuccess: () => {
        toast.success(t.mail.messageDetail.draftDeleted);
      },
      onError: () => {
        toast.error(t.mail.messageDetail.failedToDeleteDraft);
      },
    });
  };

  const applyUserLabel = (labelName: string) => {
    void mailApi.messages.update(accountId, cardMessage.id, {
      labels: [...(cardMessage.labels || []), labelName],
    }).then((result) => {
      if (result.success) {
        toast.success(t.mail.messageDetail.labelAddedNamed.replace('{label}', labelName));
      } else {
        toast.error(t.mail.messageDetail.failedToUpdateLabels);
      }
    });
  };

  // `withAiBar`: the bar to have it rewritten; without it the box is a plain reply.
  const applyAutoDraft = async (draft: { subject?: string; body?: string }, withAiBar = true) => {
    // Writing to another message in the meantime: that is kept as a draft first.
    if (!(await (replyBoxRef.current?.keep(newestMessage.id) ?? true))) return;
    const wasAlreadyReplying = isReplying && replyToMessageId === newestMessage.id;
    setIsReplying(true);
    setIsReplyingAll(false);
    setIsForwarding(false);
    setReplyToMessageId(newestMessage.id);
    setComposeData({
      // A plain reply's recipients, as the send derives them (not just the
      // sender, which on our own mail is ourselves).
      to: replyRecipientsFor(newestMessage, false).join(', '),
      subject: draft.subject || `Re: ${message.subject}`, // i18n-ignore: reply and forward prefixes are mail convention
      body: draft.body || '',
    });
    setIsAutoDraft(withAiBar);
    setIsAgentInline(false);
    setInlineAiPrompt('');
    // If compose box was already open, update editor immediately
    if (wasAlreadyReplying && editorRef.current) {
      replaceBodyKeepingSignature(editorRef.current, formatAiBody(draft.body || ''));
      replyBoxRef.current?.report();
      inlineAiInputRef.current?.focus();
    } else {
      // Wait for compose box to mount
      setTimeout(() => {
        if (editorRef.current) {
          replaceBodyKeepingSignature(editorRef.current, formatAiBody(draft.body || ''));
          replyBoxRef.current?.report();
        }
        if (withAiBar) inlineAiInputRef.current?.focus();
        else editorRef.current?.focus();
      }, 150);
    }
  };

  // The draft answer in the reply box, where it can be changed and is saved as a draft.
  const changeDraftAnswer = (body: string) => void applyAutoDraft({ body: draftAnswerHtml(body) }, false);

  const handleAutoDraft = async () => {
    setIsAutoGenerating(true);
    try {
      const result = await generateAutoDraftMutation.mutateAsync({
        messageId: replyTargetFor(newestMessage).id,
        accountId,
      });
      if (result.success && result.draft) {
        await applyAutoDraft(result.draft);
        toast.success(t.mail.messageDetail.draftUpdated);
      } else {
        toast.error(t.mail.messageDetail.failedToUpdateDraft);
      }
    } catch (err) {
      if (!handleAiCreditsError(err)) toast.error(t.mail.messageDetail.failedToUpdateDraft);
    } finally {
      setIsAutoGenerating(false);
    }
  };

  // Opens the box to answer a message. What was being written to another message
  // is kept as a draft first; the same message is just answered another way.
  const openReplyBox = async (target: EmailMessage, mode: ReplyMode, asAttachment = false) => {
    if (replyToMessageId !== target.id && !(await keepReplyAsDraft())) return;
    const forwarding = mode === 'forward';
    const subject = target.subject || message.subject;
    setIsReplying(!forwarding);
    setIsReplyingAll(mode === 'replyAll');
    setIsForwarding(forwarding);
    setForwardAsAttachment(asAttachment);
    setExcludedForwardAttachmentIds([]);
    setReplyToMessageId(target.id);
    setComposeData({
      to: forwarding ? '' : replyRecipientsFor(target, mode === 'replyAll').join(', '),
      subject: withSubjectPrefix(subject, forwarding),
      body: '',
    });
  };

  // The buttons of the newest message: pressed again, they close the box.
  const toggleReplyBox = (mode: ReplyMode) => {
    const isOpen = isReplyBoxOpen && replyToMessageId === newestMessage.id && mode === replyMode;
    if (isOpen) void keepReplyAsDraft();
    else void openReplyBox(newestMessage, mode);
  };

  // The reply box's ↩▾ menu: answer the same message another way.
  const switchComposeMode = (mode: ReplyMode) => {
    void openReplyBox(allThreadMessages.find((m) => m.id === replyToMessageId) ?? newestMessage, mode);
  };

  // Deletes the reply and the draft saved from it.
  const handleDiscardReply = async () => {
    const result = await replyDraft.discard();
    if (result === 'failed') {
      toast.error(t.mail.compose.failedToDiscardDraft);
      return;
    }
    replyDraft.restart();
    if (result === 'deleted') toast.success(t.mail.compose.draftDiscarded);
    cancelCompose();
  };

  // For what runs outside a render: listeners, and answers that arrive later.
  useEffect(() => {
    replyBoxRef.current = {
      report: () => void reportReplyDraft(),
      open: (target, mode, asAttachment) => void openReplyBox(target, mode, asAttachment),
      keep: (targetId) => (replyToMessageId === targetId ? Promise.resolve(true) : keepReplyAsDraft()),
    };
  });
  // Reply or Forward chosen in the list's right-click menu, maybe before this
  // mail was on screen. After the effect above: it opens the box through the ref.
  useEffect(() => {
    const startRequestedAction = () => {
      const action = takeMailAction([message.id, newestMessage.id]);
      if (action) replyBoxRef.current?.open(newestMessage, MAIL_ACTION_MODES[action], action === 'forwardAttachment');
    };
    startRequestedAction();
    window.addEventListener(MAIL_ACTION_EVENT, startRequestedAction);
    return () => window.removeEventListener(MAIL_ACTION_EVENT, startRequestedAction);
  }, [message.id, newestMessage]);
  useEffect(() => {
    replyBoxRef.current?.report();
  }, [composeData, replyToInput, attachedFiles, isReplying, isForwarding, forwardAsAttachment, excludedForwardAttachmentIds, sendAsAddress]);

  return (
    <div className="h-full flex flex-col bg-white dark:bg-background overflow-hidden">
      {/* Top Header Bar with Subject and Actions */}
      <div className="flex items-center justify-between px-3 md:px-4 h-[53px] border-b border-gray-200 dark:border-border flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {/* Back button where the message takes the place of the list (MobileMailLayout) */}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden md:@max-4xl/mail:inline-flex p-1.5 -ml-1 hover:bg-gray-100 rounded-md transition-colors flex-shrink-0"
            onClick={handleBackToList}
            aria-label={t.mail.messageDetail.backToList}
          >
            <ChevronLeft className="h-5 w-5 text-gray-600 dark:text-muted-foreground" />
          </Button>
          {/* Desktop close/done buttons */}
          <MessageCloseDoneButtons
            onClose={onClose}
            onDone={handleArchiveAndNext}
            labels={{ back: t.mail.messageDetail.backToList, close: t.mail.toolbar.close, done: t.mail.messageDetail.markDone }}
          />
          <h1 className="text-sm md:text-lg font-semibold text-gray-900 dark:text-foreground md:ml-2 truncate min-w-24" title={message.subject}>{message.subject}</h1>
          {/* Label badges - hidden on mobile */}
          {messageLabels.length > 0 && (
            <LabelBadges messageLabels={messageLabels} availableLabels={availableLabels} onRemove={handleToggleLabel} />
          )}
          {isMuted && <MutedBadge onUnmute={toggleMute} />}
        </div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          {/* The everyday actions stay one click away; pin, snooze and labels sit in the menu after them */}
          <HeaderIconButton
            label={actionLabels.star}
            onClick={handleToggleStar}
            aria-pressed={isStarred}
            className={cn(isStarred && "text-yellow-500 dark:text-yellow-500")}
          >
            <Star className={cn(isStarred && "fill-current")} />
          </HeaderIconButton>
          <HeaderIconButton label={actionLabels.archive} onClick={handleArchive}>
            <Archive />
          </HeaderIconButton>
          <HeaderIconButton label={actionLabels.remove} onClick={handleDelete} destructive>
            <Trash2 />
          </HeaderIconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <HeaderIconButton label={t.mail.messageDetail.moreActions}>
                <MoreVertical />
              </HeaderIconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={handleTogglePin} className="gap-2">
                <Pin className={cn("h-4 w-4 mr-0.5", isPinned && "fill-current text-blue-500")} /> {actionLabels.pin}
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="gap-2">
                  <Clock className="h-4 w-4 mr-0.5" /> {t.mail.messageList.snooze}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  {SNOOZE_PRESETS.map((preset) => (
                    <DropdownMenuItem key={preset.id} onClick={() => handleSnooze(preset)}>
                      {t.mail.messageList[preset.labelKey]}
                    </DropdownMenuItem>
                  ))}
                  {isSnoozed && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleUnsnooze}>{t.mail.snoozed.unsnooze}</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="gap-2">
                  <Tag className="h-4 w-4 mr-0.5" /> {t.mail.messageList.labelAs}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  <LabelsMenuContent
                    messageLabels={messageLabels}
                    availableLabels={availableLabels}
                    isUpdatingLabels={isUpdatingLabels}
                    onToggleLabel={handleToggleLabel}
                  />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Scheduled Email Banner */}
      {message.sendStatus === 'scheduled' && message.scheduledFor && (
        <ScheduledBanner
          messageId={message.id}
          scheduledFor={message.scheduledFor}
          accountId={accountId}
          folder={folder}
        />
      )}

      <FollowUpNotice accountId={accountId} threadId={threadId ?? message.id} />

      {/* Above the scroll area: the conversation opens on the clicked message, not on its top. */}
      <ThreadSummary messages={storedMessages} account={sendingAccount} />

      {/* Scrollable Content Area.
          Person panels open via ObjectPanelHost (flex sibling of ModuleContent),
          so no right-margin reservation is needed here. */}
      <div ref={scrollAreaRef} className="flex-1 overflow-y-auto">
        {/* Earlier messages, oldest first and collapsed to one line (Gmail) */}
        {olderMessages.length > 0 && (
          <div>
            {[...olderMessages].reverse().map((threadMsg) => (
              <React.Fragment key={threadMsg.id}>
                <ThreadMessageCard
                  threadMsg={threadMsg}
                  isExpanded={expandedThreadIds.has(threadMsg.id)}
                  isStarred={threadStarOverrides[threadMsg.id] ?? !!threadMsg.isStarred}
                  toLine={recipientsLine(threadMsg, { toWord: t.mail.messageDetail.toWord, me: t.mail.messageDetail.me }, accountEmail)}
                  canReplyAll={hasExtraReplyAllRecipients(replyTargetFor(threadMsg), accountEmail)}
                  onToggle={() => toggleThreadExpanded(threadMsg.id)}
                  onToggleStar={() => toggleThreadStar(threadMsg)}
                  onOpenContact={(email, name) => customerPanel?.openPanel(email, name)}
                  onReply={() => void openReplyBox(threadMsg, 'reply')}
                  onReplyAll={() => void openReplyBox(threadMsg, 'replyAll')}
                />
                {/* Reply/Forward compose for this earlier message, right under it */}
                {(isReplying || isForwarding) && replyToMessageId === threadMsg.id && renderComposeBox()}
                {/* Draft replies to this earlier message */}
                {draftReplies.filter(d => d.inReplyTo === threadMsg.messageId).map((draft) => (
                  <DraftReplyCard
                    key={draft.id}
                    draft={draft}
                    className="mx-3 md:mx-4 my-2 group/draft relative border border-orange-200 rounded-lg bg-orange-50/50 cursor-pointer hover:bg-orange-50 transition-colors"
                    deleteButtonClassName="p-1 opacity-0 group-hover/draft:opacity-100 hover:bg-orange-100 rounded-md transition-all"
                    onOpen={() => openDraft(draft)}
                    onDelete={() => deleteDraft(draft.id)}
                  />
                ))}
              </React.Fragment>
            ))}
          </div>
        )}

        {/* The newest message, open at the bottom of the conversation (Gmail) */}
        <div className="px-3 md:px-4 pt-5 pb-2" data-thread-message={newestMessage.id}>
          <div className="flex items-center gap-3">
            <SenderAvatar
              email={senderAddressOf(newestMessage)}
              avatarUrl={getSenderAvatarUrl(newestMessage)}
              sender={fromDisplayString(newestMessage.from)}
              fallbackClassName="text-white font-semibold text-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  variant="link"
                  type="button"
                  onClick={() => customerPanel?.openPanel(newestMessage.fromEmail || extractEmail(fromDisplayString(newestMessage.from)), extractName(fromDisplayString(newestMessage.from)))}
                  className="h-auto p-0 text-[14px] leading-[18px] font-semibold text-foreground min-w-0 shrink justify-start"
                >
                  <span className="truncate">{extractName(fromDisplayString(newestMessage.from))}</span>
                </Button>
                {/* The negative margin keeps the button from making the name line taller. */}
                <span className="-my-1 inline-flex shrink-0">
                  <UnsubscribeSenderButton subscription={senderUnsubscribe.subscription} />
                </span>
              </div>
              <div className="flex items-center gap-0.5 min-w-0 text-[12px] leading-4 text-muted-foreground">
                <span className="truncate">{recipientsLine(newestMessage, { toWord: t.mail.messageDetail.toWord, me: t.mail.messageDetail.me }, accountEmail)}</span>
                <MessageDetailsPopover
                  msg={newestMessage}
                  open={showAllRecipients}
                  onOpenChange={setShowAllRecipients}
                  onSelect={(email, name) => {
                    setShowAllRecipients(false);
                    customerPanel?.openPanel(email, name);
                  }}
                  triggerClassName="-my-0.5"
                />
              </div>
            </div>
            <div className="flex items-center text-muted-foreground flex-shrink-0">
              <MessageDate date={newestMessage.date} />
              <Button variant="ghost" size="icon" type="button" onClick={handleToggleStar} aria-label={actionLabels.star} title={actionLabels.star} className="size-7 text-muted-foreground">
                <Star className={cn('size-4', isStarred && 'text-yellow-500 fill-yellow-500')} />
              </Button>
              <Button variant="ghost" size="icon" type="button" onClick={() => toggleReplyBox('reply')} aria-label={t.mail.compose.reply} title={t.mail.compose.reply} className="size-7 text-muted-foreground">
                <Reply className="size-4" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label={t.mail.messageDetail.moreActions}
                    title={t.mail.messageDetail.moreActions}
                    className="size-7 text-muted-foreground data-[state=open]:bg-accent"
                  >
                    <MoreVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onClick={() => handleMarkAsRead(false)}>
                    <Eye className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.markAsUnread}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleToggleStar}>
                    <Star className={cn("mr-0.5 h-4 w-4", isStarred && "text-yellow-500 fill-yellow-500")} /> {actionLabels.star}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleToggleImportance}>
                    <Flag className={cn("mr-0.5 h-4 w-4", isImportant && "text-orange-500 fill-orange-500")} />{' '}
                    {actionLabels.important}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => { copyText(cardMessage.id || '', () => toast.success(t.mail.messageDetail.messageIdCopied)); }}>
                    <Copy className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.copyMessageId}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => {
                    window.open(window.location.href, '_blank');
                  }}>
                    <ExternalLink className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.openInNewWindow}
                  </DropdownMenuItem>
                  {/*
                    "Download email" (.eml) is intentionally absent. It pointed at
                    `/api/mail/accounts/:accountId/messages/:id/download` on the legacy
                    worker, which never mounted a mail surface at all — so the anchor
                    navigated to a 404 (and, being a bare <a href>, carried no Clerk
                    token either). app-api has no whole-message download endpoint:
                    `/api/mail-messages` exposes read/update/delete only. Restoring this
                    means building that route first — `mailMessages.rawMessage` is
                    nullable, so it also needs a real .eml source. Per-attachment
                    downloads are unaffected; they go through
                    `/api/mail-attachments/:id/download` (see AttachmentsSection).
                  */}
                  <DropdownMenuItem onClick={handleFilterLikeThis} disabled={!senderEmail || isOwnMessage}>
                    <ListFilter className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.filterMessagesLikeThis}
                  </DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={userLabels.length === 0} className="gap-2">
                      <Tag className="h-4 w-4 mr-0.5" /> {t.mail.messageDetail.labelAs}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-48">
                      {userLabels.length === 0 ? (
                        <DropdownMenuItem disabled>{t.mail.messageDetail.noLabelsAvailable}</DropdownMenuItem>
                      ) : (
                        userLabels.map((l) => (
                          <DropdownMenuItem
                            key={l.id}
                            onClick={() => applyUserLabel(l.name)}
                          >
                            {/* The dot the menu on the left gives this label, its own color or not. */}
                            <span
                              aria-hidden="true"
                              className="mr-1 size-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: getLabelColor(l.name, { color: l.color ?? undefined }) }}
                            />
                            <span className="truncate">{l.name}</span>
                          </DropdownMenuItem>
                        ))
                      )}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleArchive}>
                    <Archive className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.labelArchive}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={toggleMute}>
                    <BellOff className="mr-0.5 h-4 w-4" /> {muteMenuLabel}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleMarkAsSpam}>
                    {isInSpamFolder ? (
                      <><Inbox className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.notSpam}</>
                    ) : (
                      <><AlertTriangle className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.markAsSpamAction}</>
                    )}
                  </DropdownMenuItem>
                  {!isInSpamFolder && senderUnsubscribe.canUnsubscribeInPlace && (
                    <DropdownMenuItem onClick={handleReportSpamAndUnsubscribe} disabled={senderUnsubscribe.isPending}>
                      <MailX className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.reportSpamAndUnsubscribe}
                    </DropdownMenuItem>
                  )}
                  {!isOwnMessage && (
                    <DropdownMenuItem onClick={handleReportPhishing} disabled={reportPhishingMutation.isPending}>
                      <ShieldAlert className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.reportPhishing}
                    </DropdownMenuItem>
                  )}
                  {senderEmail && !isOwnMessage && (
                    <DropdownMenuItem onClick={handleBlockSender} disabled={blockSenderMutation.isPending}>
                      <Ban className="mr-0.5 h-4 w-4" /> {t.mail.messageDetail.blockSender}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={handleDelete} className="text-red-600 focus:bg-red-50 focus:text-red-600">
                    <Trash2 className="mr-0.5 h-4 w-4 text-red-600 dark:text-red-400" /> {isInTrashFolder ? t.mail.messageDetail.deletePermanently : t.mail.messageDetail.moveToTrash}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        {/* Email Content */}
        <div
          data-action-bar={showActionBar}
          className="px-3 md:px-4 group/email pb-6 data-[action-bar=true]:pb-1 md:data-[action-bar=true]:pb-3"
        >
          <MailThreatBanner threats={newestMessage.threats} className="mb-3" />
          <div className="text-gray-700 dark:text-foreground text-sm leading-relaxed overflow-x-auto">
            <MessageBodyContent
              messageId={newestMessage.id}
              mainContent={mainContent}
              isHtml={isHtml}
              bodyHtml={newestMessage.bodyHtml}
              bodyText={newestMessage.bodyText}
            />
            {quotedContent && (
              <QuotedContent
                messageId={newestMessage.id}
                quotedContent={quotedContent}
                isHtml={isHtml}
                showQuoted={showQuoted}
                onToggle={() => setShowQuoted(!showQuoted)}
              />
            )}
          </div>

          {/* Calendar invites (.ics) — offer a one-click add to Weld Calendar */}
          {calendarInvites.length > 0 && (
            <div className="mt-4 md:mt-6 space-y-2">
              {calendarInvites.map((att) => (
                <CalendarInviteCard
                  key={att.id}
                  attachmentId={att.id}
                  fileName={att.fileName}
                  size={att.size}
                />
              ))}
            </div>
          )}

          {/* Attachments */}
          {newestMessage.hasAttachments && (
            <AttachmentsSection hasLoadedAttachments={attachments.length > 0} otherAttachments={otherAttachments} />
          )}

        </div>

        {showActionBar && !drafts.some((d) => d.inReplyTo === newestMessage.messageId) && (
          <DraftAnswer
            key={newestMessage.id}
            messageId={newestMessage.id}
            account={sendingAccount}
            recipients={draftAnswerRecipients}
            hasSignature={draftAnswerSignature !== null}
            isSending={isSending}
            onSend={sendDraftAnswer}
            onChange={changeDraftAnswer}
          />
        )}

        {/* Reply, Forward, and Auto Draft Buttons: pinned to the bottom of the pane while the
            thread scrolls, hidden while a reply box is open (Gmail) */}
        {showActionBar && (
          <div
            ref={actionBarRef}
            data-floating={actionBarFloating}
            className="sticky -bottom-px z-10 border-t border-transparent data-[floating=true]:border-border bg-white dark:bg-background px-3 md:px-4 py-3"
          >
          <div className="flex flex-wrap items-center justify-start gap-2">
            {isFeatureAvailable('mail-ai') && (
              <Button
                variant="ghost"
                onClick={handleAutoDraft}
                disabled={isAutoGenerating}
                className="flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isAutoGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <img src="/assets/images/weldagent/logo-light.png" alt="WeldAgent" className="h-4 w-4" />}
                <span className="text-sm">{t.mail.messageDetail.autoDraft}</span>
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => toggleReplyBox('reply')}
              className="flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2"
            >
              <Reply className="h-4 w-4" />
              <span className="text-sm">{t.mail.compose.reply}</span>
            </Button>
            {canReplyAll && (
              <Button
                variant="ghost"
                onClick={() => toggleReplyBox('replyAll')}
                className="flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2"
              >
                <ReplyAll className="h-4 w-4" />
                <span className="text-sm">{t.mail.compose.replyAll}</span>
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => toggleReplyBox('forward')}
              className="flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2"
            >
              <Forward className="h-4 w-4" />
              <span className="text-sm">{t.mail.compose.forward}</span>
            </Button>
          </div>
          </div>
        )}
        {showActionBar && <div aria-hidden className="h-3" />}

        {/* Reply/Forward compose and draft replies for the newest message, at the bottom (Gmail) */}
        {(isReplying || isForwarding) && replyToMessageId === newestMessage.id && renderComposeBox()}
        {draftReplies.filter(d => d.inReplyTo === newestMessage.messageId).map((draft) => (
          <DraftReplyCard
            key={draft.id}
            draft={draft}
            className="mx-3 md:mx-4 mb-3 group relative border border-orange-200 rounded-lg bg-orange-50/50 cursor-pointer hover:bg-orange-50 transition-colors"
            deleteButtonClassName="p-1 opacity-0 group-hover:opacity-100 hover:bg-orange-100 rounded-md transition-all"
            onOpen={() => openDraft(draft)}
            onDelete={() => deleteDraft(draft.id)}
          />
        ))}

      </div>

      {/* Customer Detail Panel - hidden on mobile */}
      {customerPanel && (
      <div className="hidden md:block">
        <CustomerDetailPanel
          email={customerPanel.email || newestMessage.fromEmail || extractEmail(fromDisplayString(newestMessage.from))}
          name={customerPanel.name || extractName(fromDisplayString(newestMessage.from))}
          customerId={customerPanel.customerId || undefined}
          isOpen={customerPanel.isOpen}
          onClose={() => customerPanel.closePanel()}
          onCompose={(email) => {
            customerPanel.closePanel();
            void openReplyBox(newestMessage, 'reply').then(() => setComposeData((prev) => ({ ...prev, to: email })));
          }}
          topOffset="117px"
        />
      </div>
      )}

      {/* Add Task Dialog */}
      <TaskDialog
        open={showAddTaskDialog}
        onOpenChange={setShowAddTaskDialog}
        editingTask={null}
        availableAssignees={[]}
        availableCompanies={[]}
        onSave={(data) => {
          toast.success(t.mail.messageDetail.taskCreated.replace('{title}', data.title));
          setShowAddTaskDialog(false);
        }}
        onUpdate={() => {}}
        isPending={false}
      />

      <ConfirmDialog
        open={confirmPermanentDelete}
        onOpenChange={setConfirmPermanentDelete}
        title={t.mail.messageDetail.deletePermanentlyTitle}
        description={plural(trashedIdsInConversation.length, t.mail.messageDetail.deletePermanentlyDescription)}
        confirmLabel={t.mail.messageDetail.deletePermanently}
        cancelLabel={t.common.actions.cancel}
        variant="destructive"
        onConfirm={handlePermanentDelete}
      />
    </div>
  );
}

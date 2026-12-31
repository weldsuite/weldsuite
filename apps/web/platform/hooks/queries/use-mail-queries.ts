/**
 * Mail query + mutation hooks.
 *
 * Backed by the unified app-api (`apps/workers/app-api`). Every hook resolves
 * to a typed domain client from `@weldsuite/app-api-client` via
 * `useAppApi()`.
 *
 * Hook signatures are kept stable so existing components don't have to
 * change as the underlying URLs shift; the wire shape returned to
 * components is the app-api `{ data, pagination? }` envelope.
 */

import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSetAtom } from 'jotai';
import { useAppApi } from '@/lib/api/use-app-api';
import { lastMailAiAtom } from '@/components/ai/mail-ai-badge';
import { readAiMeta } from '@/components/ai/ai-meta-badge';
import type { AiMeta } from '@weldsuite/app-api-client/schemas/ai-settings';
import type { MailAiThreadSummary } from '@weldsuite/app-api-client/schemas/mail-ai';
import { isFeatureAvailable, type EditionFeature } from '@/lib/edition';
import { appSettingsKeys } from '@/hooks/queries/use-app-settings-queries';
import { mailKeys } from '@/hooks/queries/mail-keys';
import { patchCachedImportant } from '@/app/weldmail/lib/important-cache';
import { refreshSidebarBadges } from '@/hooks/use-sidebar-badges';
import { fetchAllPages } from '@/lib/api/cursor-paging';
import { fetchAllMailAccounts } from '@/app/weldmail/lib/all-mail-accounts';
import { mailLabelThreadsInfiniteQueryOptions } from '@/app/weldmail/lib/mail-label-threads-query';
import {
  isSampleMailMode,
  isSampleMessageId,
  sampleAttachments,
  sampleLabelThreadsPage,
  sampleMessage,
  sampleThread,
  setSampleMailAccount,
} from '@/app/weldmail/lib/sample-mail';
import { findSenderSubscription } from '@/app/weldmail/lib/unsubscribe';
import type { CreateMailFollowUpInput } from '@weldsuite/app-api-client/schemas/mail-follow-ups';
import type {
  AssignMailAccountUsersInput,
  CreateMailAccountInput,
  UpdateMailAccountInput,
  BulkMailMessageActionInput,
  CreateMailLabelInput,
  UpdateMailLabelInput,
  CreateMailSignatureInput,
  UpdateMailSignatureInput,
  CreateMailTemplateInput,
  UpdateMailTemplateInput,
  CreateMailDraftInput,
  CheckWeldMailAddressInput,
  ReserveWeldMailAddressInput,
  SnoozeMessageInput,
  ListMailMessagesQuery,
  DataResponse,
  MailSubscription,
  DmarcPeriodDays,
  MarkDmarcSourceInput,
} from '@weldsuite/app-api-client';

// =============================================================================
// Query keys
// =============================================================================

// Defined in `./mail-keys` (no dependencies of its own) and re-exported here
// so every existing `import { mailKeys } from '@/hooks/queries/use-mail-queries'`
// call site keeps working unchanged.
export { mailKeys };

// =============================================================================
// Accounts
// =============================================================================

/** Every mailbox the user may open, not just the API's first page. */
export function useMailAccounts(enabled = true) {
  const { mailAccounts } = useAppApi();
  return useQuery({
    queryKey: mailKeys.accounts(),
    queryFn: () => fetchAllMailAccounts((query) => mailAccounts.list(query)),
    enabled,
  });
}export function useCreateMailAccount() {
  const { mailAccounts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailAccountInput) => mailAccounts.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      // The WeldMail settings page reads accounts from the combined
      // app-settings query, not mailKeys — invalidate it too.
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
      // The first mailbox on a WeldHost domain sets the domain up as well.
      void qc.invalidateQueries({ queryKey: mailKeys.domains() });
    },
  });
}

/** Where the person signs in at Microsoft to connect an Outlook mailbox. */
export function useAuthorizeOutlookMailbox() {
  const { mailAccounts } = useAppApi();
  return useMutation({ mutationFn: (redirectUri: string) => mailAccounts.authorizeOutlook(redirectUri) });
}

/** Finishes the sign-in at Microsoft: the mailbox opens in WeldMail. */
export function useConnectOutlookMailbox() {
  const { mailAccounts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { code: string; state: string }) => mailAccounts.connectOutlook(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      void qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}

export function useUpdateMailAccount() {
  const { mailAccounts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    // Flat call shape — `{ id, ...fields }` — matches the legacy hook so
    // callers don't have to wrap fields under `data`.
    mutationFn: ({ id, ...fields }: { id: string } & UpdateMailAccountInput) =>
      mailAccounts.update(id, fields),
    onSuccess: (_res, { id }) => {
      qc.invalidateQueries({ queryKey: mailKeys.account(id) });
      qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}

export function useDeleteMailAccount() {
  const { mailAccounts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailAccounts.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      // A deleted mailbox leaves every group it was a member of.
      void qc.invalidateQueries({ queryKey: mailKeys.groupsAll() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}
export function useAssignMailAccountUsers() {
  const { mailAccounts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string } & AssignMailAccountUsersInput) =>
      mailAccounts.assignUsers(id, fields),
    onSuccess: (_res, { id }) => {
      qc.invalidateQueries({ queryKey: mailKeys.account(id) });
      qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}

// =============================================================================
// Messages
// =============================================================================

/** Map legacy `{ accountId, pageSize?, page? }` to app-api `{ accountId, limit?, cursor? }`. */
function toMessageQuery(
  accountId: string | undefined,
  params: Record<string, unknown> | undefined,
): Partial<ListMailMessagesQuery> {
  const out: Record<string, unknown> = { ...params };
  if (accountId) out.accountId = accountId;
  if (out.pageSize !== undefined) {
    out.limit = out.pageSize;
    delete out.pageSize;
  }
  delete out.page;
  return out as Partial<ListMailMessagesQuery>;
}

export function useMailMessages(
  accountId: string,
  params?: Record<string, unknown>,
  enabled = true,
) {
  const { mailMessages } = useAppApi();
  const filters = toMessageQuery(accountId, params);
  return useQuery({
    queryKey: mailKeys.messages(filters as Record<string, unknown>),
    queryFn: () => mailMessages.list(filters),
    enabled: !!accountId && enabled,
    // Rows carry full bodies (`textBody`/`htmlBody`) — don't let them into the
    // persisted cache (weldsuite-documentation/plans/weldmail-mailbox-storage.md phase 1 item 6).
    meta: { persist: false },
  });
}

/**
 * Cross-account list — backs the CRM company-panel Emails tab. Filters by
 * `counterparty`, an exact address match served by the mailbox store's
 * address index in object mode (mailbox-store design §5), instead of the
 * `search` free-text term — same result set (the sender/recipient is still
 * matched exactly), but it no longer fans the query out across every
 * accessible mailbox when the store can narrow it up front.
 */
export function useMailMessagesByCounterparty(
  counterpartyEmail: string | null | undefined,
  enabled = true,
) {
  const { mailMessages } = useAppApi();
  return useQuery({
    queryKey: mailKeys.messages({ counterpartyEmail }),
    queryFn: () => mailMessages.list({ counterparty: counterpartyEmail ?? undefined, limit: 100 }),
    enabled: !!counterpartyEmail && enabled,
    meta: { persist: false },
  });
}

export function useMailMessage(id: string, enabled = true) {
  const { mailMessages } = useAppApi();
  return useQuery({
    queryKey: mailKeys.message(id),
    queryFn: () => (isSampleMessageId(id) ? sampleMessage(id) : mailMessages.get(id)),
    enabled: !!id && enabled,
    // Full message body — don't persist (phase 1 item 6).
    meta: { persist: false },
  });
}

export function useMailMessageStats(accountId?: string, enabled = true) {
  const { mailMessages } = useAppApi();
  return useQuery({
    queryKey: mailKeys.messageStats(accountId),
    queryFn: () => mailMessages.stats(accountId),
    enabled,
  });
}

export function useMailThread(_accountId: string, messageId: string, enabled = true) {
  const { mailMessages } = useAppApi();
  return useQuery({
    queryKey: mailKeys.thread(messageId),
    queryFn: () => (isSampleMessageId(messageId) ? sampleThread(messageId) : mailMessages.thread(messageId)),
    enabled: !!messageId && enabled,
    // Full thread, bodies included — don't persist (phase 1 item 6).
    meta: { persist: false },
  });
}export function useMarkMailRead() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isRead }: { id: string; isRead: boolean }) =>
      mailMessages.update(id, { isRead }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
      // The unread count on the WeldMail rail icon.
      refreshSidebarBadges(qc);
    },
  });
}

export function useToggleMailStar() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isStarred }: { id: string; isStarred: boolean }) =>
      mailMessages.update(id, { isStarred }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/**
 * Mark a message important / not important. The cached message, thread and
 * folder rows flip at once; the refetch afterwards (also on failure) puts the
 * server's truth back.
 */
export function useToggleMailImportant() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isImportant }: { id: string; isImportant: boolean }) =>
      mailMessages.update(id, { isImportant }),
    onMutate: ({ id, isImportant }) => {
      qc.setQueriesData({ queryKey: mailKeys.all }, (cached: unknown) =>
        patchCachedImportant(cached, id, isImportant),
      );
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useMoveToTrash() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailMessages.bulk({ messageIds: [id], action: 'trash' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useArchiveMailMessage() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    // Adding ARCHIVE moves the mail out of the inbox and keeps its other
    // labels (replacing the whole array dropped them).
    mutationFn: (id: string) => mailMessages.addLabels(id, { labels: ['ARCHIVE'] }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useMarkAsSpam() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailMessages.update(id, { isSpam: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useUpdateMessageLabels() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      messageId,
      action,
      labels,
    }: {
      messageId: string;
      action: 'add' | 'remove';
      labels: string[];
    }) =>
      action === 'add'
        ? mailMessages.addLabels(messageId, { labels })
        : mailMessages.removeLabels(messageId, { labels }),
    onSuccess: (_res, { messageId }) => {
      qc.invalidateQueries({ queryKey: mailKeys.message(messageId) });
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useBulkMailAction() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: BulkMailMessageActionInput) => mailMessages.bulk(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
      // Read, unread, trash and spam all move the rail's unread count.
      refreshSidebarBadges(qc);
    },
  });
}

// =============================================================================
// Threads
// =============================================================================

export function useMarkThreadAsRead() {
  const { mailThreads } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      accountId,
      threadId,
      isRead,
    }: {
      accountId: string;
      threadId: string;
      isRead: boolean;
    }) =>
      // Sample conversations live in the browser only; opening one changes nothing.
      threadId.startsWith('sample_thread_')
        ? Promise.resolve({ data: { updatedCount: 0 } })
        : mailThreads.markRead(threadId, accountId, { isRead }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
      refreshSidebarBadges(qc);
    },
  });
}

/** "Mark all as read" for a folder; no `accountId` for the unified folder. */
export function useMarkFolderAsRead() {
  const { mailThreads } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { labelSlug: string; accountId?: string }) =>
      (await mailThreads.markAllRead(vars)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/**
 * Thread-level "archive / trash / mark-spam / update labels" don't have
 * dedicated app-api endpoints today; they're expressed as a
 * `applyLabelToThread` add/remove or as a bulk message action over the
 * thread's member ids. Components that need the bulk flavour should use
 * `useApplyLabelToThread` plus `useMarkThreadAsRead` directly.
 */
function useApplyLabelToThread() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      accountId,
      threadId,
      labelName,
      action,
    }: {
      accountId: string;
      threadId: string;
      labelName: string;
      action: 'add' | 'remove';
    }) => mailLabels.applyToThread({ accountId, threadId, labelName, action }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/**
 * Sugar over `mailLabels.applyToThread` so the message-detail UI can
 * keep calling `mutation.mutate({accountId, threadId}, {onSuccess, ...})`
 * without re-deriving the label name on each call. We define each via
 * its own `useMutation` so React Query's full options-bag signature is
 * preserved (a wrapped `mutate` would shadow it with a 1-arg form).
 *
 * The legacy hooks returned counts named after the action
 * (`trashedCount`, `archivedCount`) — preserve them so existing toasts
 * keep their numbers.
 */
export function useArchiveThread() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { accountId: string; threadId: string }) => {
      // ARCHIVE, TRASH, SPAM and INBOX are locations: adding one moves the
      // thread there, the server drops the previous one in the same write.
      const result = await mailLabels.applyToThread({
        ...vars,
        labelName: 'ARCHIVE',
        action: 'add',
      });
      return { ...result, archivedCount: result.data?.affected ?? 0 };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useTrashThread() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { accountId: string; threadId: string }) => {
      const result = await mailLabels.applyToThread({
        ...vars,
        labelName: 'TRASH',
        action: 'add',
      });
      return { ...result, trashedCount: result.data?.affected ?? 0 };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/**
 * Toggling spam needs both directions. The component passes the desired end
 * state via `isSpam`: marking spam moves the thread to Spam, "not spam" moves
 * it back to the inbox (removing the label alone would leave it in no folder).
 * The server remembers the sender of mail moved from Spam to the inbox (a
 * `never_spam` rule), so their next mail isn't sent to Spam again.
 */
export function useMarkThreadAsSpam() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { accountId: string; threadId: string; isSpam?: boolean }) => {
      return mailLabels.applyToThread({
        accountId: vars.accountId,
        threadId: vars.threadId,
        labelName: vars.isSpam === false ? 'INBOX' : 'SPAM',
        action: 'add',
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/** A rule is the block rule for `email` when it sends exactly that From address to Spam. */
function isBlockRuleFor(
  rule: { conditions: { field: string; operator: string; value: string | string[] }[]; actions: { type: string }[] },
  email: string,
): boolean {
  return (
    rule.actions.some((a) => a.type === 'mark_as_spam') &&
    rule.conditions.some(
      (c) => c.field === 'from' && c.operator === 'equals' && typeof c.value === 'string' && c.value.toLowerCase() === email,
    )
  );
}

/**
 * Block a sender: a mail rule sends every future message from the address to
 * Spam (the inbound worker marks it as spam, so no push goes out), and the
 * open thread moves to Spam now. Blocking an already-blocked address adds no
 * second rule.
 */
export function useBlockSender() {
  const { mailRules, mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { accountId: string; email: string; threadId?: string }) => {
      const email = vars.email.trim().toLowerCase();
      const existing = await mailRules.list({ accountId: vars.accountId });
      if (!existing.data.some((rule) => rule.isActive && isBlockRuleFor(rule, email))) {
        await mailRules.create({
          accountId: vars.accountId,
          name: `Block ${email}`,
          conditions: [{ field: 'from', operator: 'equals', value: email }],
          actions: [{ type: 'mark_as_spam' }],
          stopProcessing: true,
          scope: 'incoming',
        });
      }
      if (vars.threadId) {
        await mailLabels.applyToThread({
          accountId: vars.accountId,
          threadId: vars.threadId,
          labelName: 'SPAM',
          action: 'add',
        });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useUpdateThreadLabels() {
  return useApplyLabelToThread();
}

/** Move a thread back to the inbox (out of trash, spam or the archive). */
export function useMoveThreadToInbox() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { accountId: string; threadId: string }) =>
      mailLabels.applyToThread({ ...vars, labelName: 'INBOX', action: 'add' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/**
 * Star / pin a whole thread. Both are system labels on the thread's messages
 * (`STARRED`, `PINNED`), so they persist, show in every list and survive a
 * reload.
 */
function useToggleThreadSystemLabel(labelName: 'STARRED' | 'PINNED') {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { accountId: string; threadId: string; on: boolean }) =>
      mailLabels.applyToThread({
        accountId: vars.accountId,
        threadId: vars.threadId,
        labelName,
        action: vars.on ? 'add' : 'remove',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

export function useStarThread() {
  return useToggleThreadSystemLabel('STARRED');
}

export function usePinThread() {
  return useToggleThreadSystemLabel('PINNED');
}

// =============================================================================
// Labels
// =============================================================================

export function useMailLabels(accountId?: string, enabled = true) {
  const { mailLabels } = useAppApi();
  return useQuery({
    queryKey: mailKeys.labels(accountId),
    queryFn: () => mailLabels.list({ accountId }),
    enabled,
  });
}
export function useCreateMailLabel() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailLabelInput) => mailLabels.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.labelsAll() });
    },
  });
}

export function useUpdateMailLabel() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string } & UpdateMailLabelInput) =>
      mailLabels.update(id, fields),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.labelsAll() });
    },
  });
}

export function useDeleteMailLabel() {
  const { mailLabels } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailLabels.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.labelsAll() });
    },
  });
}

// =============================================================================
// Signatures
// =============================================================================

/**
 * The caller's signatures: their own personal ones plus the shared ones. Few
 * enough to load in one page, and the composer reads them on every open, so
 * they stay fresh for a while. `usable` leaves out the shared ones that name
 * other people, which a mail admin otherwise sees to manage them: the composer
 * asks for it.
 */
export function useMailSignatures({ usable = false, enabled = true }: { usable?: boolean; enabled?: boolean } = {}) {
  const { mailSignatures } = useAppApi();
  return useQuery({
    queryKey: usable ? mailKeys.usableSignatures() : mailKeys.signatures(),
    queryFn: () => mailSignatures.list(usable ? { limit: 100, usable: true } : { limit: 100 }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useCreateMailSignature() {
  const { mailSignatures } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailSignatureInput) => mailSignatures.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.signatures() });
    },
  });
}

export function useUpdateMailSignature() {
  const { mailSignatures } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string } & UpdateMailSignatureInput) =>
      mailSignatures.update(id, fields),
    // Making one the default can unset others, so the whole list is refetched.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.signatures() });
    },
  });
}

export function useDeleteMailSignature() {
  const { mailSignatures } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailSignatures.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.signatures() });
    },
  });
}

// =============================================================================
// Templates
// =============================================================================

/**
 * The workspace's email templates, all of them. `activeOnly` leaves out the
 * ones switched off, which the composer does not offer.
 */
export function useMailTemplates({
  activeOnly = false,
  enabled = true,
}: { activeOnly?: boolean; enabled?: boolean } = {}) {
  const { mailTemplates } = useAppApi();
  return useQuery({
    queryKey: mailKeys.templates(activeOnly ? { isActive: true } : {}),
    queryFn: async () => {
      const { data } = await fetchAllPages((cursor) =>
        mailTemplates.list({ limit: 100, cursor, ...(activeOnly ? { isActive: true } : {}) }),
      );
      return data;
    },
    enabled,
    staleTime: 60_000,
  });
}

export function useCreateMailTemplate() {
  const { mailTemplates } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailTemplateInput) => mailTemplates.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.templatesAll() }),
  });
}

export function useUpdateMailTemplate() {
  const { mailTemplates } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string } & UpdateMailTemplateInput) => mailTemplates.update(id, fields),
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.templatesAll() }),
  });
}

export function useDeleteMailTemplate() {
  const { mailTemplates } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailTemplates.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.templatesAll() }),
  });
}

/** Subject and body of a template with `variables` in; counts as one use of it. */
export function useRenderMailTemplate() {
  const { mailTemplates } = useAppApi();
  return useMutation({
    mutationFn: async ({ id, variables }: { id: string; variables: Record<string, string> }) =>
      (await mailTemplates.render(id, { variables })).data,
  });
}


/** Server-side narrowing of a thread list: the search box and the Filter panel. */
export type MailThreadSearch = {
  /** Free text; searches the whole mailbox, not only the open folder. */
  search?: string;
  from?: string;
  to?: string;
  subject?: string;
  /** "Doesn't have": threads where any message has any of these words are left out. */
  excludeWords?: string;
  hasAttachment?: boolean;
};

export function useMailLabelThreads(
  params: { accountId?: string; labelSlug: string; page?: number; pageSize?: number } & MailThreadSearch,
  enabled = true,
) {
  const { mailLabels } = useAppApi();
  return useQuery({
    queryKey: mailKeys.threadsByLabel(params),
    queryFn: () =>
      mailLabels.threads({
        accountId: params.accountId,
        labelSlug: params.labelSlug,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 25,
        search: params.search || undefined,
        from: params.from || undefined,
        to: params.to || undefined,
        subject: params.subject || undefined,
        excludeWords: params.excludeWords || undefined,
        hasAttachment: params.hasAttachment || undefined,
      }),
    enabled: !!params.labelSlug && enabled,
  });
}

/**
 * Infinite-scroll thread list for a label. Pages are appended as the list
 * sentinel intersects the viewport.
 *
 * Built from `mailLabelThreadsInfiniteQueryOptions`, the options factory this
 * hook shares with the label route's `beforeLoad` prefetch
 * (app/weldmail/lib/label-route-prefetch.ts) and the sidebar hover prefetch
 * (hooks/use-app-prefetch.ts) — see that module for why.
 */
export function useInfiniteMailLabelThreads(
  params: { accountId?: string; labelSlug: string; pageSize?: number } & MailThreadSearch,
  enabled = true,
) {
  const { mailLabels } = useAppApi();
  // Development: `?sampleMail=1` lists sample conversations under your first
  // mail account instead (app/weldmail/lib/sample-mail.ts), in their own cache
  // entry so the real list and the samples never mix.
  const sample = isSampleMailMode();
  const { data: accounts } = useMailAccounts(sample);
  const sampleAccount = accounts?.data?.[0];
  if (sample) setSampleMailAccount(sampleAccount && { id: sampleAccount.id, email: sampleAccount.email, displayName: sampleAccount.displayName });
  const options = mailLabelThreadsInfiniteQueryOptions(sample ? sampleLabelThreadsPage : mailLabels.threads, params);
  return useInfiniteQuery({
    ...options,
    queryKey: (sample ? [...options.queryKey, 'sample', sampleAccount?.id ?? null] : options.queryKey) as typeof options.queryKey,
    enabled: !!params.labelSlug && enabled && (!sample || !!accounts),
  });
}

// =============================================================================
// Drafts
// =============================================================================

export function useMailDrafts(accountId?: string, enabled = true) {
  const { mailDrafts } = useAppApi();
  return useQuery({
    queryKey: mailKeys.drafts(accountId),
    queryFn: () => mailDrafts.list({ accountId }),
    enabled,
  });
}
export function useCreateMailDraft() {
  const { mailDrafts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailDraftInput) => mailDrafts.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.drafts() });
    },
  });
}
export function useDeleteMailDraft() {
  const { mailDrafts } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailDrafts.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.drafts() });
    },
  });
}// =============================================================================
// Attachments
// =============================================================================

export function useMailAttachments(messageId: string, enabled = true) {
  const { mailAttachments } = useAppApi();
  return useQuery({
    queryKey: mailKeys.attachments(messageId),
    queryFn: () =>
      isSampleMessageId(messageId) ? sampleAttachments(messageId) : mailAttachments.listForMessage(messageId),
    enabled: !!messageId && enabled,
  });
}// =============================================================================
// Domains (`mail-domains`: on the Kubernetes editions only with an MX)
// =============================================================================

/**
 * Guard for the calls of an edition feature. The UI hides every entry point of
 * a feature the backend lacks; this keeps a stray call from reaching the
 * missing route (`lib/edition.ts`).
 */
function assertFeature(feature: EditionFeature): void {
  if (!isFeatureAvailable(feature)) throw new Error(`${feature} is not available in this edition`);
}

export function useMailDomains(enabled = true) {
  const { mailDomains } = useAppApi();
  return useQuery({
    queryKey: mailKeys.domains(),
    queryFn: () => mailDomains.list(),
    enabled: enabled && isFeatureAvailable('mail-domains'),
  });
}

export function useUpdateMailDomain() {
  const { mailDomains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: import('@weldsuite/app-api-client/schemas/mail-domains').UpdateMailDomainInput;
    }) => {
      assertFeature('mail-domains');
      return mailDomains.update(id, data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.domains() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}

/** A mutation on the mail domains that refreshes every list of them. */
function useMailDomainMutation<TVars, TResult>(
  call: (api: ReturnType<typeof useAppApi>['mailDomains'], vars: TVars) => Promise<TResult>,
) {
  const { mailDomains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => {
      assertFeature('mail-domains');
      return call(mailDomains, vars);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.domains() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}

/** Add a domain: on the Kubernetes editions it starts pending until its DNS records resolve. */
export function useCreateMailDomain() {
  return useMailDomainMutation((api, domainName: string) => api.create({ domainName }));
}

/** Look a domain's DNS records up again ("Check DNS"). */
export function useVerifyMailDomain() {
  return useMailDomainMutation((api, id: string) => api.verify(id));
}

/** Add the records a domain misses to its WeldHost zone, then look them up (ADR MAIL-019). */
export function usePublishMailDomainDns() {
  return useMailDomainMutation((api, id: string) => api.publishDns(id));
}

export function useDeleteMailDomain() {
  return useMailDomainMutation((api, id: string) => api.delete(id));
}

/** The DMARC summary of a verified domain (`mail-dmarc-reports`; ADR MAIL-015). */
export function useMailDmarcSummary(id: string, days: DmarcPeriodDays, enabled = true) {
  const { mailDomains } = useAppApi();
  return useQuery({
    queryKey: mailKeys.dmarc(id, days),
    queryFn: () => mailDomains.dmarcSummary(id, days),
    enabled: enabled && !!id && isFeatureAvailable('mail-dmarc-reports'),
  });
}

/** Mark a DMARC sending source as the domain's own, not its own, or clear the mark. */
export function useMarkDmarcSource(id: string) {
  const { mailDomains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: MarkDmarcSourceInput) => {
      assertFeature('mail-dmarc-reports');
      return mailDomains.markDmarcSource(id, data);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.dmarcAll(id) }),
  });
}
// =============================================================================
// WeldMail (shared {slug}.weldmail.com addresses; `mail-free-addresses`)
// =============================================================================

export function useWeldMailDomain() {
  const { mailWeldMail } = useAppApi();
  return useQuery({
    queryKey: mailKeys.weldmailDomain(),
    queryFn: () => mailWeldMail.domain(),
    enabled: isFeatureAvailable('mail-free-addresses'),
  });
}

/**
 * Whether the workspace may have addresses on a domain of its own. Plans for
 * private people don't; the server refuses it too, so an answer that hasn't
 * arrived (or an install without WeldMail addresses) reads as yes.
 */
export function useOwnMailDomainsAllowed(): boolean {
  return useWeldMailDomain().data?.data?.ownDomains !== false;
}
export function useCheckWeldMailAvailability() {
  const { mailWeldMail } = useAppApi();
  return useMutation({
    mutationFn: (data: CheckWeldMailAddressInput) => {
      assertFeature('mail-free-addresses');
      return mailWeldMail.check(data);
    },
  });
}

export function useReserveWeldMailAddress() {
  const { mailWeldMail } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: ReserveWeldMailAddressInput) => {
      assertFeature('mail-free-addresses');
      return mailWeldMail.reserve(data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.weldmail() });
      qc.invalidateQueries({ queryKey: mailKeys.accounts() });
      qc.invalidateQueries({ queryKey: appSettingsKeys.mail() });
    },
  });
}// =============================================================================
// Snooze
// =============================================================================

export function useSnoozeEmail() {
  const { mailSnooze } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      accountId,
      messageId,
      data,
    }: {
      accountId: string;
      messageId: string;
      data: SnoozeMessageInput;
    }) => mailSnooze.snooze(accountId, messageId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

/** Wake snoozed mail early: the given messages go back to the inbox. */
export function useUnsnoozeEmail() {
  const { mailSnooze } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, messageIds }: { accountId: string; messageIds: string[] }) =>
      Promise.all(messageIds.map((messageId) => mailSnooze.unsnooze(accountId, messageId))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}

// =============================================================================
// Follow-up reminders ("remind me if nobody replies")
// =============================================================================

/** The user's open reminder on a thread, or null. */
export function useThreadFollowUp(accountId: string, threadId: string) {
  const { mailFollowUps } = useAppApi();
  return useQuery({
    queryKey: mailKeys.followUp(accountId, threadId),
    queryFn: async () => (await mailFollowUps.ofThread(accountId, threadId)).data,
    enabled: Boolean(accountId && threadId),
  });
}

export function useSetMailFollowUp() {
  const { mailFollowUps } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateMailFollowUpInput) => mailFollowUps.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.followUps() }),
  });
}

export function useCancelMailFollowUp() {
  const { mailFollowUps } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailFollowUps.cancel(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: mailKeys.followUps() }),
  });
}

export function useScheduledEmails(accountId?: string, enabled = true) {
  const { mailScheduled } = useAppApi();
  return useQuery({
    queryKey: mailKeys.scheduledEmails(accountId),
    queryFn: () => mailScheduled.list({ accountId }),
    enabled,
  });
}

// =============================================================================
// AI (`mail-ai`: not served on the Kubernetes editions) — `app-api/mail-ai` proxies to agent-worker `/dispatch/mail-ai/*`,
// which returns the legacy `{ success, data }` envelope shape the
// platform consumers already destructure. The `mailAi.*` client returns
// the raw `Response` (so streaming endpoints would work), so we
// `.json()` here to match consumer expectations.
// =============================================================================

/**
 * Keeps `meta.ai` of a WeldMail AI answer for the badge next to the result
 * (`components/ai/mail-ai-badge.tsx`). The answer is returned untouched.
 */
function useRememberMailAi() {
  const setLast = useSetAtom(lastMailAiAtom);
  return <T extends { meta?: { ai?: AiMeta } }>(answer: T): T => {
    const ai = readAiMeta(answer);
    if (ai) setLast(ai);
    return answer;
  };
}

interface AiDraftResponse {
  success: boolean;
  /** Which provider answered (Kubernetes editions). */
  meta?: { ai?: AiMeta };
  data?: { subject?: string; body?: string };
  /** auto-draft returns the draft under `draft`; compose draft uses `data`. */
  draft?: { subject?: string; body?: string };
}

interface AiReplyResponse {
  success: boolean;
  /** Which provider answered (Kubernetes editions). */
  meta?: { ai?: AiMeta };
  /** reply returns the body at the top level; `data.body` mirrors it. */
  body?: string;
  data?: { body?: string };
}

export function useGenerateEmailDraft() {
  const rememberAi = useRememberMailAi();
  const { mailAi } = useAppApi();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>): Promise<AiDraftResponse> => {
      assertFeature('mail-ai');
      const res = await mailAi.draft(data as Parameters<typeof mailAi.draft>[0]);
      return rememberAi(await res.json());
    },
  });
}

interface AiImproveTextResponse {
  success: boolean;
  data?: { text?: string };
}

/** Which compose variables a send to one recipient fills with a value. */
export function useMailSendVariables() {
  const { mailAccounts } = useAppApi();
  return useMutation({
    mutationFn: async (to: string[]) => (await mailAccounts.sendVariables(to)).data,
  });
}

/** Rewrites email text (improve, shorten, expand, formalize, make friendlier). */
export function useImproveEmailText() {
  const { mailAi } = useAppApi();
  return useMutation({
    mutationFn: async (data: Parameters<typeof mailAi.improveText>[0]): Promise<AiImproveTextResponse> => {
      assertFeature('mail-ai');
      const res = await mailAi.improveText(data);
      return res.json();
    },
  });
}

export function useGenerateAutoDraft() {
  const rememberAi = useRememberMailAi();
  const { mailAi } = useAppApi();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>): Promise<AiDraftResponse> => {
      assertFeature('mail-ai');
      const res = await mailAi.autoDraft(data as Parameters<typeof mailAi.autoDraft>[0]);
      return rememberAi(await res.json());
    },
  });
}

export function useGenerateAIReply() {
  const rememberAi = useRememberMailAi();
  const { mailAi } = useAppApi();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>): Promise<AiReplyResponse> => {
      assertFeature('mail-ai');
      const res = await mailAi.reply(data as Parameters<typeof mailAi.reply>[0]);
      // The endpoint returns `body` at the top level (compose panel +
      // message-detail read `result.body`); `data.body` mirrors it. Lift
      // from either shape so all consumers work.
      const json = (await res.json()) as {
        success: boolean;
        body?: string;
        data?: { body?: string };
      };
      return rememberAi({ success: json.success, body: json.body ?? json.data?.body, data: json.data, meta: (json as { meta?: { ai?: AiMeta } }).meta });
    },
  });
}

interface AiThreadSummaryResponse {
  success: boolean;
  meta?: { ai?: AiMeta };
  data?: MailAiThreadSummary;
  error?: { code: string; message: string };
}

/**
 * The AI summary of a conversation (`POST /api/mail-ai/thread-summary`). The
 * server keeps it for everyone in the mailbox, so it is asked for once per
 * newest message and message count. The key is outside `mailKeys.all`: marking
 * the conversation read must not ask again.
 */
export function useThreadSummary(newestMessageId: string, messageCount: number, enabled: boolean) {
  const { mailAi } = useAppApi();
  const qc = useQueryClient();
  const queryKey = ['mail-thread-summary', newestMessageId, messageCount] as const;
  const ask = async (regenerate: boolean) => {
    const res = await mailAi.threadSummary({ messageId: newestMessageId, ...(regenerate && { regenerate }) });
    const answer = (await res.json()) as AiThreadSummaryResponse;
    if (!answer.success || !answer.data) throw new Error(answer.error?.message ?? 'No summary');
    return { ...answer.data, ai: readAiMeta(answer) };
  };
  const summary = useQuery({
    queryKey,
    queryFn: () => ask(false),
    enabled,
    staleTime: Infinity,
    retry: false,
    // Mail content: not written to disk.
    meta: { persist: false },
  });
  const regenerate = useMutation({
    mutationFn: () => ask(true),
    onSuccess: (answer) => qc.setQueryData(queryKey, answer),
  });
  return { summary, regenerate };
}

// =============================================================================
// Subscriptions (mailing lists + unsubscribe)
// =============================================================================

export function useMailSubscriptions(accountId?: string) {
  const { mailSubscriptions } = useAppApi();
  return useQuery({
    queryKey: mailKeys.subscriptions(accountId),
    queryFn: () => mailSubscriptions.list({ accountId: accountId! }),
    enabled: !!accountId,
  });
}

/**
 * The open email's sender as a subscription of this mailbox, or null. Reads
 * the mailbox's subscription list (shared cache with the Subscriptions page),
 * so opening emails one after another makes no extra requests.
 */
export function useSenderMailSubscription(accountId?: string, senderEmail?: string | null) {
  const { mailSubscriptions } = useAppApi();
  const email = senderEmail?.trim().toLowerCase() || undefined;
  return useQuery({
    queryKey: mailKeys.subscriptions(accountId),
    queryFn: () => mailSubscriptions.list({ accountId: accountId! }),
    enabled: !!accountId && !!email,
    staleTime: 60_000,
    select: (res) => findSenderSubscription(res.data, email) ?? null,
  });
}

export function useScanMailSubscriptions() {
  const { mailSubscriptions } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => mailSubscriptions.scan({ accountId }),
    onSuccess: (_res, accountId) => {
      qc.invalidateQueries({ queryKey: mailKeys.subscriptions(accountId) });
    },
  });
}

export function useUnsubscribeMailSubscription() {
  const { mailSubscriptions } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailSubscriptions.unsubscribe(id),
    onSuccess: (res) => {
      const updated = res.data.subscription;
      const key = mailKeys.subscriptions(updated.accountId);
      // Flip the row at once, so an Unsubscribe button turns into "Unsubscribed"
      // without waiting for the refetch.
      qc.setQueryData<DataResponse<MailSubscription[]>>(key, (prev) =>
        prev ? { ...prev, data: prev.data.map((s) => (s.id === updated.id ? updated : s)) } : prev,
      );
      void qc.invalidateQueries({ queryKey: key });
    },
  });
}

/**
 * `/api/mail-messages` — backed by `mail_messages`.
 *
 * Includes `POST /:id/reply` (Cloudflare `[[send_email]]` via the
 * shared `sendAndPersist` helper) and the bulk action endpoint.
 */

import { z } from 'zod';

export const updateMailMessageSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  isFlagged: z.boolean().optional(),
  isImportant: z.boolean().optional(),
  isSpam: z.boolean().optional(),
  isTrash: z.boolean().optional(),
  threadId: z.string().nullish(),
  labels: z.array(z.string()).optional(),
});

export const bulkMailMessageActionSchema = z.object({
  messageIds: z.array(z.string()).min(1).max(100),
  action: z.enum([
    'markRead', 'markUnread', 'star', 'unstar', 'flag', 'unflag',
    'trash', 'restore', 'delete',
  ]),
});

export const mailMessageLabelsSchema = z.object({
  labels: z.array(z.string()).min(1),
});

export const replyMailMessageSchema = z.object({
  /** Send as a group address the mailbox is a member of; absent or the mailbox own address = send as the mailbox. */
  fromAddress: z.string().email().nullish(),
  body: z.string().optional(),
  htmlBody: z.string().optional(),
  replyAll: z.boolean().default(false),
  /** Exactly who the reply goes to, when the sender changed the recipients; absent = derived from the message and `replyAll`. */
  to: z.array(z.string().email()).min(1).optional(),
  cc: z.array(z.string().email()).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(500),
        contentType: z.string().max(255).optional(),
        size: z.number().int().nonnegative(),
        fileKey: z.string().min(1),
      }),
    )
    .optional(),
});

export const forwardMailMessageSchema = z.object({
  /** Send as a group address the mailbox is a member of; absent or the mailbox own address = send as the mailbox. */
  fromAddress: z.string().email().nullish(),
  to: z.array(z.string().email()).min(1),
  cc: z.array(z.string().email()).optional(),
  bcc: z.array(z.string().email()).optional(),
  /** Absent = `Fwd: ` and the original's subject. */
  subject: z.string().max(998).optional(),
  body: z.string().optional(),
  htmlBody: z.string().optional(),
  /** Ids of the original's attachments to leave out; the rest are forwarded. */
  excludeAttachmentIds: z.array(z.string()).max(100).optional(),
  /** Attach the original as an .eml file instead of quoting it. */
  asAttachment: z.boolean().optional(),
  /** Sender's IANA time zone and locale, for the quoted Date line. */
  timeZone: z.string().max(64).optional(),
  locale: z.string().max(35).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(500),
        contentType: z.string().max(255).optional(),
        size: z.number().int().nonnegative(),
        fileKey: z.string().min(1),
      }),
    )
    .optional(),
});

export const listMailMessagesQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().min(1).max(100).optional(),
  accountId: z.string().optional(),
  search: z.string().optional(),
  isRead: z.coerce.boolean<boolean>().optional(),
  isStarred: z.coerce.boolean<boolean>().optional(),
  isFlagged: z.coerce.boolean<boolean>().optional(),
  hasAttachments: z.coerce.boolean<boolean>().optional(),
  threadId: z.string().optional(),
  label: z.string().optional(),
  /** Exact address match — the CRM Emails tab (mailbox-store design §5). */
  counterparty: z.string().min(1).optional(),
});

export type UpdateMailMessageInput = z.infer<typeof updateMailMessageSchema>;
export type BulkMailMessageActionInput = z.infer<typeof bulkMailMessageActionSchema>;
export type MailMessageLabelsInput = z.infer<typeof mailMessageLabelsSchema>;
export type ReplyMailMessageInput = z.infer<typeof replyMailMessageSchema>;
export type ForwardMailMessageInput = z.infer<typeof forwardMailMessageSchema>;
export type ListMailMessagesQuery = z.infer<typeof listMailMessagesQuery>;

/**
 * What the server found wrong with a received message (EU and self-hosted
 * editions; absent on Global). A message with any `infected`, `malicious` or
 * `phishing` entry was moved to Spam by the server.
 */
export const mailLinkReasonCodeSchema = z.enum(['threat_feed', 'ip_host', 'userinfo', 'homograph']);
export const mailLinkThreatKindSchema = z.enum(['malware', 'phishing']);
/**
 * Why the sender looks like phishing: a brand's name on a free mailbox, or on
 * mail its From domain did not authenticate (no DMARC pass).
 */
export const mailSenderThreatReasonSchema = z.enum(['brand_free_mail', 'brand_unauthenticated']);

/** What makes a message look like phishing: its sender, reply address, links and files. */
export const mailSignalReasonSchema = z.enum([
  'colleague_name',
  'contact_name',
  'lookalike_domain',
  'homograph_domain',
  'own_domain_spoofed',
  'sender_unverified',
  'reply_to_mismatch',
  'link_text_mismatch',
  'executable_file',
  'macro_file',
  'web_page_file',
  'reported_sender',
  'first_contact',
]);

export const mailThreatSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('signal'),
    /** The verdict on the whole message: `phishing` when its signs together are near certain. */
    verdict: z.enum(['suspicious', 'phishing']),
    reason: mailSignalReasonSchema,
    /** The colleague's or contact's name the sender uses. */
    name: z.string().optional(),
    /** The sender's domain, or the reply address's for `reply_to_mismatch`. */
    domain: z.string().optional(),
    /** The workspace's own domain that `domain` resembles. */
    ownDomain: z.string().optional(),
    /** The reply address, or the sender's. */
    address: z.string().optional(),
    /** The address the link's text shows, and the host it opens. */
    text: z.string().optional(),
    host: z.string().optional(),
    fileName: z.string().optional(),
  }),
  z.object({
    kind: z.literal('sender'),
    verdict: z.literal('phishing'),
    reason: mailSenderThreatReasonSchema,
    /** The display name the sender gave, such as "American Express". */
    name: z.string(),
    /** The domain the message really came from. */
    domain: z.string(),
  }),
  z.object({
    kind: z.literal('attachment'),
    verdict: z.literal('infected'),
    fileName: z.string(),
    attachmentId: z.string().optional(),
    signature: z.string(),
  }),
  z.object({
    kind: z.literal('link'),
    verdict: z.enum(['malicious', 'suspicious']),
    url: z.string(),
    reason: mailLinkReasonCodeSchema,
    source: z.string().optional(),
    threat: mailLinkThreatKindSchema.optional(),
  }),
]);

export const mailThreatsSchema = z.array(mailThreatSchema).nullish();

export type MailThreat = z.infer<typeof mailThreatSchema>;

/** `POST /api/mail-messages/:id/report-phishing`. */
export interface MailPhishingReport {
  id: string;
  /** The blocked address; null when the sender is not to blame (a forged or own address). */
  blockedSender: string | null;
}

/** `POST /api/mail-messages/:id/link-check`: click-time check of one link. */
export const mailLinkCheckSchema = z.object({
  url: z.string().min(1).max(4096),
  /** The anchor's visible text, used to spot a link that shows one address and goes to another. */
  text: z.string().max(500).optional(),
});

export const mailLinkCheckResultSchema = z.object({
  url: z.string(),
  verdict: z.enum(['safe', 'suspicious', 'malicious']),
  reasons: z.array(
    z.object({
      code: mailLinkReasonCodeSchema,
      source: z.string().optional(),
      threat: mailLinkThreatKindSchema.optional(),
    }),
  ),
});

export type MailLinkCheckInput = z.infer<typeof mailLinkCheckSchema>;
export type MailLinkCheckResult = z.infer<typeof mailLinkCheckResultSchema>;
export type MailLinkReasonCode = z.infer<typeof mailLinkReasonCodeSchema>;

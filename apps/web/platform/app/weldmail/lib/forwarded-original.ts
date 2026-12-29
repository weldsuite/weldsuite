/** The message a mail being written forwards. The server adds it, with its files, when the mail is sent. */
export interface ForwardedOriginal {
  messageId: string;
  /** Attach the original as an .eml file instead of quoting it. */
  asAttachment: boolean;
  /** Files of the original the sender removed. */
  excludedAttachmentIds: string[];
}

export function forwardOf(messageId: string): ForwardedOriginal {
  return { messageId, asAttachment: false, excludedAttachmentIds: [] };
}

/** What the forward request says about the original. */
export function forwardRequest(forward: ForwardedOriginal) {
  return {
    excludeAttachmentIds: forward.excludedAttachmentIds.length > 0 ? forward.excludedAttachmentIds : undefined,
    asAttachment: forward.asAttachment || undefined,
    // The quoted "Date:" line is written in the sender's own time.
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: navigator.language,
  };
}

const MARK = /<span data-weld-forward="([^"]*)"[^>]*><\/span>/;

/**
 * A draft has a column for the message it forwards, not for how. Those choices
 * go along in the markup as an empty element, so that a file the sender removed
 * is not back when the draft is opened again.
 */
export function withForwardChoices(html: string, forward: ForwardedOriginal | null | undefined): string {
  if (!forward || (!forward.asAttachment && forward.excludedAttachmentIds.length === 0)) return html;
  const choices = encodeURIComponent(
    JSON.stringify({ asAttachment: forward.asAttachment, excluded: forward.excludedAttachmentIds }),
  );
  return `${html}<span data-weld-forward="${choices}"></span>`;
}

/** The forward a draft holds, and its markup without the choices. */
export function forwardOfDraft(
  draft: { isForward: boolean | null; originalMessageId: string | null },
  html: string,
): { forward: ForwardedOriginal | null; html: string } {
  const mark = MARK.exec(html);
  const clean = mark ? html.replace(MARK, '') : html;
  if (!draft.isForward || !draft.originalMessageId) return { forward: null, html: clean };
  const forward = forwardOf(draft.originalMessageId);
  if (!mark) return { forward, html: clean };
  try {
    const choices = JSON.parse(decodeURIComponent(mark[1])) as { asAttachment?: unknown; excluded?: unknown };
    forward.asAttachment = choices.asAttachment === true;
    if (Array.isArray(choices.excluded)) {
      forward.excludedAttachmentIds = choices.excluded.filter((id): id is string => typeof id === 'string');
    }
  } catch {
    // Unreadable: the whole original, whose files compose shows.
  }
  return { forward, html: clean };
}

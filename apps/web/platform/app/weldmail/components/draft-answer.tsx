import { useId } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { AiMetaBadge } from '@/components/ai/ai-meta-badge';
import { useDraftAnswer } from '@/hooks/queries/use-draft-answer-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { OPTIMISTIC_ID_PREFIX } from '../lib/reply-recipients';
import { isSampleMessageId } from '../lib/sample-mail';

/** Whether the draft still has a part to fill in: "[date]". The AI leaves those where it doesn't know something. */
export const hasGaps = (body: string) => /\[[^[\]\n]+\]/.test(body);

/**
 * The answer WeldMail wrote ahead under a mail that asks something, in a
 * mailbox that switched that on (Settings → Apps → WeldMail → AI Settings).
 * It is sent, changed in the reply box or removed; nothing happens by itself.
 */
export function DraftAnswer({
  messageId,
  account,
  recipients,
  hasSignature,
  isSending,
  onSend,
  onChange,
}: Readonly<{
  messageId: string;
  /** The mailbox; nothing is asked before its settings are known. */
  account: { aiSettings?: Record<string, unknown> | null } | undefined;
  recipients: readonly string[];
  hasSignature: boolean;
  isSending: boolean;
  /** Resolves to whether it is out. */
  onSend: (body: string) => Promise<boolean>;
  onChange: (body: string) => void;
}>) {
  const tr = useI18n().t.mail.ai;
  const titleId = useId();
  const permissions = usePermissionsMaybe();
  const enabled =
    account?.aiSettings?.draftAnswers === true &&
    (permissions?.can('weldmail:messages:create') ?? false) &&
    isFeatureAvailable('mail-ai') &&
    !messageId.startsWith(OPTIMISTIC_ID_PREFIX) &&
    !isSampleMessageId(messageId);
  const { answer, remove } = useDraftAnswer(messageId, enabled);
  const draft = answer.data?.draft;
  if (!enabled || !draft) return null;

  const incomplete = hasGaps(draft.body);
  const busy = isSending || remove.isPending;
  const send = async () => {
    // Out of the way for the others in the mailbox too.
    if (await onSend(draft.body)) remove.mutate();
  };

  return (
    <section aria-labelledby={titleId} className="mx-3 my-3 rounded-lg border border-border md:mx-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-muted/30 px-3 py-2 text-[13px]">
        <Sparkles className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 id={titleId} className="font-medium">
          {tr.draftAnswerTitle}
        </h2>
        <p className="order-last basis-full text-muted-foreground sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0">{tr.draftAnswerNote}</p>
        <AiMetaBadge ai={answer.data?.ai} hideIcon quiet className="ml-auto shrink-0" />
      </div>
      <div className="space-y-3 px-3 py-3">
        <p className="truncate text-[13px] text-muted-foreground">
          {tr.draftAnswerTo.replace('{to}', recipients.join(', '))}
        </p>
        <p className="max-w-[80ch] whitespace-pre-line text-sm leading-6 wrap-anywhere">{draft.body}</p>
        {draft.sources && draft.sources.length > 0 ? (
          <p className="text-[13px] text-muted-foreground">
            {tr.draftAnswerPages}{' '}
            {draft.sources.map((page, index) => (
              <span key={page.pageId}>
                {index > 0 ? ', ' : null}
                <Link href={`/weldknow/page/${page.pageId}`} className="underline underline-offset-4 hover:text-foreground">
                  {page.title}
                </Link>
              </span>
            ))}
          </p>
        ) : null}
        {(incomplete || hasSignature) && (
          <p className="text-[13px] text-muted-foreground">
            {incomplete ? tr.draftAnswerGaps : tr.draftAnswerSignature}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!incomplete && (
            <Button size="sm" onClick={() => void send()} disabled={busy}>
              {isSending && <Loader2 className="size-4 animate-spin" />}
              {tr.draftAnswerSend}
            </Button>
          )}
          <Button size="sm" variant={incomplete ? 'default' : 'outline'} onClick={() => onChange(draft.body)} disabled={busy}>
            {tr.draftAnswerChange}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => remove.mutate(undefined, { onError: () => toast.error(tr.draftAnswerRemoveFailed) })}
            disabled={busy}
          >
            {tr.draftAnswerRemove}
          </Button>
        </div>
      </div>
    </section>
  );
}

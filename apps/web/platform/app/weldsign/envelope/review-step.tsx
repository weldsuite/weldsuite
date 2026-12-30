/**
 * The last part of a request: the message, reminders and where the signed copy
 * goes (`ReviewSettings`), the credits it takes (`ReviewCredits`), and Send
 * (`SendButton`), which stays off while something is missing and says what on
 * hover. Sending asks for the expiry date and then emails the first signers
 * (sign-api checks the draft again before anything goes out).
 */

import { useState, type ReactNode } from 'react';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { stripWorkspacePrefix } from '@/lib/workspace-url';
import { targetOf, useSendSignEnvelope, useSignCapabilities, useUpdateSignEnvelope } from '@/hooks/queries/use-weldsign-queries';
import type { ReadinessProblem } from '../lib/readiness';
import { apiErrorMessage } from '../lib/errors';
import { creditShortfallOf, creditsFor, type CreditShortfallDetails } from '../lib/signature-levels';
import { ReminderSettings } from './reminder-settings';
import { describeProblem, MessageField, problemKey } from './settings-fields';
import { SignedCopy } from './signed-copy';

const DEFAULT_EXPIRY_DAYS = 30;

/** `yyyy-mm-dd` of the local date `days` from today, for a date input. */
function isoDay(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The message, the reminders and where the signed copy goes. */
export function ReviewSettings({ envelope, editable }: Readonly<{ envelope: SignEnvelopeDetail; editable: boolean }>) {
  const update = useUpdateSignEnvelope(targetOf(envelope));
  return (
    <div className="flex flex-col gap-5">
      <MessageField message={envelope.message} disabled={!editable} onSave={(message) => update.mutate({ message })} />
      {/* A choice shows at once, while it is being saved. */}
      <ReminderSettings settings={{ ...envelope, ...(update.isPending ? update.variables : null) }} editable={editable} save={(input) => update.mutate(input)} plain />
      <SignedCopy envelope={envelope} editable={editable} />
    </div>
  );
}

/** The credits a request takes with advanced or qualified signers, at the end of the panel; nothing for any other. */
export function ReviewCredits({ envelope }: Readonly<{ envelope: Pick<SignEnvelopeDetail, 'recipientList'> }>) {
  const { t, format, plural } = useI18n();
  const te = t.weldsign.eidas;
  const { capabilities } = useSignCapabilities();
  const credits = creditsFor(envelope, capabilities);
  if (!capabilities || credits.signers === 0) return null;
  return (
    <div className="flex flex-col gap-1 px-5 py-4 text-sm">
      <dl className="flex justify-between gap-4">
        <dt className="text-muted-foreground">{format(te.creditsLine, { count: credits.signers })}</dt>
        <dd className="text-right font-medium tabular-nums">{plural(credits.credits, te.creditsTotal)}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">{te.creditsNote}</p>
    </div>
  );
}

interface SendButtonProps {
  envelope: SignEnvelopeDetail;
  editable: boolean;
  problems: ReadinessProblem[];
  /** Runs before the send dialog opens, to save what is still unsaved; the dialog stays closed when it rejects. */
  beforeSend?: () => Promise<void>;
}

/** Says what is still missing, on hovering or focusing the Send that it keeps off. */
function MissingTooltip({ problems, children }: Readonly<{ problems: ReadinessProblem[]; children: ReactNode }>) {
  const { t, format } = useI18n();
  const tr = t.weldsign.editor.review;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button gets no pointer events or focus, so the tooltip hangs on a wrapper that does. */}
        <span tabIndex={0} className="inline-flex rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="max-w-xs">
        <ul className="flex flex-col gap-1">
          {problems.map((problem) => (
            <li key={problemKey(problem)}>{describeProblem(problem, tr, format)}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

/** Send, for whoever may send a request that can still be changed, and the dialog that asks for the expiry. */
export function SendButton({ envelope, editable, problems, beforeSend }: Readonly<SendButtonProps>) {
  const { t } = useI18n();
  const tr = t.weldsign.editor.review;
  const send = useSendSignEnvelope(envelope.id);
  const canSend = useCan('sign_envelopes:send');
  const [preparing, setPreparing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [expiresOn, setExpiresOn] = useState(() => isoDay(DEFAULT_EXPIRY_DAYS));
  // Set when the workspace lacks the credits for the advanced and qualified signers.
  const [shortfall, setShortfall] = useState<CreditShortfallDetails | null>(null);

  if (!editable || !canSend) return null;

  const open = async () => {
    setPreparing(true);
    try {
      await beforeSend?.();
      setConfirming(true);
    } catch {
      // The save reported its own failure.
    } finally {
      setPreparing(false);
    }
  };

  const button = (
    <Button size="sm" className="h-8" disabled={problems.length > 0 || preparing} onClick={() => void open()}>
      {preparing && <Loader2 className="animate-spin" />}
      {tr.send}
    </Button>
  );

  return (
    <>
      {problems.length > 0 ? <MissingTooltip problems={problems}>{button}</MissingTooltip> : button}

      <Dialog
        open={confirming}
        onOpenChange={(next) => {
          if (send.isPending) return;
          setConfirming(next);
          if (!next) setShortfall(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr.sendTitle}</DialogTitle>
            <DialogDescription>{tr.sendDescription}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sign-expires">{tr.expiresOn}</Label>
            <Input
              id="sign-expires"
              type="date"
              min={isoDay(1)}
              value={expiresOn}
              onChange={(e) => setExpiresOn(e.target.value)}
            />
          </div>
          {shortfall && <InsufficientCredits shortfall={shortfall} />}
          <DialogFooter>
            <Button variant="outline" disabled={send.isPending} onClick={() => setConfirming(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button
              disabled={send.isPending || !expiresOn}
              onClick={() =>
                send.mutate(
                  // The end of the chosen day, in the sender's time zone.
                  { expiresAt: new Date(`${expiresOn}T23:59:59`).toISOString() },
                  {
                    onSuccess: () => {
                      setConfirming(false);
                      toast.success(tr.sent);
                    },
                    onError: (err) => {
                      const missing = creditShortfallOf(err);
                      if (missing) setShortfall(missing);
                      else toast.error(`${tr.sendFailed}: ${apiErrorMessage(err)}`);
                    },
                  },
                )
              }
            >
              <Send />
              {send.isPending ? tr.sending : tr.sendConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The workspace cannot pay for the advanced and qualified signers: what is missing, and a way to top up. */
function InsufficientCredits({ shortfall }: Readonly<{ shortfall: CreditShortfallDetails }>) {
  const { t, format } = useI18n();
  const ti = t.weldsign.eidas.insufficient;
  const known = shortfall.required !== null && shortfall.currentBalance !== null && shortfall.shortfall !== null;
  return (
    <InfoBanner
      variant="danger"
      title={ti.title}
      action={
        <Button asChild size="sm" variant="outline">
          <Link
            href="/settings/billing"
            onClick={() => {
              try {
                sessionStorage.setItem('settings-return-url', stripWorkspacePrefix(globalThis.location.pathname) || '/');
              } catch {
                // Storage blocked: the Settings back button falls back to its default.
              }
            }}
          >
            {ti.topUp}
          </Link>
        </Button>
      }
    >
      {known
        ? format(ti.body, { required: shortfall.required, balance: shortfall.currentBalance, shortfall: shortfall.shortfall })
        : ti.generic}
    </InfoBanner>
  );
}

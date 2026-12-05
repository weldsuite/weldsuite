import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { useShow } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import type { PresentSession } from './use-present-session';
import { useShowLive } from './use-show-live';

/** The code as `1234 5678`, easier to read out loud. */
export function groupCode(code: string): string {
  return code.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/**
 * The join code and QR code, on demand. A non-modal popover in the top layer:
 * it stays above the full-screen slideshow, and the slideshow keeps working
 * behind it. The audience show starts when the panel first opens.
 */
export function JoinPanel({ session }: Readonly<{ session: PresentSession }>) {
  const { t, plural } = useI18n();
  const p = t.weldslidesPresent.join;
  const ref = useRef<HTMLDialogElement>(null);
  const { joinOpen, showId, startAudienceShow, setJoinOpen } = session;
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const starting = useRef(false);
  const show = useShow(showId);
  const live = useShowLive(joinOpen ? showId : null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.showPopover !== 'function') return;
    if (joinOpen && !el.matches(':popover-open')) el.showPopover();
    if (!joinOpen && el.matches(':popover-open')) el.hidePopover();
  }, [joinOpen]);

  useEffect(() => {
    if (!joinOpen || showId || starting.current) return;
    starting.current = true;
    setFailed(false);
    startAudienceShow()
      .catch(() => setFailed(true))
      .finally(() => {
        starting.current = false;
      });
  }, [joinOpen, showId, startAudienceShow]);

  const code = show.data?.joinCode ?? null;
  const url = show.data?.joinUrl ?? null;

  const copy = () => {
    if (!code) return;
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <dialog
      ref={ref}
      popover="manual"
      aria-labelledby="weldslides-join-title"
      onToggle={(e) => {
        // Closed by the browser (the page went away): keep the state in step.
        if ((e.nativeEvent as ToggleEvent).newState === 'closed' && joinOpen) setJoinOpen(false);
      }}
      className="m-0 mt-auto mb-16 ml-auto mr-4 w-80 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 id="weldslides-join-title" className="text-base font-semibold">
          {p.title}
        </h2>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-2 size-8" onClick={() => setJoinOpen(false)} aria-label={p.close}>
          <X className="size-4" />
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
      <ErrorBanner error={failed ? p.startFailed : null} className="mt-3" />
      {!code && !failed ? (
        <p className="mt-4 text-sm text-muted-foreground" role="status">
          {p.starting}
        </p>
      ) : null}
      {code ? (
        <div className="mt-4 flex flex-col items-center gap-3">
          {url ? (
            <div className="rounded-lg bg-white p-3">
              <QRCodeSVG value={url} size={160} role="img" aria-label={p.qr} />
            </div>
          ) : null}
          <div className="text-center">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">{p.code}</div>
            <div className="flex items-center justify-center gap-1">
              <span className="font-mono text-3xl font-semibold tabular-nums tracking-wider">{groupCode(code)}</span>
              <Button variant="ghost" size="icon" className="size-8" onClick={copy} aria-label={copied ? p.copied : p.copy}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            </div>
          </div>
          {url ? (
            <div className="text-center text-sm">
              <span className="text-muted-foreground">{p.address}: </span>
              <span className="break-all font-medium">{url.replace(/^https?:\/\//, '')}</span>
            </div>
          ) : null}
          <div className="text-sm text-muted-foreground" aria-live="polite">
            {plural(live.state.audience, { one: p.audienceOne, other: p.audience })}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

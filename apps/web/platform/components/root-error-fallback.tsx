import { useCallback, useEffect, useState } from 'react';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { AlertTriangle, Check, Copy, WifiOff } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { log } from '@/lib/logger';
import { useStaleChunkRecovery } from '@/hooks/use-hold-stale-chunk-reload';
import { getDesktop } from '@/lib/desktop';
import { copyText } from '@/lib/clipboard';
import { getTranslations } from '@/lib/i18n';

export function DevErrorDetails({ error, componentStack }: Readonly<{ error: Error; componentStack?: string }>) {
  const [copied, setCopied] = useState(false);

  const fullText = [error.stack, componentStack && `\nComponent Stack:\n${componentStack}`]
    .filter(Boolean)
    .join('');

  const handleCopy = useCallback(() => {
    copyText(fullText, () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [fullText]);

  return (
    <div className="mx-auto mt-8 max-w-2xl text-left">
      <details open>
        <summary className="cursor-pointer text-sm font-medium text-destructive">
          {error.name}: {error.message}
        </summary>
        <div className="relative mt-2">
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-2 top-2 h-7 w-7"
            onClick={handleCopy}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          </Button>
          {error.stack && (
            <pre className="overflow-auto rounded-md bg-muted p-4 pr-10 text-xs">
              {error.stack}
            </pre>
          )}
        </div>
        {componentStack && (
          <pre className="mt-2 overflow-auto rounded-md bg-muted p-4 text-xs">
            {componentStack}
          </pre>
        )}
      </details>
    </div>
  );
}

/** Leave the broken route entirely — SPA Link can fail while the root CatchBoundary is open. */
export function goHomeFromError(): void {
  const desktop = getDesktop();
  if (desktop) {
    void desktop.reloadApp();
    return;
  }
  window.location.assign('/');
}

export function RootErrorFallback({ error, info, reset }: Readonly<ErrorComponentProps>) {
  // Rendered by the root route's error boundary, i.e. outside <I18nProvider>, so
  // the hook is unavailable: read the active locale (cookie) directly.
  const { rootError: t, offline } = getTranslations('common');
  // A stale dynamic import (chunk removed by a redeploy) surfaces here as a
  // render error. Reload once to pick up the latest build rather than showing
  // a dead-end error screen. The guard in reloadForStaleChunk prevents loops.
  // `waiting` (a call was live) still ends in a reload: this fallback replaced
  // the whole app, call included, so the hold is released right after.
  const { recovery, retry } = useStaleChunkRecovery(error);
  const failed = recovery === 'none' || recovery === 'broken';

  useEffect(() => {
    if (!failed) return;
    log.error('Unhandled rendering error', {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      componentStack: info?.componentStack,
    });
  }, [error, info, failed]);

  if (recovery === 'offline') {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="text-center">
          <WifiOff className="mx-auto h-12 w-12 text-muted-foreground" />
          <h1 className="mt-4 text-2xl font-semibold">{offline.title}</h1>
          <p className="mt-2 text-muted-foreground">{offline.page}</p>
          <Button className="mt-6" onClick={retry}>{t.tryAgain}</Button>
        </div>
      </div>
    );
  }

  if (!failed) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground">{t.updating}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="text-center">
        <AlertTriangle className="mx-auto h-12 w-12 text-destructive" />
        <h1 className="mt-4 text-4xl font-bold">{t.title}</h1>
        <p className="mt-2 text-muted-foreground">
          {t.description}
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Button onClick={reset}>{t.tryAgain}</Button>
          <Button variant="outline" onClick={goHomeFromError}>
            {t.goHome}
          </Button>
        </div>

        {import.meta.env.DEV && error instanceof Error && (
          <DevErrorDetails error={error} componentStack={info?.componentStack} />
        )}
      </div>
    </div>
  );
}

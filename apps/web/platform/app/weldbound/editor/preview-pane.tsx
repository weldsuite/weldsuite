/**
 * The preview: the server renders the document (the same renderer that builds
 * the email, with sample merge values) and the result is shown in a sandboxed
 * iframe. The sandbox has no flags at all, so nothing in the HTML can run
 * scripts, submit forms, open windows or reach the app; links stay inert.
 * Rendering is debounced and an answer for an older document is dropped.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Monitor, Smartphone } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundDocument, BoundRenderResult } from '@weldsuite/app-api-client/schemas/bound';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { cn } from '@weldsuite/ui/lib/utils';
import { useRenderBoundDocument } from '@/hooks/queries/use-bound-queries';

const DEBOUNCE_MS = 600;

type Device = 'desktop' | 'mobile';

interface PreviewPaneProps {
  document: BoundDocument;
  subject?: string;
  preheader?: string;
  /** Some documents cannot be rendered yet (they fail validation): the pane shows why instead of asking the server. */
  invalid?: boolean;
  className?: string;
}

export function PreviewPane({ document: doc, subject, preheader, invalid = false, className }: Readonly<PreviewPaneProps>) {
  const t = useTranslations();
  const render = useRenderBoundDocument();
  const [device, setDevice] = useState<Device>('desktop');
  const [result, setResult] = useState<BoundRenderResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const requestId = useRef(0);
  const { mutateAsync } = render;

  const run = useCallback(
    async (id: number) => {
      setPending(true);
      setFailed(false);
      try {
        const res = await mutateAsync({ document: doc, subject, preheader });
        if (id === requestId.current) setResult(res.data);
      } catch {
        if (id === requestId.current) setFailed(true);
      } finally {
        if (id === requestId.current) setPending(false);
      }
    },
    [mutateAsync, doc, subject, preheader],
  );

  useEffect(() => {
    if (invalid) return undefined;
    requestId.current += 1;
    const id = requestId.current;
    const timer = setTimeout(() => void run(id), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [run, invalid]);

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          ariaLabel={t('weldbound.editor.preview.device')}
          value={device}
          onChange={setDevice}
          options={[
            { value: 'desktop', label: t('weldbound.editor.preview.desktop') },
            { value: 'mobile', label: t('weldbound.editor.preview.mobile') },
          ]}
        />
        <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          {pending ? <Loader2 className="size-3 animate-spin" aria-label={t('weldbound.editor.preview.rendering')} /> : null}
          {device === 'desktop' ? <Monitor className="size-4" aria-hidden /> : <Smartphone className="size-4" aria-hidden />}
          {device === 'desktop' ? t('weldbound.editor.preview.desktopWidth') : t('weldbound.editor.preview.mobileWidth')}
        </span>
      </div>
      <InfoBanner variant="info">{t('weldbound.editor.preview.footerNote')}</InfoBanner>
      {invalid && <InfoBanner variant="warning">{t('weldbound.editor.preview.invalid')}</InfoBanner>}
      {result && result.warnings.length > 0 && (
        <InfoBanner variant="warning" title={t('weldbound.editor.preview.warnings')}>
          <ul className="list-disc space-y-1 pl-5">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </InfoBanner>
      )}
      {failed ? (
        <ErrorState message={t('weldbound.editor.preview.failed')} onRetry={() => void run(++requestId.current)} retryLabel={t('weldbound.editor.preview.retry')} />
      ) : (
        <div className="min-h-[32rem] flex-1 overflow-auto rounded-lg border bg-muted/40 p-2 sm:p-4">
          {result ? (
            <iframe
              // No sandbox flags: no scripts, forms, popups or same-origin access.
              sandbox=""
              referrerPolicy="no-referrer"
              title={t('weldbound.editor.preview.title')}
              srcDoc={result.html}
              className={cn('mx-auto h-full min-h-[30rem] rounded border bg-white', device === 'mobile' ? 'w-[375px] max-w-full' : 'w-full')}
            />
          ) : (
            <p className="p-8 text-center text-sm text-muted-foreground">{pending ? t('weldbound.editor.preview.rendering') : t('weldbound.editor.preview.empty')}</p>
          )}
        </div>
      )}
    </div>
  );
}

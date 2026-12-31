/** The public link, the form's address on the workspace's own domain, and the link as a QR code. */

import { useRef } from 'react';
import { Download, SquareArrowOutUpRight } from 'lucide-react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { isFeatureAvailable } from '@/lib/edition';
import { saveBlob } from '@/hooks/queries/use-weldforms-results-queries';
import { AddressField } from './address-field';
import { qrTarget } from './embed-snippet';
import { LinkField } from './link-field';

const PNG_SIZE = 1024;

export function LinkSection({ form, shareable }: Readonly<{ form: FormDetail; shareable: boolean }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.link;
  const url = shareable ? form.publicUrl : null;

  return (
    <>
      <LinkField id="share-link" label={ts.label} url={url} placeholder={ts.notAvailable}>
        <Button type="button" variant="outline" disabled={!url} onClick={() => url && window.open(url, '_blank', 'noopener,noreferrer')}>
          <SquareArrowOutUpRight />
          {ts.open}
        </Button>
      </LinkField>
      {shareable && isFeatureAvailable('forms-custom-domains') && <AddressField form={form} />}
      <QrCode form={form} target={url ? qrTarget(url) : null} />
    </>
  );
}

/** The QR code is always dark on white, whatever the theme: scanners need the contrast. */
function QrCode({ form, target }: Readonly<{ form: FormDetail; target: string | null }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.qr;
  const svgBox = useRef<HTMLDivElement>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const fileBase = `${slug(form.title)}-qr`;

  function downloadSvg() {
    const svg = svgBox.current?.querySelector('svg');
    if (!svg) return;
    const source = new XMLSerializer().serializeToString(svg);
    saveBlob(new Blob([source], { type: 'image/svg+xml' }), `${fileBase}.svg`);
  }

  function downloadPng() {
    const canvas = canvasBox.current?.querySelector('canvas');
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) saveBlob(blob, `${fileBase}.png`);
      else toast.error(ts.downloadFailed);
    }, 'image/png');
  }

  return (
    <section aria-labelledby="share-qr" className="mt-8 flex flex-col gap-6 border-t pt-8 sm:flex-row">
      <div ref={svgBox} className="size-[146px] shrink-0 rounded-lg border bg-white p-3" role="img" aria-label={ts.alt}>
        {target ? (
          <QRCodeSVG value={target} size={120} level="M" marginSize={0} bgColor="#ffffff" fgColor="#000000" />
        ) : (
          <div className="size-full rounded bg-neutral-100" />
        )}
      </div>
      {target && (
        <div ref={canvasBox} className="hidden" aria-hidden>
          <QRCodeCanvas value={target} size={PNG_SIZE} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" />
        </div>
      )}
      <div className="min-w-0 self-center">
        <h3 id="share-qr" className="text-sm font-medium">
          {ts.title}
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{ts.description}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!target} onClick={downloadPng}>
            <Download />
            {ts.downloadPng}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!target} onClick={downloadSvg}>
            <Download />
            {ts.downloadSvg}
          </Button>
        </div>
      </div>
    </section>
  );
}

function slug(title: string): string {
  const s = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    // The line above leaves at most one dash at either end.
    .replace(/^-|-$/g, '');
  return s || 'form';
}

/**
 * How a block looks on the canvas: a close but not exact picture of the email
 * (the preview tab shows the real render). Nothing here is interactive; the
 * canvas wraps each block in its own selectable element.
 */

import { useMemo, type CSSProperties } from 'react';
import { ImageOff } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type {
  BoundAlignment,
  BoundBlock,
  BoundDocumentSettings,
  BoundNestedBlock,
} from '@weldsuite/app-api-client/schemas/bound';
import { sanitizeTextHtml } from './sanitize';

const ALIGN_CLASS: Record<BoundAlignment, string> = {
  left: 'justify-start text-left',
  center: 'justify-center text-center',
  right: 'justify-end text-right',
};

const HEADING_SIZE = { 1: 28, 2: 22, 3: 18 } as const;

function ImagePlaceholder({ label, className }: Readonly<{ label: string; className?: string }>) {
  return (
    <div className={`flex items-center justify-center gap-2 rounded bg-neutral-100 p-4 text-xs text-neutral-500 ${className ?? ''}`}>
      <ImageOff className="size-4" aria-hidden />
      {label}
    </div>
  );
}

function TextHtml({ html, style }: Readonly<{ html: string; style: CSSProperties }>) {
  const safe = useMemo(() => sanitizeTextHtml(html), [html]);
  return (
    <div
      style={style}
      className="[&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:m-0 [&_p]:min-h-[1.2em] [&_ul]:list-disc [&_ul]:pl-5"
      // The HTML went through the allowlist sanitizer above.
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}

interface BlockPreviewProps {
  block: BoundBlock | BoundNestedBlock;
  settings: BoundDocumentSettings;
}

export function BlockPreview({ block, settings }: Readonly<BlockPreviewProps>) {
  const t = useTranslations();
  const base: CSSProperties = { color: settings.textColor, fontFamily: settings.fontFamily };

  switch (block.type) {
    case 'logo': {
      const { src, alt, width, align } = block.props;
      return (
        <div className={`flex ${ALIGN_CLASS[align]}`}>
          {src ? (
            <img src={src} alt={alt} style={{ width, maxWidth: '100%' }} />
          ) : (
            <ImagePlaceholder label={t('weldbound.editor.blocks.logo')} className="w-32" />
          )}
        </div>
      );
    }
    case 'heading': {
      const { text, level, align, color } = block.props;
      return (
        <div style={{ ...base, color: color || settings.textColor, fontSize: HEADING_SIZE[level], fontWeight: 700, lineHeight: 1.25 }} className={ALIGN_CLASS[align].split(' ')[1]}>
          {text || <span className="opacity-40">{t('weldbound.editor.blocks.heading')}</span>}
        </div>
      );
    }
    case 'text':
      return (
        <div className={ALIGN_CLASS[block.props.align].split(' ')[1]}>
          <TextHtml html={block.props.html} style={{ ...base, fontSize: 16, lineHeight: 1.5 }} />
        </div>
      );
    case 'image': {
      const { src, alt, width, align } = block.props;
      return (
        <div className={`flex ${ALIGN_CLASS[align]}`}>
          {src ? (
            <img src={src} alt={alt} style={{ width: width ?? '100%', maxWidth: '100%' }} />
          ) : (
            <ImagePlaceholder label={t('weldbound.editor.blocks.image')} className="w-full" />
          )}
        </div>
      );
    }
    case 'button': {
      const { label, align, backgroundColor, textColor, radius } = block.props;
      return (
        <div className={`flex ${ALIGN_CLASS[align]}`}>
          <span
            style={{ background: backgroundColor, color: textColor, borderRadius: radius, fontFamily: settings.fontFamily }}
            className="inline-block px-6 py-3 text-base font-semibold"
          >
            {label || t('weldbound.editor.blocks.button')}
          </span>
        </div>
      );
    }
    case 'divider':
      return <hr style={{ border: 0, borderTop: `${block.props.thickness}px solid ${block.props.color}`, margin: 0 }} />;
    case 'spacer':
      return (
        <div
          style={{ height: block.props.height }}
          className="flex items-center justify-center rounded border border-dashed border-neutral-300 text-[10px] text-neutral-400"
        >
          {block.props.height}px
        </div>
      );
    case 'social':
      return (
        <div className={`flex flex-wrap gap-3 text-sm ${ALIGN_CLASS[block.props.align]}`} style={{ ...base, color: settings.linkColor }}>
          {block.props.links.length === 0 ? (
            <span className="opacity-50">{t('weldbound.editor.blocks.social')}</span>
          ) : (
            block.props.links.map((link, index) => (
              <span key={`${link.network}-${index}`} className="underline">
                {t(`weldbound.editor.social.networks.${link.network}`)}
              </span>
            ))
          )}
        </div>
      );
    case 'html':
      return (
        <pre className="max-h-32 overflow-hidden whitespace-pre-wrap break-all rounded bg-neutral-100 p-2 text-xs text-neutral-600">
          {block.props.html.trim() || t('weldbound.editor.blocks.html')}
        </pre>
      );
    case 'footer':
      return (
        <div style={{ ...base, fontSize: 12, color: '#6b7280' }} className={ALIGN_CLASS[block.props.align].split(' ')[1]}>
          {block.props.text || t('weldbound.editor.footerPlaceholder')}
        </div>
      );
    case 'columns':
      // The canvas draws columns itself (their blocks are selectable); this is the fallback.
      return null;
  }
}

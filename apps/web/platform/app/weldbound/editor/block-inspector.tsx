/**
 * The right-hand panel: the props of the selected block, or (with nothing
 * selected) the document's settings. Edits are applied at once through
 * `onPatchBlock` / `onPatchSettings`; saving is the page's job.
 */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  BOUND_ALIGNMENTS,
  BOUND_SOCIAL_NETWORKS,
  type BoundAlignment,
  type BoundBlock,
  type BoundDocumentSettings,
  type BoundNestedBlock,
  type BoundSocialNetwork,
} from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { ColorField } from '@weldsuite/ui/components/color-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { FONT_FAMILIES } from './document-ops';
import { ImageField } from './image-field';
import { RichTextField } from './rich-text-field';

type Patch = Record<string, unknown>;

function Field({ label, htmlFor, children }: Readonly<{ label: string; htmlFor?: string; children: ReactNode }>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  disabled,
  type = 'text',
  placeholder,
}: Readonly<{ label: string; value: string; onChange: (value: string) => void; disabled: boolean; type?: 'text' | 'url'; placeholder?: string }>) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Input id={id} type={type} inputMode={type === 'url' ? 'url' : undefined} value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

/** A whole number kept as text while typing; it is applied as soon as it is in range and reset to the stored value on blur. */
function NumberField({
  label,
  value,
  min,
  max,
  unit,
  onChange,
  disabled,
}: Readonly<{ label: string; value: number; min: number; max: number; unit?: string; onChange: (value: number) => void; disabled: boolean }>) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <Field label={label} htmlFor={id}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={text}
          disabled={disabled}
          className="w-28"
          onChange={(event) => {
            setText(event.target.value);
            const next = Number(event.target.value);
            if (event.target.value !== '' && Number.isInteger(next) && next >= min && next <= max) onChange(next);
          }}
          onBlur={() => setText(String(value))}
        />
        {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
      </div>
    </Field>
  );
}

function ColorRow({ label, value, onChange, disabled, fallback }: Readonly<{ label: string; value: string; onChange: (value: string) => void; disabled: boolean; fallback?: string }>) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <ColorField id={id} value={value} onValueChange={onChange} swatchLabel={label} disabled={disabled} fallback={fallback} />
    </Field>
  );
}

function AlignField({ value, onChange, disabled }: Readonly<{ value: BoundAlignment; onChange: (value: BoundAlignment) => void; disabled: boolean }>) {
  const t = useTranslations();
  return (
    <Field label={t('weldbound.editor.fields.align')}>
      <SegmentedControl
        ariaLabel={t('weldbound.editor.fields.align')}
        value={value}
        onChange={disabled ? () => undefined : onChange}
        options={BOUND_ALIGNMENTS.map((align) => ({ value: align, label: t(`weldbound.editor.align.${align}`) }))}
      />
    </Field>
  );
}

// ── Document settings ───────────────────────────────────────────────────────

export function DocumentSettingsPanel({
  settings,
  onPatch,
  disabled,
}: Readonly<{ settings: BoundDocumentSettings; onPatch: (patch: Partial<BoundDocumentSettings>) => void; disabled: boolean }>) {
  const t = useTranslations();
  const fontId = useId();
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('weldbound.editor.settings.hint')}</p>
      <ColorRow label={t('weldbound.editor.settings.backgroundColor')} value={settings.backgroundColor} onChange={(backgroundColor) => onPatch({ backgroundColor })} disabled={disabled} />
      <ColorRow label={t('weldbound.editor.settings.contentBackground')} value={settings.contentBackground} onChange={(contentBackground) => onPatch({ contentBackground })} disabled={disabled} fallback="#ffffff" />
      <ColorRow label={t('weldbound.editor.settings.textColor')} value={settings.textColor} onChange={(textColor) => onPatch({ textColor })} disabled={disabled} />
      <ColorRow label={t('weldbound.editor.settings.linkColor')} value={settings.linkColor} onChange={(linkColor) => onPatch({ linkColor })} disabled={disabled} />
      <NumberField label={t('weldbound.editor.settings.contentWidth')} value={settings.contentWidth} min={320} max={800} unit="px" onChange={(contentWidth) => onPatch({ contentWidth })} disabled={disabled} />
      <Field label={t('weldbound.editor.settings.fontFamily')} htmlFor={fontId}>
        <Select value={settings.fontFamily} onValueChange={(fontFamily) => onPatch({ fontFamily })} disabled={disabled}>
          <SelectTrigger id={fontId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...new Set([settings.fontFamily, ...FONT_FAMILIES])].map((family) => (
              <SelectItem key={family} value={family} style={{ fontFamily: family }}>
                {family.split(',')[0].replaceAll('"', '')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}

// ── Block props ─────────────────────────────────────────────────────────────

interface BlockFormProps {
  block: BoundBlock | BoundNestedBlock;
  onPatch: (patch: Patch) => void;
  /** Replaces the whole document: the columns block resizes itself through it. */
  onColumns: (count: 2 | 3) => void;
  disabled: boolean;
}

function BlockForm({ block, onPatch, onColumns, disabled }: Readonly<BlockFormProps>) {
  const t = useTranslations();
  const imageSizeId = useId();

  switch (block.type) {
    case 'logo':
      return (
        <div className="space-y-4">
          <ImageField label={t('weldbound.editor.fields.imageUrl')} value={block.props.src} onChange={(src) => onPatch({ src })} disabled={disabled} />
          <TextField label={t('weldbound.editor.fields.alt')} value={block.props.alt} onChange={(alt) => onPatch({ alt })} disabled={disabled} />
          <NumberField label={t('weldbound.editor.fields.width')} value={block.props.width} min={1} max={600} unit="px" onChange={(width) => onPatch({ width })} disabled={disabled} />
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
          <TextField label={t('weldbound.editor.fields.link')} type="url" value={block.props.href ?? ''} onChange={(href) => onPatch({ href: href || null })} disabled={disabled} placeholder="https://" />
        </div>
      );
    case 'heading':
      return (
        <div className="space-y-4">
          <TextField label={t('weldbound.editor.fields.text')} value={block.props.text} onChange={(text) => onPatch({ text })} disabled={disabled} />
          <Field label={t('weldbound.editor.fields.level')}>
            <SegmentedControl
              ariaLabel={t('weldbound.editor.fields.level')}
              value={String(block.props.level) as '1' | '2' | '3'}
              onChange={disabled ? () => undefined : (level) => onPatch({ level: Number(level) })}
              options={(['1', '2', '3'] as const).map((level) => ({ value: level, label: t(`weldbound.editor.headingLevel`, { level }) }))}
            />
          </Field>
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
          <div className="space-y-2">
            <ColorRow label={t('weldbound.editor.fields.color')} value={block.props.color ?? ''} onChange={(color) => onPatch({ color })} disabled={disabled} />
            {block.props.color && (
              <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={() => onPatch({ color: null })}>
                {t('weldbound.editor.fields.useTextColor')}
              </Button>
            )}
          </div>
        </div>
      );
    case 'text':
      return (
        <div className="space-y-4">
          {/* Remounted per block: the editor reads its content once. */}
          <RichTextField key={block.id} value={block.props.html} onChange={(html) => onPatch({ html })} label={t('weldbound.editor.blocks.text')} disabled={disabled} />
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
        </div>
      );
    case 'image':
      return (
        <div className="space-y-4">
          <ImageField label={t('weldbound.editor.fields.imageUrl')} value={block.props.src} onChange={(src) => onPatch({ src })} disabled={disabled} />
          <TextField label={t('weldbound.editor.fields.alt')} value={block.props.alt} onChange={(alt) => onPatch({ alt })} disabled={disabled} />
          <div className="flex items-center gap-2">
            <Switch
              id={imageSizeId}
              checked={block.props.width == null}
              disabled={disabled}
              onCheckedChange={(full) => onPatch({ width: full ? null : 400 })}
            />
            <Label htmlFor={imageSizeId}>{t('weldbound.editor.fields.fullWidth')}</Label>
          </div>
          {block.props.width != null && (
            <NumberField label={t('weldbound.editor.fields.width')} value={block.props.width} min={1} max={800} unit="px" onChange={(width) => onPatch({ width })} disabled={disabled} />
          )}
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
          <TextField label={t('weldbound.editor.fields.link')} type="url" value={block.props.href ?? ''} onChange={(href) => onPatch({ href: href || null })} disabled={disabled} placeholder="https://" />
        </div>
      );
    case 'button':
      return (
        <div className="space-y-4">
          <TextField label={t('weldbound.editor.fields.label')} value={block.props.label} onChange={(label) => onPatch({ label })} disabled={disabled} />
          <TextField label={t('weldbound.editor.fields.link')} type="url" value={block.props.href} onChange={(href) => onPatch({ href })} disabled={disabled} placeholder="https://" />
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
          <ColorRow label={t('weldbound.editor.fields.buttonColor')} value={block.props.backgroundColor} onChange={(backgroundColor) => onPatch({ backgroundColor })} disabled={disabled} />
          <ColorRow label={t('weldbound.editor.fields.buttonTextColor')} value={block.props.textColor} onChange={(textColor) => onPatch({ textColor })} disabled={disabled} fallback="#ffffff" />
          <NumberField label={t('weldbound.editor.fields.radius')} value={block.props.radius} min={0} max={50} unit="px" onChange={(radius) => onPatch({ radius })} disabled={disabled} />
        </div>
      );
    case 'divider':
      return (
        <div className="space-y-4">
          <ColorRow label={t('weldbound.editor.fields.color')} value={block.props.color} onChange={(color) => onPatch({ color })} disabled={disabled} />
          <NumberField label={t('weldbound.editor.fields.thickness')} value={block.props.thickness} min={1} max={10} unit="px" onChange={(thickness) => onPatch({ thickness })} disabled={disabled} />
        </div>
      );
    case 'spacer':
      return <NumberField label={t('weldbound.editor.fields.height')} value={block.props.height} min={1} max={200} unit="px" onChange={(height) => onPatch({ height })} disabled={disabled} />;
    case 'columns':
      return (
        <div className="space-y-4">
          <Field label={t('weldbound.editor.fields.columnCount')}>
            <SegmentedControl
              ariaLabel={t('weldbound.editor.fields.columnCount')}
              value={String(block.props.columns.length) as '2' | '3'}
              onChange={disabled ? () => undefined : (count) => onColumns(count === '3' ? 3 : 2)}
              options={(['2', '3'] as const).map((count) => ({ value: count, label: t('weldbound.editor.columnCount', { count }) }))}
            />
          </Field>
          <p className="text-sm text-muted-foreground">{t('weldbound.editor.fields.columnsHint')}</p>
        </div>
      );
    case 'social':
      return <SocialForm block={block} onPatch={onPatch} disabled={disabled} />;
    case 'html':
      return (
        <div className="space-y-4">
          <InfoBanner variant="warning">{t('weldbound.editor.fields.htmlWarning')}</InfoBanner>
          <Field label={t('weldbound.editor.fields.html')}>
            <Textarea
              value={block.props.html}
              disabled={disabled}
              rows={10}
              spellCheck={false}
              className="font-mono text-xs"
              onChange={(event) => onPatch({ html: event.target.value })}
            />
          </Field>
        </div>
      );
    case 'footer':
      return (
        <div className="space-y-4">
          <InfoBanner variant="info">{t('weldbound.editor.fields.footerInfo')}</InfoBanner>
          <Field label={t('weldbound.editor.fields.footerText')}>
            <Textarea value={block.props.text ?? ''} disabled={disabled} rows={3} onChange={(event) => onPatch({ text: event.target.value || null })} />
          </Field>
          <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
        </div>
      );
  }
}

function SocialForm({ block, onPatch, disabled }: Readonly<{ block: Extract<BoundBlock, { type: 'social' }>; onPatch: (patch: Patch) => void; disabled: boolean }>) {
  const t = useTranslations();
  const { links } = block.props;
  const setLinks = (next: typeof links) => onPatch({ links: next });
  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {links.map((link, index) => (
          <li key={index} className="space-y-2 rounded-md border p-2">
            <div className="flex gap-2">
              <Select
                value={link.network}
                disabled={disabled}
                onValueChange={(network) => setLinks(links.map((entry, i) => (i === index ? { ...entry, network: network as BoundSocialNetwork } : entry)))}
              >
                <SelectTrigger aria-label={t('weldbound.editor.social.network')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BOUND_SOCIAL_NETWORKS.map((network) => (
                    <SelectItem key={network} value={network}>
                      {t(`weldbound.editor.social.networks.${network}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t('weldbound.editor.social.remove')} onClick={() => setLinks(links.filter((_, i) => i !== index))}>
                <Trash2 aria-hidden />
              </Button>
            </div>
            <Input
              type="url"
              inputMode="url"
              aria-label={t('weldbound.editor.social.url')}
              placeholder="https://"
              value={link.url}
              disabled={disabled}
              onChange={(event) => setLinks(links.map((entry, i) => (i === index ? { ...entry, url: event.target.value } : entry)))}
            />
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" disabled={disabled || links.length >= 10} onClick={() => setLinks([...links, { network: 'facebook', url: '' }])}>
        <Plus aria-hidden />
        {t('weldbound.editor.social.add')}
      </Button>
      <AlignField value={block.props.align} onChange={(align) => onPatch({ align })} disabled={disabled} />
    </div>
  );
}

interface BlockInspectorProps {
  block: BoundBlock | BoundNestedBlock | null;
  settings: BoundDocumentSettings;
  onPatchBlock: (id: string, patch: Patch) => void;
  onPatchSettings: (patch: Partial<BoundDocumentSettings>) => void;
  onColumns: (id: string, count: 2 | 3) => void;
  readOnly?: boolean;
}

export function BlockInspector({ block, settings, onPatchBlock, onPatchSettings, onColumns, readOnly = false }: Readonly<BlockInspectorProps>) {
  const t = useTranslations();
  return (
    <section aria-labelledby="weldbound-inspector-title" className="space-y-4">
      <h2 id="weldbound-inspector-title" className="text-sm font-semibold">
        {block ? t(`weldbound.editor.blocks.${block.type}`) : t('weldbound.editor.settings.title')}
      </h2>
      {block ? (
        <BlockForm block={block} disabled={readOnly} onPatch={(patch) => onPatchBlock(block.id, patch)} onColumns={(count) => onColumns(block.id, count)} />
      ) : (
        <DocumentSettingsPanel settings={settings} onPatch={onPatchSettings} disabled={readOnly} />
      )}
    </section>
  );
}

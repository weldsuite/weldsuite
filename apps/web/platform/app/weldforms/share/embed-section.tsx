/**
 * The form on the workspace's own website: how it shows there (picked from
 * pictures), its options, and beside them the code to paste and a live preview,
 * which follow every change.
 */

import { useMemo } from 'react';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { ColorField } from '@weldsuite/ui/components/color-field';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { FormField } from '@weldsuite/ui/components/form-field';
import { Input } from '@weldsuite/ui/components/input';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { RadioCards } from '@weldsuite/ui/components/radio-cards';
import { useI18n } from '@/lib/i18n/provider';
import { OptionSelect, ToggleRow } from '../components/prop-controls';
import { EmbedPicture } from './embed-pictures';
import {
  DEFAULT_EMBED_CONFIG,
  EMBED_MODES,
  EMBED_SIZES,
  EMBED_TRIGGERS,
  buildEmbedSnippet,
  buildEmbedUrl,
  hasButton,
  hasSize,
  hasTrigger,
  portalOrigin,
  type EmbedConfig,
} from './embed-snippet';
import { KeyValueRows } from './key-value-rows';
import { knownNames } from './prefill-section';

interface EmbedSectionProps {
  form: FormDetail;
  shareable: boolean;
  config: EmbedConfig;
  onConfigChange: (config: EmbedConfig) => void;
}

export function EmbedSection({ form, shareable, config, onConfigChange }: Readonly<EmbedSectionProps>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.embed;
  const patch = (next: Partial<EmbedConfig>) => onConfigChange({ ...config, ...next });

  return (
    <>
      <div className="space-y-2">
        <RadioCards
          label={ts.mode}
          value={config.mode}
          onValueChange={(mode) => patch({ mode })}
          options={EMBED_MODES.map((mode) => ({ value: mode, label: ts.modes[mode], picture: <EmbedPicture mode={mode} /> }))}
          aria-describedby="embed-mode-hint"
          className="sm:grid-cols-3 lg:grid-cols-5"
        />
        <p id="embed-mode-hint" className="text-sm text-muted-foreground">
          {ts.modeHints[config.mode]}
        </p>
      </div>

      <div className="mt-8 grid gap-8 border-t pt-8 lg:grid-cols-2">
        <EmbedOptions form={form} config={config} patch={patch} />
        <EmbedResult form={form} shareable={shareable} config={config} />
      </div>
    </>
  );
}

function EmbedOptions({ form, config, patch }: Readonly<{ form: FormDetail; config: EmbedConfig; patch: (next: Partial<EmbedConfig>) => void }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.embed;
  // The form's own hidden fields; without any, every name it knows.
  const suggestions = useMemo(() => {
    const hidden = form.definition.hidden.map((h) => h.name);
    return hidden.length > 0 ? hidden : knownNames(form);
  }, [form]);

  return (
    <div className="min-w-0 space-y-5">
      {hasSize(config.mode) && (
        <OptionSelect label={ts.size} value={config.size} options={EMBED_SIZES.map((size) => ({ value: size, label: ts.sizes[size] }))} onChange={(size) => patch({ size })} />
      )}
      {hasTrigger(config.mode) && (
        <OptionSelect
          label={ts.trigger}
          value={config.trigger}
          options={EMBED_TRIGGERS.map((trigger) => ({ value: trigger, label: ts.triggers[trigger] }))}
          onChange={(trigger) => patch({ trigger })}
        />
      )}
      {hasTrigger(config.mode) && config.trigger === 'scroll' && (
        <FormField label={ts.scrollPercent} htmlFor="embed-scroll">
          <NumberInput id="embed-scroll" min={1} max={100} value={config.scrollPercent} onValueChange={(value) => patch({ scrollPercent: value ?? Number.NaN })} className="w-40" />
        </FormField>
      )}
      {hasButton(config) && (
        <>
          <FormField label={ts.buttonText} htmlFor="embed-button-text">
            <Input id="embed-button-text" value={config.buttonText} maxLength={60} onChange={(e) => patch({ buttonText: e.target.value })} />
          </FormField>
          <FormField label={ts.buttonColor} htmlFor="embed-button-color">
            <ColorField id="embed-button-color" value={config.buttonColor} onValueChange={(buttonColor) => patch({ buttonColor })} swatchLabel={ts.buttonColor} fallback={DEFAULT_EMBED_CONFIG.buttonColor} className="w-32" />
          </FormField>
        </>
      )}
      {config.mode === 'inline' && (
        <>
          <ToggleRow id="embed-auto-height" label={ts.autoHeight} checked={config.autoHeight} onCheckedChange={(autoHeight) => patch({ autoHeight })} />
          {!config.autoHeight && (
            <FormField label={ts.height} htmlFor="embed-height">
              <NumberInput id="embed-height" min={200} value={config.height} onValueChange={(value) => patch({ height: value ?? Number.NaN })} className="w-40" />
            </FormField>
          )}
        </>
      )}
      <ToggleRow id="embed-hide" label={ts.hideAfterSubmit} checked={config.hideAfterSubmit} onCheckedChange={(hideAfterSubmit) => patch({ hideAfterSubmit })} />

      <section aria-labelledby="embed-hidden" className="space-y-3 pt-3">
        <div>
          <h3 id="embed-hidden" className="text-sm font-medium">
            {ts.hiddenTitle}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{ts.hiddenDescription}</p>
        </div>
        <KeyValueRows rows={config.hidden} onChange={(hidden) => patch({ hidden })} suggestions={suggestions} />
      </section>
    </div>
  );
}

function EmbedResult({ form, shareable, config }: Readonly<{ form: FormDetail; shareable: boolean; config: EmbedConfig }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.embed;
  const origin = portalOrigin(form.publicUrl);

  if (!shareable || !origin || !form.publicId) {
    return (
      <div className="flex min-h-60 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{ts.previewUnavailable}</div>
    );
  }

  const snippet = buildEmbedSnippet(origin, form.publicId, config);
  const previewUrl = buildEmbedUrl(origin, form.publicId, config);

  return (
    <div className="min-w-0 space-y-8">
      <section aria-labelledby="embed-code">
        <div className="flex items-center justify-between gap-2">
          <h3 id="embed-code" className="text-sm font-medium">
            {ts.snippetTitle}
          </h3>
          <CopyButton value={snippet} label={ts.snippetCopy} showLabel variant="default" copiedLabel={ts.snippetCopied} failedLabel={t.weldformsResults.common.copyFailed} />
        </div>
        <pre className="mt-2 max-h-56 overflow-auto rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
          <code>{snippet}</code>
        </pre>
        <p className="mt-2 text-sm text-muted-foreground">{ts.domainsHint}</p>
      </section>

      <section aria-labelledby="embed-preview">
        <h3 id="embed-preview" className="text-sm font-medium">
          {ts.previewTitle}
        </h3>
        <div className="mt-2 overflow-hidden rounded-lg border bg-background">
          <iframe
            key={previewUrl}
            src={previewUrl}
            title={ts.previewFrameTitle}
            className="block h-[420px] w-full"
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        </div>
      </section>
    </div>
  );
}

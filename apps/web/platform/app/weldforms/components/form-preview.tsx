/**
 * The live preview: the real renderer in `preview` mode (nothing is stored),
 * at desktop or phone width, in either layout. Conversational previews start
 * at the selected block.
 */

import { useMemo } from 'react';
import { FormRenderer } from '@weldsuite/forms-renderer';
import '@weldsuite/forms-renderer/styles.css';
import type { FormDefinition, FormLayout, FormThemeTokens } from '@weldsuite/forms-engine';
import { cn } from '@/lib/utils';
import { getRendererLabels } from '../lib/renderer-labels';

export type PreviewDevice = 'desktop' | 'phone';

interface Props {
  definition: FormDefinition;
  theme?: FormThemeTokens;
  layout?: FormLayout;
  device?: PreviewDevice;
  /** Conversational layout: open at this block (a welcome screen or ending id opens at the start). */
  startAtBlockId?: string;
  /** `all` numbers the questions as the builder's list does, skipped ones included. */
  numbering?: 'path' | 'all';
  /** Remount key; change it to restart the preview. */
  resetKey?: string;
  /** Fills its area up to the borders around it, instead of a card with space around it. The phone keeps its frame. */
  flush?: boolean;
  className?: string;
}

export function FormPreview({ definition, theme, layout, device = 'desktop', startAtBlockId, numbering, resetKey, flush = false, className }: Readonly<Props>) {
  const labels = useMemo(() => getRendererLabels(definition.presentation.language), [definition.presentation.language]);
  const effectiveLayout = layout ?? definition.presentation.layout;
  const start = effectiveLayout === 'conversational' ? startAtBlockId : undefined;

  const phone = device === 'phone';

  const preview = (
    <div
      className={cn(
        'mx-auto h-full overflow-hidden bg-background transition-[width] duration-200',
        phone && 'w-[375px] max-w-full rounded-[2rem] border-4 shadow-sm',
        !phone && 'w-full',
        !phone && !flush && 'rounded-lg border shadow-sm',
        className,
      )}
    >
      <FormRenderer
        key={`${resetKey ?? ''}:${effectiveLayout}:${start ?? ''}`}
        definition={definition}
        theme={theme}
        layout={effectiveLayout}
        labels={labels}
        mode="preview"
        embedded
        startAtBlockId={start}
        numbering={numbering}
        className="h-full"
      />
    </div>
  );

  return flush ? <div className={cn('h-full', phone && 'p-3')}>{preview}</div> : preview;
}

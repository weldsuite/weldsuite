import { useMemo, useSyncExternalStore } from 'react';
import { outline } from '@weldsuite/slides-engine';
import { useI18n } from '@/lib/i18n/provider';
import type { SlidesController } from '../model/slides-controller';
import { PanelShell } from './panel-ui';

/** The deck as text: every slide's title and what is on it, in reading order. A way through the deck for a screen reader, and a quick look for everyone. */
export function OutlinePanel({ controller: ctl }: { controller: SlidesController }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const to = t.weldslides.outline;
  // Recomputed on every content change: cheap next to laying out the slides.
  const slides = useMemo(() => outline(ctl.p), [ctl.p, ctl.contentVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PanelShell title={to.title} controller={ctl} width="w-80">
      <ol className="flex flex-col gap-3">
        {slides.map((slide) => (
          <li key={slide.id}>
            <button
              type="button"
              className={`flex w-full flex-col gap-1 rounded-lg border p-2 text-left hover:bg-accent ${ctl.slideId === slide.id ? 'border-primary' : ''}`}
              aria-current={ctl.slideId === slide.id ? 'true' : undefined}
              onClick={() => ctl.goToSlide(slide.id)}
            >
              <span className="text-xs text-muted-foreground">
                {format(to.slide, { number: slide.number })}
                {slide.hidden ? ` · ${to.hidden}` : ''}
              </span>
              <span className="font-medium">{slide.title || to.untitled}</span>
              {slide.body.length > 0 && (
                <ul className="list-disc pl-4 text-xs text-muted-foreground">
                  {slide.body.slice(0, 8).map((b) => (
                    <li key={b.elementId} className="line-clamp-2">
                      {b.text}
                    </li>
                  ))}
                </ul>
              )}
            </button>
          </li>
        ))}
      </ol>
    </PanelShell>
  );
}

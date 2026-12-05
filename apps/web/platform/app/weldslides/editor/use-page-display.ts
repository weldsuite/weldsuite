import { useMemo, useSyncExternalStore } from 'react';
import { buildDesignDisplay, buildSlideDisplay, type DisplayEnv, type Placeholder, type Presentation, type SlideDisplay } from '@weldsuite/slides-engine';
import { getFontsVersion, slideMeasurer, subscribeFonts } from '@weldsuite/slides-renderer';

/**
 * The display list of the page the canvas shows: a slide, or a layout or
 * master in the master view (its own shapes and placeholders, over the
 * master's for a layout). Rebuilt when `version` changes.
 */
export function usePageDisplay(
  presentation: Presentation,
  pageId: string,
  design: boolean,
  version: number,
  env: { prompt?: (placeholder: Placeholder) => string | null; measurer?: DisplayEnv['measurer'] },
): SlideDisplay {
  const { prompt, measurer } = env;
  const fonts = useSyncExternalStore(subscribeFonts, getFontsVersion, getFontsVersion);
  return useMemo(() => {
    const full: DisplayEnv = { mode: 'edit', prompt, measurer: measurer ?? slideMeasurer() };
    return design ? buildDesignDisplay(presentation, pageId, full) : buildSlideDisplay(presentation, pageId, full);
    // `version` stands for the presentation's content, `fonts` for loaded web fonts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, pageId, design, version, fonts, prompt, measurer]);
}

/** A layout or master as a thumbnail's display list (the filmstrip of the master view). */
export function useDesignDisplay(presentation: Presentation, designId: string, version: number): SlideDisplay {
  const fonts = useSyncExternalStore(subscribeFonts, getFontsVersion, getFontsVersion);
  return useMemo(
    () => buildDesignDisplay(presentation, designId, { mode: 'show', measurer: slideMeasurer() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presentation, designId, version, fonts],
  );
}

import { useMemo, useSyncExternalStore } from 'react';
import { buildSlideDisplay, type DisplayEnv, type Presentation, type SlideDisplay } from '@weldsuite/slides-engine';
import { getFontsVersion, slideMeasurer, subscribeFonts } from './measurer';

/**
 * A slide's display list, rebuilt when `version` changes (bump it on every
 * applied op, local or remote).
 */
export function useSlideDisplay(
  presentation: Presentation,
  slideId: string,
  version: number,
  env: Omit<DisplayEnv, 'measurer'> & { measurer?: DisplayEnv['measurer'] },
): SlideDisplay {
  const { mode, prompt, hidden, date, measurer } = env;
  const fonts = useSyncExternalStore(subscribeFonts, getFontsVersion, getFontsVersion);
  return useMemo(
    () => buildSlideDisplay(presentation, slideId, { mode, prompt, hidden, date, measurer: measurer ?? slideMeasurer() }),
    // `version` stands for the presentation's content, `fonts` for loaded web fonts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presentation, slideId, version, fonts, mode, prompt, hidden, date, measurer],
  );
}

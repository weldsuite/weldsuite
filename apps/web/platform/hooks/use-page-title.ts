import { useEffect } from 'react';

const BASE_TITLE = 'WeldSuite';

/** The text of a trail like [WeldCRM, Companies, Acme] as `Acme · Companies · WeldCRM · WeldSuite`. */
export function buildPageTitle(labels: readonly string[]): string {
  const parts: string[] = [];
  for (const label of [...labels].reverse()) {
    const text = label.trim();
    if (!text || text === BASE_TITLE || parts[parts.length - 1] === text) continue;
    parts.push(text);
  }
  return [...parts, BASE_TITLE].join(' · ');
}

// The title this hook wrote last. A page that sets its own title (a board, a
// sheet, the W-9 form) changes `document.title` to something else, which this
// hook then leaves alone, so the page-specific title wins whichever effect
// runs first.
let lastAutoTitle: string | null = null;

/**
 * Sets `document.title` from the page's breadcrumb trail. Respects titles set by
 * the page itself: only a title that is still the default, or the one this hook
 * wrote, is replaced.
 */
export function usePageTitle(labels: readonly string[]): void {
  const title = buildPageTitle(labels);
  useEffect(() => {
    const current = document.title;
    if (current !== BASE_TITLE && current !== lastAutoTitle && current !== '') return;
    document.title = title;
    lastAutoTitle = title;
    return () => {
      if (document.title === title) document.title = BASE_TITLE;
      if (lastAutoTitle === title) lastAutoTitle = null;
    };
  }, [title]);
}

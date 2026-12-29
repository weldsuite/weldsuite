import { useEffect } from 'react';

const BASE_TITLE = 'WeldSuite';

/** The text of a trail like [WeldCRM, Companies, Acme] as `Acme · Companies · WeldCRM · WeldSuite`. */
export function buildPageTitle(labels: readonly string[]): string {
  const parts: string[] = [];
  for (const label of [...labels].reverse()) {
    const text = label.trim();
    if (!text || text === BASE_TITLE || parts.at(-1) === text) continue;
    parts.push(text);
  }
  return [...parts, BASE_TITLE].join(' · ');
}

interface TitleEntry {
  title: string;
}

// The title from the trail, and those a page set for itself (an open sheet's
// name) while it is open. Kept here, never read back from `document.title`:
// a page that put back the title it found used to put back the title of a page
// that was long gone, and the tab then kept it everywhere.
let trailTitle: TitleEntry | null = null;
const ownTitles: TitleEntry[] = [];

function applyTitle(): void {
  document.title = ownTitles.at(-1)?.title ?? trailTitle?.title ?? BASE_TITLE;
}

/** Names the tab after something on the page until the returned function is called; it wins over the trail. */
export function setOwnPageTitle(title: string): () => void {
  const entry: TitleEntry = { title };
  ownTitles.push(entry);
  applyTitle();
  return () => {
    const index = ownTitles.indexOf(entry);
    if (index === -1) return;
    ownTitles.splice(index, 1);
    applyTitle();
  };
}

/** `setOwnPageTitle` while mounted: the name of an open document, sheet or board. Nothing while empty. */
export function useOwnPageTitle(title: string | null | undefined): void {
  useEffect(() => (title ? setOwnPageTitle(title) : undefined), [title]);
}

/**
 * Sets `document.title` from the page's breadcrumb trail. A title the page sets
 * itself (`useOwnPageTitle`) wins, whichever effect runs first.
 */
export function usePageTitle(labels: readonly string[]): void {
  const title = buildPageTitle(labels);
  useEffect(() => {
    const entry: TitleEntry = { title };
    trailTitle = entry;
    applyTitle();
    return () => {
      if (trailTitle !== entry) return;
      trailTitle = null;
      applyTitle();
    };
  }, [title]);
}

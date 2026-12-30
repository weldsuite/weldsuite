/** Pixels per point at 100% zoom. */
export const PX_PER_PT = 96 / 72;

/** How wide the comment cards beside the pages are, at most and at least. */
const CARDS_WIDTH = 300;
const MIN_CARDS_WIDTH = 240;
/** How far the cards are from the page. */
export const CARDS_GAP = 24;
/** Space kept between the pages or the cards and the canvas's edges. */
const EDGE = 16;
/** The smallest the pages are drawn by themselves to make room for the cards; on a phone neither fits, and the canvas scrolls. */
const MIN_FIT_ZOOM = 0.6;
/** The smallest the pages are drawn by themselves to fit beside something else on the page. */
const MIN_WRITING_ZOOM = 0.5;

/** What the canvas has beside pages this wide, for the cards. */
const besidePages = (canvasWidth: number, maxWidth: number) => canvasWidth - maxWidth - CARDS_GAP - 2 * EDGE;

/**
 * Where things go across the canvas (the scrolled area) this wide, with the
 * widest page `maxWidth` wide: the pages centred, or moved left as far as
 * the comment cards on their right need (`cards`), as in Google Docs.
 */
export function canvasLayout(canvasWidth: number, maxWidth: number, cards: boolean) {
  const span = Math.max(canvasWidth, maxWidth + 2 * EDGE);
  const centred = Math.max(EDGE, (span - maxWidth) / 2);
  const cardsWidth = Math.max(MIN_CARDS_WIDTH, Math.min(CARDS_WIDTH, besidePages(canvasWidth, maxWidth)));
  const left = cards ? Math.max(EDGE, Math.min(centred, canvasWidth - maxWidth - CARDS_GAP - cardsWidth - EDGE)) : centred;
  const shift = centred - left;
  return {
    /** Where a page this wide starts. */
    pageLeft: (width: number) => Math.max(EDGE, (span - width) / 2 - shift),
    /** Where the comment cards start. */
    cardsLeft: left + maxWidth + CARDS_GAP,
    /** How wide the cards are: narrower where there is little room. */
    cardsWidth,
    /** How wide the content is, cards included (wider than the canvas scrolls sideways). */
    width: cards ? left + maxWidth + CARDS_GAP + cardsWidth + EDGE : maxWidth + 2 * EDGE,
  };
}

/** The zoom at which pages of `pageWidth` points fit on a canvas this wide; at most 1, and 1 on a phone, where they would be too small to write on. */
export function zoomToFit(canvasWidth: number, pageWidth: number): number {
  const zoom = Math.floor(((canvasWidth - 2 * EDGE) / (pageWidth * PX_PER_PT)) * 100) / 100;
  return zoom >= MIN_WRITING_ZOOM ? Math.min(1, zoom) : 1;
}

/** The zoom at which pages of `pageWidth` points leave room for the cards on a canvas this wide: 1 when they do at 100%, or could not. */
export function zoomBesideCards(canvasWidth: number, pageWidth: number): number {
  const room = canvasWidth - CARDS_GAP - 2 * EDGE - MIN_CARDS_WIDTH;
  const zoom = Math.floor((room / (pageWidth * PX_PER_PT)) * 100) / 100;
  return zoom >= MIN_FIT_ZOOM ? Math.min(1, zoom) : 1;
}

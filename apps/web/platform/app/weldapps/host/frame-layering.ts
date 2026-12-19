/**
 * Stacking order of a shown WeldApp frame. The frames are portalled into
 * `<body>` (`frame-layer.tsx`), so they must sit above the shell's `<main>`
 * (`relative z-10`, which makes the whole page one layer) or the page's slot
 * paints over them, and below the sticky headers (`z-40`) and every
 * portalled overlay (dialogs, menus and sheets at `z-50`).
 */
export const FRAME_Z_INDEX = 20;

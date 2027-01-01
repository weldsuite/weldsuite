import type { MenuIcon } from '../../shared/menu';

/** Lucide's, the ones the platform's own menus use, and the two a tab shows without an icon of its own. */
const FOLDER = 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z';
const COPY = '<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />';

const SHAPES: Readonly<Record<MenuIcon | 'check' | 'more', string>> = {
  'new-tab': '<path d="M5 12h14M12 5v14" />',
  duplicate: COPY,
  pin: '<path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />',
  unpin:
    '<path d="M12 17v5" /><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89" /><path d="m2 2 20 20" /><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11" />',
  window: '<rect x="2" y="4" width="20" height="16" rx="2" /><path d="M10 4v4M2 8h20M6 4v4" />',
  reload: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />',
  // The title bar's own button for it (titlebar/index.html).
  browser: '<path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" /><path d="m21 3-9 9" /><path d="M15 3h6v6" />',
  'add-to-group': `<path d="M12 10v6M9 13h6" /><path d="${FOLDER}" />`,
  'leave-group': `<path d="M9 13h6" /><path d="${FOLDER}" />`,
  'close-group': `<path d="${FOLDER}" /><path d="m9.5 10.5 5 5M14.5 10.5l-5 5" />`,
  groups:
    '<path d="M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6z" /><path d="M3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1" />',
  close: '<path d="M18 6 6 18M6 6l12 12" />',
  'close-others': `<path d="m12 12 6 6M12 18l6-6" />${COPY}`,
  reopen: '<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />',
  weldsuite:
    '<g stroke="none" transform="scale(0.09594)"><path d="M184.56 0v65.6H65.6v118.96C29.37 184.56 0 155.19 0 118.96V65.6C0 29.37 29.37 0 65.6 0z" fill="#5492ff" /><path d="M65.6 250.16v-65.6h118.96V65.6c36.23 0 65.6 29.37 65.6 65.6v53.36c0 36.23-29.37 65.6-65.6 65.6z" fill="#3673ed" /></g>',
  website:
    '<circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9s.5-6 3.5-9" />',
  check: '<path d="M20 6 9 17l-5-5" />',
  more: '<path d="m9 18 6-6-6-6" />',
};

export function iconMarkup(icon: keyof typeof SHAPES): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${SHAPES[icon]}</svg>`;
}

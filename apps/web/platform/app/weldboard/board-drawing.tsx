/** The empty list's picture: a board with a few shapes on it. */
export function BoardDrawing() {
  return (
    <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="14" y="14" width="92" height="92" rx="6" className="fill-white dark:fill-white/[0.03]" />
      <rect x="14" y="14" width="92" height="92" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
      <rect x="30" y="36" width="28" height="20" rx="3" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" fill="none" opacity="0.6" />
      <circle cx="80" cy="52" r="12" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" fill="none" opacity="0.5" />
      <line x1="34" y1="78" x2="68" y2="78" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.4" />
      <path d="M72 70 L86 86" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.35" />
    </svg>
  );
}

/** A grid of cells with a header row, drawn inside an empty state's illustration. */
export function SheetDrawing() {
  return (
    <svg aria-hidden="true" width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="14" y="20" width="92" height="80" rx="6" className="fill-white dark:fill-white/[0.03]" />
      <rect x="14" y="20" width="92" height="80" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
      <line x1="14" y1="38" x2="106" y2="38" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.7" />
      <line x1="14" y1="58" x2="106" y2="58" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1" opacity="0.5" />
      <line x1="14" y1="78" x2="106" y2="78" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1" opacity="0.5" />
      <line x1="40" y1="20" x2="40" y2="100" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.6" />
      <line x1="73" y1="20" x2="73" y2="100" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1" opacity="0.4" />
    </svg>
  );
}

import { EmptyStateIllustration } from '@/components/entity-list';

/** A form with two questions and its button, for the pages that have nothing to show yet. */
export function FormsIllustration() {
  return (
    <EmptyStateIllustration>
      <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="24" y="12" width="72" height="96" rx="6" className="fill-white dark:fill-white/[0.03]" />
        <rect x="24" y="12" width="72" height="96" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
        <line x1="36" y1="30" x2="72" y2="30" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.6" />
        <rect x="36" y="38" width="48" height="10" rx="2" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" fill="none" opacity="0.5" />
        <line x1="36" y1="60" x2="64" y2="60" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.6" />
        <rect x="36" y="68" width="48" height="10" rx="2" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" fill="none" opacity="0.5" />
        <rect x="36" y="88" width="20" height="8" rx="2" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" fill="none" opacity="0.4" />
      </svg>
    </EmptyStateIllustration>
  );
}

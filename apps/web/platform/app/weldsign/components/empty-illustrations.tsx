import type { ReactNode } from 'react';
import { EmptyStateIllustration } from '@/components/entity-list';

const LINE = 'stroke-gray-300 dark:stroke-white/20';

/** A page on the dotted background the other apps' empty lists have. */
function Page({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <EmptyStateIllustration>
      <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="24" y="12" width="72" height="96" rx="6" className="fill-white stroke-gray-200 dark:fill-white/[0.03] dark:stroke-white/15" />
        <line x1="36" y1="30" x2="72" y2="30" className={LINE} strokeWidth="1.5" opacity="0.6" />
        <line x1="36" y1="40" x2="84" y2="40" className={LINE} strokeWidth="1.5" opacity="0.5" />
        <line x1="36" y1="50" x2="78" y2="50" className={LINE} strokeWidth="1.5" opacity="0.5" />
        {children}
      </svg>
    </EmptyStateIllustration>
  );
}

/** A page with a signature on its line. */
export function SignatureIllustration() {
  return (
    <Page>
      <path d="M38 84c5-14 11-19 12-13s-6 15-2 14 7-12 10-11-2 9 2 8 5-6 8-5 3 5 11 1" className={LINE} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="36" y1="93" x2="84" y2="93" className={LINE} strokeWidth="1.5" opacity="0.6" />
    </Page>
  );
}

/** A page with the places its signers still fill in. */
export function SignTemplateIllustration() {
  return (
    <Page>
      <rect x="36" y="62" width="48" height="12" rx="2" className={LINE} strokeWidth="1.5" strokeDasharray="3 3" opacity="0.7" />
      <rect x="36" y="82" width="28" height="12" rx="2" className={LINE} strokeWidth="1.5" strokeDasharray="3 3" opacity="0.7" />
    </Page>
  );
}

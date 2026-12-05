import * as React from 'react';
import { cn } from '@weldsuite/ui/lib/utils';

export interface FloatingNoticeStackProps {
  /**
   * Notices to stack, usually `InfoBanner`s. A child that renders nothing
   * leaves no gap, and with no visible child the stack itself is hidden.
   */
  children?: React.ReactNode;

  /**
   * Accessible name of the region, so a screen reader can find the notices
   * (for example "Notices"). Passed in because library components hold no
   * translations.
   */
  label: string;

  className?: string;
}

/**
 * FloatingNoticeStack - one fixed, centred column at the bottom of the
 * viewport for app-wide notices (licence, billing, partner status).
 *
 * It floats instead of taking a bar's height, so module pages keep their
 * layout, and it is the single place those notices live, so two of them at
 * once stack instead of overlapping. Each child is capped at a readable width
 * and stays clickable while the gaps around it let clicks through to the page.
 * Notices are persistent (nothing times out) and never take focus; their
 * dismiss buttons are ordinary keyboard-focusable buttons inside the region.
 *
 * @example
 * <FloatingNoticeStack label="Notices">
 *   <InfoBanner variant="warning" dismissible>Your licence expires soon.</InfoBanner>
 * </FloatingNoticeStack>
 */
export function FloatingNoticeStack({ children, label, className }: Readonly<FloatingNoticeStackProps>) {
  return (
    <section
      aria-label={label}
      data-slot="floating-notice-stack"
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-4 z-40 flex flex-col items-center gap-2 px-4 empty:hidden',
        '*:pointer-events-auto *:w-full *:max-w-2xl *:shadow-lg',
        className,
      )}
    >
      {children}
    </section>
  );
}

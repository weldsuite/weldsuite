import type { ElementType, ReactNode } from 'react'
import { cn } from '@weldsuite/ui/lib/utils'

/**
 * The heading of the step on screen. The flow moves focus to the one marked
 * `data-step-heading` whenever the step changes (components/booking-flow.tsx),
 * so a keyboard or screen reader user lands on what is new.
 */
export function StepHeading({
  as: Tag = 'h1',
  className,
  children,
  id,
}: Readonly<{ as?: ElementType; className?: string; children: ReactNode; id?: string }>) {
  return (
    <Tag id={id} data-step-heading="" tabIndex={-1} className={cn('outline-none text-balance', className)}>
      {children}
    </Tag>
  )
}

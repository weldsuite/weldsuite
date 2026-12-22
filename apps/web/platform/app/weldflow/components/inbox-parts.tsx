/**
 * The pieces WeldFlow's inbox pages (My reviews, Intake) take from WeldMail's
 * reading pane: its action buttons and links, label chips, the sent date, section titles
 * and the empty pane.
 */

import type { ComponentProps, ReactNode } from 'react';
import { isThisYear, isToday } from 'date-fns';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyStateIllustration } from '@/components/entity-list';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';

/** The reading pane's text column: lined up with the name after the sender's avatar. */
export const INBOX_INDENT = 'pl-[calc(0.75rem+40px)] pr-3 md:pl-[calc(1rem+40px)] md:pr-4';

/** WeldMail's Reply / Forward buttons. */
const ACTION_BUTTON_CLASS =
  'flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2';

export function InboxActionButton({
  icon: Icon,
  label,
  className,
  ...props
}: Readonly<Omit<ComponentProps<typeof Button>, 'children' | 'variant'> & { icon?: LucideIcon; label: string }>) {
  return (
    <Button type="button" variant="ghost" className={cn(ACTION_BUTTON_CLASS, className)} {...props}>
      {Icon ? <Icon className="size-4" aria-hidden /> : null}
      <span className="text-sm">{label}</span>
    </Button>
  );
}

/** An action that goes somewhere (another page), drawn as WeldMail's Reply / Forward buttons. */
export function InboxActionLink({
  icon: Icon,
  label,
  href,
  className,
  ...props
}: Readonly<Omit<ComponentProps<typeof Link>, 'children' | 'href'> & { href: string; icon?: LucideIcon; label: string }>) {
  return (
    <Button asChild variant="ghost" className={cn(ACTION_BUTTON_CLASS, className)}>
      <Link href={href} {...props}>
        {Icon ? <Icon className="size-4" aria-hidden /> : null}
        <span className="text-sm">{label}</span>
      </Link>
    </Button>
  );
}

/**
 * The bar of action buttons under the message. Inside the scroll area it sticks
 * to the bottom once the message is long, lined up with the text; `pinned`
 * puts it below the scroll area instead, at the bottom of the pane however
 * short the message is, under a rule and lined up with the sender's avatar.
 */
export function InboxActionBar({ children, pinned = false }: Readonly<{ children: ReactNode; pinned?: boolean }>) {
  return (
    <div
      className={cn(
        'bg-white py-3 dark:bg-background',
        pinned ? 'flex-shrink-0 border-t border-gray-200 px-3 dark:border-border md:px-4' : cn('sticky -bottom-px z-10 border-t border-transparent', INBOX_INDENT),
      )}
    >
      <div className="flex flex-wrap items-center justify-start gap-2">{children}</div>
    </div>
  );
}

/** A label chip in its colour, as WeldMail colours its labels. */
export function InboxChip({ label, color }: Readonly<{ label: string; color: string }>) {
  return (
    <span className="whitespace-nowrap rounded px-2 py-0.5 text-[12px] font-medium" style={{ backgroundColor: `${color}15`, color }}>
      {label}
    </span>
  );
}

/** When it was sent: the time today, the day this year, the full date before. */
export function InboxDate({ value }: Readonly<{ value: string }>) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  let pattern = 'd MMM yyyy, p';
  if (isToday(date)) pattern = 'p';
  else if (isThisYear(date)) pattern = 'd MMM, p';
  return (
    <span className="whitespace-nowrap text-xs text-muted-foreground" title={formatLocalized(date, 'PPpp')}>
      {formatLocalized(date, pattern)}
    </span>
  );
}

export function InboxSection({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** WeldMail's empty reading pane, with the WeldFlow mark. */
export function InboxEmptyPane({ title, description }: Readonly<{ title: string; description: string }>) {
  return (
    <div className="hidden h-full flex-col items-center justify-center px-6 text-center md:flex">
      <EmptyStateIllustration>
        <span
          aria-hidden="true"
          className="block aspect-[622/821] w-14 bg-muted-foreground/20 [mask:url(/assets/images/weldflow/icon.svg)_center/contain_no-repeat]"
        />
      </EmptyStateIllustration>
      <h3 className="mb-1.5 text-[15px] font-semibold text-foreground">{title}</h3>
      <p className="max-w-[320px] text-sm leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

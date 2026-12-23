import * as React from 'react';
import { cn } from '@weldsuite/ui/lib/utils';

/**
 * A page where something is bought, laid out like WeldHost's domain
 * registration: the page on a muted background, and the order summary in a
 * column on the right with the total and the buttons pinned to its bottom.
 *
 *   ┌ title ─────────────────────────┬ summary title ──┐
 *   │ subtitle                       │ summary         │
 *   │ the page (children)            │                 │
 *   │                                ├─────────────────┤
 *   │                                │ footer: total,  │
 *   │                                │ buttons         │
 *   └────────────────────────────────┴─────────────────┘
 *
 * The column sits beside the page once the layout is wide enough (a container
 * query, since side panels take part of the window), else below it in the
 * same scroll. The summary is rendered once, so its buttons exist once.
 */
function CheckoutLayout({
  title,
  subtitle,
  summaryTitle,
  summary,
  footer,
  className,
  children,
}: Readonly<{
  /** The page's heading. */
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** The heading of the summary column ("Purchase summary"). */
  summaryTitle: React.ReactNode;
  /** What is being bought. Beside the page it scrolls on its own. */
  summary?: React.ReactNode;
  /** Pinned to the bottom of the summary column: the total and the buttons. */
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}>) {
  const summaryHeadingId = React.useId();
  return (
    <div data-slot="checkout-layout" className={cn('@container h-full min-h-0 flex-1', className)}>
      <div className="flex h-full min-h-0 flex-col overflow-y-auto @4xl:flex-row @4xl:overflow-hidden">
        <div className="shrink-0 bg-muted/30 @4xl:min-h-0 @4xl:min-w-0 @4xl:flex-1 @4xl:shrink @4xl:overflow-y-auto">
          <div className="container mx-auto max-w-[1600px] space-y-4 px-4 pt-5 pb-6 md:px-6 md:pt-6 @4xl:pb-20">
            <div className="space-y-2">
              <h1 className="text-xl font-semibold md:text-2xl">{title}</h1>
              {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
            </div>
            {children}
          </div>
        </div>

        <aside
          aria-labelledby={summaryHeadingId}
          className="flex shrink-0 flex-col border-t border-border bg-background @4xl:w-[340px] @4xl:border-t-0 @4xl:border-l @6xl:w-[400px]"
        >
          {/* The platform's 53px header row, like the list toolbars and the WeldAgent panel. */}
          <div className="flex h-[53px] shrink-0 items-center border-b border-border px-4">
            <h2 id={summaryHeadingId} className="truncate text-[15px] font-medium">
              {summaryTitle}
            </h2>
          </div>
          {/* Beside the page it also pushes the footer down; below the page an empty summary takes no room. */}
          <div
            className={cn(
              'space-y-6 px-4 pt-6 pb-4 @4xl:block @4xl:min-h-0 @4xl:flex-1 @4xl:overflow-y-auto',
              !summary && 'hidden',
            )}
          >
            {summary}
          </div>
          {footer ? <div className="border-t border-border p-4">{footer}</div> : null}
        </aside>
      </div>
    </div>
  );
}

/** A label and its value on one line of the summary ("Every month · 250 tokens"). */
function CheckoutSummaryRow({
  label,
  className,
  children,
}: Readonly<{ label: React.ReactNode; className?: string; children: React.ReactNode }>) {
  return (
    <div data-slot="checkout-summary-row" className={cn('flex items-baseline justify-between gap-4 text-sm', className)}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

export { CheckoutLayout, CheckoutSummaryRow };

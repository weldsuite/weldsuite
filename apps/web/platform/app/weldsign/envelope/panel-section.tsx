import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';

interface PanelSectionProps {
  title: string;
  /** Shows on hovering the title. */
  description?: string;
  /** On the title's line, at the right: the section's add button, or what it waits for. */
  action?: ReactNode;
  children?: ReactNode;
}

/** One part of a request's side panel: a plain title with its action beside it. Without content it is just that line. */
export function PanelSection({ title, description, action, children }: Readonly<PanelSectionProps>) {
  const heading = <h2 className="w-fit shrink-0 text-sm font-semibold">{title}</h2>;
  return (
    <section aria-label={title} className="border-b border-border px-5 py-3 last:border-b-0">
      <div className="flex min-h-8 items-center justify-between gap-3">
        {description ? (
          <Tooltip>
            <TooltipTrigger asChild>{heading}</TooltipTrigger>
            <TooltipContent side="top" align="start" className="max-w-xs">
              {description}
            </TooltipContent>
          </Tooltip>
        ) : (
          heading
        )}
        {action}
      </div>
      <div className="mt-2 flex flex-col gap-4 pb-2 empty:hidden">{children}</div>
    </section>
  );
}

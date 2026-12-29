import { useId, type ReactNode } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { Alert, AlertDescription } from '@weldsuite/ui/components/alert';
import { cn } from '@/lib/utils';

interface StepCardProps {
  /** The number shown in the circle. */
  step: number;
  title: string;
  description: string;
  /** Replaces the number with a check mark. */
  done?: boolean;
  /** A status badge at the end of the header. */
  badge?: ReactNode;
  children: ReactNode;
}

/**
 * One numbered step of the setup, without a card: the step's circle with a
 * line down to the next step, and beside it the header (with the step's state)
 * and the body. Steps are stacked with no gap between them; each step's own
 * bottom padding spaces them, so the line runs from circle to circle. The last
 * step in its stack has no line.
 */
export function StepCard({ step, title, description, done = false, badge, children }: Readonly<StepCardProps>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="group/step flex gap-4">
      <div className="flex flex-col items-center">
        <div
          aria-hidden="true"
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
            done ? 'border-emerald-600 bg-emerald-600 text-white' : 'text-muted-foreground',
          )}
        >
          {done ? <Check className="h-3.5 w-3.5" /> : step}
        </div>
        <div aria-hidden="true" className="my-2 w-px flex-1 bg-border group-last/step:hidden" />
      </div>
      <div className="min-w-0 flex-1 pb-10 group-last/step:pb-0">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          {/* A long badge (the provider's name) goes under the text instead of crushing it. */}
          <div className="min-w-0 flex-1 basis-72">
            <h2 id={headingId} className="text-base font-semibold">
              {title}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          </div>
          {badge && <div className="flex max-w-full min-w-0 [&>*]:min-w-0 [&>*]:whitespace-normal [&>*]:break-words">{badge}</div>}
        </div>
        <div className="mt-4 space-y-4">{children}</div>
      </div>
    </section>
  );
}

/** Why a step can't start yet ("Connect your identity provider first"): a quiet line, not a box. */
export function StepNotice({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/** A failed action, shown where it happened until the next attempt. */
export function InlineError({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}


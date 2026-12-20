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
 * One numbered step of the setup: a plain section, as on the other settings
 * pages, with the step's number (a check once done) before its title. The page
 * draws a hairline between the steps.
 */
export function StepCard({ step, title, description, done = false, badge, children }: Readonly<StepCardProps>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-4 py-8 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex w-4 justify-center text-sm font-normal tabular-nums',
                done ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
              )}
            >
              {done ? <Check className="h-4 w-4" /> : step}
            </span>
            {title}
          </h2>
          <p className="pl-6 text-sm text-muted-foreground">{description}</p>
        </div>
        {badge}
      </div>
      <div className="space-y-4 pl-6">{children}</div>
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


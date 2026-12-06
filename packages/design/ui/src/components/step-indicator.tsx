import { Check } from 'lucide-react';
import { cn } from '@weldsuite/ui/lib/utils';

export interface StepIndicatorStep {
  /** Stable key of the step. */
  id: string;
  label: string;
  /** Shown under a step that needs attention (a problem was found in it). */
  attention?: boolean;
}

export interface StepIndicatorProps {
  steps: readonly StepIndicatorStep[];
  /** Id of the step the person is on. */
  current: string;
  /** Accessible name of the navigation landmark ("Progress"). */
  label: string;
  /** Spoken after the label of a step that is done and of one that needs attention. */
  completedLabel: string;
  attentionLabel: string;
  /** Makes the steps before the current one buttons that go back to them. */
  onSelect?: (id: string) => void;
  className?: string;
}

/**
 * The steps of a multi-page form in order, with the current one marked
 * (`aria-current="step"`), the finished ones checked and, when `onSelect` is
 * given, reachable. The steps are an ordered list inside a labelled `nav`.
 */
export function StepIndicator({
  steps,
  current,
  label,
  completedLabel,
  attentionLabel,
  onSelect,
  className,
}: Readonly<StepIndicatorProps>) {
  const currentIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === current),
  );

  return (
    <nav aria-label={label} className={className}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {steps.map((step, index) => {
          const done = index < currentIndex;
          const active = index === currentIndex;
          const reachable = Boolean(onSelect) && done;
          const marker = (
            <span
              aria-hidden="true"
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
                done && 'border-primary bg-primary text-primary-foreground',
                active && 'border-primary text-primary',
                !done && !active && 'border-border text-muted-foreground',
                step.attention && 'border-destructive text-destructive',
              )}
            >
              {done && !step.attention ? <Check className="size-3.5" /> : index + 1}
            </span>
          );
          const text = (
            <span className={cn('text-sm', active ? 'font-medium' : 'text-muted-foreground')}>
              {step.label}
              {done && <span className="sr-only"> ({completedLabel})</span>}
              {step.attention && <span className="sr-only"> ({attentionLabel})</span>}
            </span>
          );

          return (
            <li key={step.id} aria-current={active ? 'step' : undefined} className="flex items-center gap-2">
              {reachable ? (
                <button
                  type="button"
                  onClick={() => onSelect?.(step.id)}
                  className="flex items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {marker}
                  {text}
                </button>
              ) : (
                <span className="flex items-center gap-2">
                  {marker}
                  {text}
                </span>
              )}
              {index < steps.length - 1 && (
                <span aria-hidden="true" className={cn('h-px w-4 bg-border sm:w-8', done && 'bg-primary')} />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

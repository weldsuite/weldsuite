/**
 * Beside an answer: what was asked, what the assistant adds in words, other
 * things worth asking and a field for something else. App-neutral.
 */
import type { ReactNode } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { AppIcon } from '@/components/app-icon';
import { cn } from '@/lib/utils';

export interface AskPanelProps {
  title: string;
  question: string | null;
  explanation: string | null;
  suggestionsTitle: string;
  suggestions: ReadonlyArray<{ key: string; label: string }>;
  onSuggest: (key: string) => void;
  busy?: boolean;
  /** Said while an answer is being made. */
  busyLabel: string;
  error?: string | null;
  /** The field; left out where the deployment has no AI. */
  composer?: ReactNode;
  className?: string;
}

export function AskPanel({
  title,
  question,
  explanation,
  suggestionsTitle,
  suggestions,
  onSuggest,
  busy = false,
  busyLabel,
  error,
  composer,
  className,
}: Readonly<AskPanelProps>) {
  return (
    <aside aria-label={title} className={cn('flex min-h-0 flex-col border-t bg-muted/20 lg:border-l lg:border-t-0', className)}>
      <h2 className="flex items-center gap-2 border-b px-4 py-3 text-sm font-medium">
        <span aria-hidden="true">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        {title}
      </h2>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm">
        {question ? <p className="ml-auto w-fit max-w-[90%] rounded-2xl bg-accent px-3.5 py-2.5 leading-relaxed">{question}</p> : null}
        <div role="status" className="leading-relaxed">
          {busy ? <span className="animate-pulse text-muted-foreground">{busyLabel}</span> : explanation}
        </div>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        {suggestions.length > 0 ? (
          <div className="space-y-2">
            <p className="text-[13px] text-muted-foreground">{suggestionsTitle}</p>
            <ul className="flex flex-col items-start gap-1.5">
              {suggestions.map((suggestion) => (
                <li key={suggestion.key}>
                  <Button variant="outline" size="sm" disabled={busy} className="h-auto min-h-8 whitespace-normal py-1 text-left pointer-coarse:min-h-11" onClick={() => onSuggest(suggestion.key)}>
                    {suggestion.label}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {composer ? <div className="shrink-0 px-3 pb-3">{composer}</div> : null}
    </aside>
  );
}

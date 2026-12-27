import { useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Field, FieldDescription, FieldError, FieldLabel } from '@weldsuite/ui/components/field';
import { Input } from '@weldsuite/ui/components/input';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  MAX_BLOCKED_NAME_WORD_LENGTH,
  MAX_BLOCKED_NAME_WORDS,
} from '@weldsuite/app-api-client/schemas/meeting-settings';
import { useMeetingSettings, useUpdateMeetingSettings } from '@/hooks/queries/use-meeting-settings-queries';
import { useI18n } from '@/lib/i18n/provider';

/** The entries typed: one, or several separated by commas or pasted on their own lines. */
function parseWords(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((word) => word.trim())
    .filter(Boolean);
}

/**
 * The words guests can't have in the name they join a meeting with
 * (`/api/meeting-settings`). Adding or removing a word saves at once. The
 * server matches whole words, whatever their capitals and accents.
 */
export function BlockedNameWords() {
  const { t } = useI18n();
  const tb = t.settings.weldmeet.blockedNames;
  const { can } = usePermissions();
  const canManage = can('settings:manage');
  const { data, isLoading, isError, refetch } = useMeetingSettings();
  const update = useUpdateMeetingSettings();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (isLoading) return <InlineSpinner />;
  if (isError || !data) return <ErrorState message={tb.loadFailed} onRetry={() => void refetch()} />;

  const words = data.blockedNameWords;

  const save = (blockedNameWords: string[], onSaved?: () => void) => {
    update.mutate(
      { blockedNameWords },
      {
        onSuccess: () => {
          onSaved?.();
          toast.success(tb.saved);
        },
        onError: () => toast.error(tb.saveFailed),
      },
    );
  };

  /** Why the entries can't be added, or null. */
  const problemWith = (entries: string[]): string | null => {
    if (entries.length === 0 || entries.some((word) => !/[\p{L}\p{N}]/u.test(word))) return tb.invalid;
    if (entries.some((word) => word.length > MAX_BLOCKED_NAME_WORD_LENGTH)) {
      return tb.tooLong.replace('{count}', String(MAX_BLOCKED_NAME_WORD_LENGTH));
    }
    const known = new Set(words.map((word) => word.toLowerCase()));
    if (entries.every((word) => known.has(word.toLowerCase()))) return tb.duplicate;
    if (words.length + entries.length > MAX_BLOCKED_NAME_WORDS) {
      return tb.tooMany.replace('{count}', String(MAX_BLOCKED_NAME_WORDS));
    }
    return null;
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (update.isPending) return;
    const entries = parseWords(text);
    const problem = problemWith(entries);
    setError(problem);
    if (problem) {
      inputRef.current?.focus();
      return;
    }
    save([...words, ...entries], () => setText(''));
  };

  const remove = (word: string) => {
    save(
      words.filter((other) => other !== word),
      // The button that had focus is gone.
      () => inputRef.current?.focus(),
    );
  };

  return (
    <SettingsSection title={tb.title} description={tb.description}>
      {canManage && (
        <form noValidate onSubmit={add}>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="blocked-name-word">{tb.label}</FieldLabel>
            <div className="flex gap-2">
              <Input
                ref={inputRef}
                id="blocked-name-word"
                name="word"
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setError(null);
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'blocked-name-word-error blocked-name-word-hint' : 'blocked-name-word-hint'}
              />
              <Button type="submit" disabled={update.isPending}>
                {tb.add}
              </Button>
            </div>
            {error && <FieldError id="blocked-name-word-error">{error}</FieldError>}
            <FieldDescription id="blocked-name-word-hint">{tb.hint}</FieldDescription>
          </Field>
        </form>
      )}
      {words.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tb.empty}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label={tb.listLabel}>
          {words.map((word) => (
            <li key={word} className="max-w-full">
              <Badge variant="secondary" className="max-w-full gap-1 text-sm font-normal">
                <span className="truncate">{word}</span>
                {canManage && (
                  <button
                    type="button"
                    className="-mr-1 rounded-full p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    aria-label={tb.remove.replace('{word}', word)}
                    disabled={update.isPending}
                    onClick={() => remove(word)}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}

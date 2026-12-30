/**
 * "What I may do": the tasks a fixed rule may do alone, the ones that always
 * wait for a yes, and who gets the questions. App-neutral: every word comes
 * from the props, every choice is handed back at once.
 */
import { useId, type ReactNode } from 'react';
import type { AssistantMode } from '@weldsuite/app-api-client/schemas/app-assistant';
import { Badge } from '@weldsuite/ui/components/badge';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';

export interface AssistantTaskRow {
  key: string;
  title: string;
  hint?: string;
  mode: AssistantMode;
  /** A limit that goes with it, under the hint. */
  extra?: ReactNode;
}

export interface AssistantAlwaysRow {
  key: string;
  title: string;
  hint?: string;
}

export interface AssistantSettingsLabels {
  justDoIt: string;
  askMe: string;
  /** Heads the list of what a person always decides. */
  alwaysTitle: string;
  asksEveryTime: string;
}

export interface AssistantSettingsCardProps {
  title: string;
  description: string;
  tasks: readonly AssistantTaskRow[];
  always: readonly AssistantAlwaysRow[];
  labels: AssistantSettingsLabels;
  canEdit: boolean;
  onModeChange: (key: string, mode: AssistantMode) => void;
}

const ROW = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3 first:border-t-0';

export function AssistantSettingsCard({ title, description, tasks, always, labels, canEdit, onModeChange }: Readonly<AssistantSettingsCardProps>) {
  const headingId = useId();
  const alwaysId = useId();
  const modes = [
    { value: 'auto', label: labels.justDoIt },
    { value: 'ask', label: labels.askMe },
  ] as const;
  return (
    <div className="space-y-6" data-testid="assistant-settings">
      <section aria-labelledby={headingId} className="space-y-3">
        <div className="space-y-1">
          <h2 id={headingId} className="text-xl font-medium tracking-tight">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <ul className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
          {tasks.map((task) => (
            <li key={task.key} className={ROW}>
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <p className="text-[15px] font-medium">{task.title}</p>
                {task.hint ? <p className="text-[13px] text-muted-foreground">{task.hint}</p> : null}
                {task.extra}
              </div>
              {canEdit ? (
                <SegmentedControl ariaLabel={task.title} size="default" options={modes} value={task.mode} onChange={(mode) => onModeChange(task.key, mode)} />
              ) : (
                <span className="text-sm text-muted-foreground">{task.mode === 'auto' ? labels.justDoIt : labels.askMe}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {always.length > 0 ? (
        <section aria-labelledby={alwaysId} className="space-y-3">
          <h3 id={alwaysId} className="text-[15px] font-medium">{labels.alwaysTitle}</h3>
          <ul className="overflow-hidden rounded-2xl border bg-muted/30">
            {always.map((row) => (
              <li key={row.key} className={ROW}>
                <div className="min-w-0 flex-1 basis-60 space-y-1">
                  <p className="text-[15px] font-medium">{row.title}</p>
                  {row.hint ? <p className="text-[13px] text-muted-foreground">{row.hint}</p> : null}
                </div>
                <Badge variant="secondary">{labels.asksEveryTime}</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export interface AssistantPeopleCardProps {
  title: string;
  areas: ReadonlyArray<{ key: string; label: string }>;
  people: Readonly<Record<string, readonly string[]>>;
  members: ReadonlyArray<{ value: string; label: string }>;
  /** Shown when nobody is picked: everybody gets the question. */
  placeholder: string;
  searchPlaceholder: string;
  canEdit: boolean;
  onPeopleChange: (key: string, ids: string[]) => void;
  /** After how long a question is for everybody. */
  fallback: {
    label: string;
    value: number;
    options: ReadonlyArray<{ value: number; label: string }>;
    onChange: (value: number) => void;
  };
}

export function AssistantPeopleCard({
  title,
  areas,
  people,
  members,
  placeholder,
  searchPlaceholder,
  canEdit,
  onPeopleChange,
  fallback,
}: Readonly<AssistantPeopleCardProps>) {
  const headingId = useId();
  const fallbackId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h3 id={headingId} className="text-[15px] font-medium">{title}</h3>
      <ul className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        {areas.map((area) => (
          <li key={area.key} className={ROW}>
            <span className="min-w-0 flex-1 basis-48 text-[15px]">{area.label}</span>
            <div className="w-full sm:w-64">
              <MultiSelect
                aria-label={area.label}
                options={[...members]}
                value={[...(people[area.key] ?? [])]}
                placeholder={placeholder}
                searchPlaceholder={searchPlaceholder}
                disabled={!canEdit}
                onChange={(ids) => onPeopleChange(area.key, ids)}
              />
            </div>
          </li>
        ))}
        <li className={ROW}>
          <label htmlFor={fallbackId} className="min-w-0 flex-1 basis-48 text-[15px]">{fallback.label}</label>
          <Select value={String(fallback.value)} disabled={!canEdit} onValueChange={(value) => fallback.onChange(Number(value))}>
            <SelectTrigger id={fallbackId} className="w-full sm:w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {fallback.options.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </li>
      </ul>
    </section>
  );
}

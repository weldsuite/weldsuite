/**
 * Automatic reminders of a request or a template: a ready-made schedule from a
 * menu, or the sender's own, with a line saying on which days they go out.
 * It saves through the callback it is given, like the rest of the settings.
 */

import { useEffect, useState } from 'react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@weldsuite/ui/components/input-group';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import type { PluralForms } from '@weldsuite/i18n/plural';
import type { SignSettingsInput } from '@/hooks/queries/use-weldsign-queries';
import { listText } from '@/lib/i18n/list-text';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { NO_REMINDERS, REMINDER_PRESETS, reminderDays, reminderModeOf, type ReminderMode, type ReminderPreset, type ReminderValues } from '../lib/reminders';

const PRESETS = Object.keys(REMINDER_PRESETS) as ReminderPreset[];

interface ReminderSettingsProps {
  settings: ReminderValues;
  editable: boolean;
  save: (input: SignSettingsInput) => void;
  /** Without a box around it: how a request's panel shows them. */
  plain?: boolean;
}

export function ReminderSettings({ settings, editable, save, plain = false }: Readonly<ReminderSettingsProps>) {
  const { t, format, plural } = useI18n();
  const tr = t.weldsign.editor.review.reminderSettings;
  // Stays on "Custom" while the numbers happen to be those of a ready-made schedule.
  const [customizing, setCustomizing] = useState(false);
  const saved = reminderModeOf(settings);
  const mode = customizing && saved !== 'off' ? 'custom' : saved;

  /** "After 3, 6 and 9 days", in the words of `forms`. */
  const inDays = (values: ReminderValues, forms: PluralForms) => {
    const days = reminderDays(values);
    return format(plural(days.at(-1) ?? 0, forms), { days: listText(days.map(String)) });
  };

  const choose = (next: ReminderMode) => {
    setCustomizing(next === 'custom');
    if (next === 'off') save(NO_REMINDERS);
    else if (next !== 'custom') save(REMINDER_PRESETS[next]);
    // The sender's own schedule starts from the one it replaces.
    else if (saved === 'off') save(REMINDER_PRESETS.standard);
  };

  return (
    <section className={cn('flex flex-col gap-1', !plain && 'rounded-lg border p-4')} aria-label={tr.title}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{tr.title}</h3>
        {editable && (
          <Select value={mode} onValueChange={(next) => choose(next as ReminderMode)}>
            <SelectTrigger
              size="sm"
              aria-label={tr.title}
              aria-describedby="sign-reminder-when"
              className="-mr-3 w-auto border-transparent bg-transparent font-medium shadow-none hover:bg-accent dark:bg-transparent"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="min-w-60">
              {PRESETS.map((preset) => (
                <SelectItem key={preset} value={preset} description={inDays(REMINDER_PRESETS[preset], tr.after)}>
                  {tr[preset]}
                </SelectItem>
              ))}
              <SelectItem value="custom" description={tr.customHint}>
                {tr.custom}
              </SelectItem>
              <SelectItem value="off" description={tr.offHint}>
                {tr.off}
              </SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>
      <p id="sign-reminder-when" className="text-sm text-pretty text-muted-foreground">
        {saved === 'off' ? tr.none : inDays(settings, tr.sentAfter)}
      </p>
      {editable && mode === 'custom' && <CustomReminders settings={settings} save={save} />}
    </section>
  );
}

/** The sender's own schedule: the first reminder, how many, and the days between them. */
function CustomReminders({ settings, save }: Readonly<Pick<ReminderSettingsProps, 'settings' | 'save'>>) {
  const { t } = useI18n();
  const tr = t.weldsign.editor.review.reminderSettings;
  const count = reminderDays(settings).length;
  return (
    <div className="mt-2 flex flex-col gap-2">
      <NumberSetting
        id="sign-reminder-after"
        label={tr.first}
        unit={tr.days}
        value={settings.reminderAfterDays}
        max={90}
        onCommit={(reminderAfterDays) => save({ reminderAfterDays })}
      />
      <NumberSetting id="sign-reminder-max" label={tr.count} value={count} max={10} onCommit={(reminderMaxCount) => save({ reminderMaxCount })} />
      {count > 1 && (
        <NumberSetting
          id="sign-reminder-every"
          label={tr.between}
          unit={tr.days}
          value={settings.reminderEveryDays ?? settings.reminderAfterDays}
          max={90}
          onCommit={(reminderEveryDays) => save({ reminderEveryDays })}
        />
      )}
    </div>
  );
}

interface NumberSettingProps {
  id: string;
  label: string;
  /** What is counted ("days"), after the number. */
  unit?: PluralForms;
  value: number | null;
  max: number;
  onCommit: (value: number) => void;
}

/** A whole number from 1, saved when its field loses focus or on Enter. */
function NumberSetting({ id, label, unit, value, max, onCommit }: Readonly<NumberSettingProps>) {
  const { plural } = useI18n();
  const saved = value === null ? '' : String(value);
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);

  const commit = () => {
    const n = Number.parseInt(text, 10);
    if (Number.isNaN(n)) return setText(saved);
    const clamped = Math.min(Math.max(n, 1), max);
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
      <InputGroup className="w-28 shrink-0">
        <InputGroupInput
          id={id}
          aria-describedby={unit && `${id}-unit`}
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        {unit && (
          <InputGroupAddon align="inline-end" id={`${id}-unit`} className="font-normal">
            {plural(Number.parseInt(text, 10) || 0, unit)}
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}

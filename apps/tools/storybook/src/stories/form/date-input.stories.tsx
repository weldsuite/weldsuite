import type { Meta, StoryObj } from '@storybook/react';
import { nl } from 'date-fns/locale';
import { useState } from 'react';

import { DateInput } from '@weldsuite/ui/components/date-input';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { DEFAULT_UI_LABELS, UiLabelsProvider } from '@weldsuite/ui/providers/ui-labels-provider';

/**
 * `DateInput` is `<input type="date">` in the app's language instead of the
 * browser's: the same props and "YYYY-MM-DD" values. `Input type="date"`
 * renders it, so most fields never name it.
 */
const meta = {
  title: 'Form/DateInput',
  component: DateInput,
  decorators: [
    (Story) => (
      <UiLabelsProvider labels={{ ...DEFAULT_UI_LABELS }}>
        <div className="w-[260px] space-y-2">
          <Story />
        </div>
      </UiLabelsProvider>
    ),
  ],
} satisfies Meta<typeof DateInput>;

export default meta;
type Story = StoryObj<typeof meta>;

function Field({ min, max, disabled }: Readonly<{ min?: string; max?: string; disabled?: boolean }>) {
  const [value, setValue] = useState('2026-12-27');
  return (
    <>
      <Label htmlFor="due">Due date</Label>
      <Input id="due" type="date" value={value} min={min} max={max} disabled={disabled} onChange={(event) => setValue(event.target.value)} />
      <p className="text-xs text-muted-foreground">Value: {value || 'none'}</p>
    </>
  );
}

export const Default: Story = { render: () => <Field /> };

/** The words, the figures to type and the calendar follow `UiLabels`. */
export const Dutch: Story = {
  render: () => (
    <UiLabelsProvider labels={{ ...DEFAULT_UI_LABELS, locale: 'nl-NL', dateFnsLocale: nl }}>
      <Field />
    </UiLabelsProvider>
  ),
};

/** Days outside `min` and `max` can't be picked; one that is typed makes the field invalid, as in the browser's own. */
export const WithinAMonth: Story = { render: () => <Field min="2026-12-01" max="2026-12-31" /> };

export const Disabled: Story = { render: () => <Field disabled /> };

/** Without styles of its own: `DateInput` in a line of text. */
export const Bare: Story = {
  render: () => <DateInput aria-label="Date" defaultValue="2026-12-27" className="w-32 bg-transparent text-sm outline-none" />,
};

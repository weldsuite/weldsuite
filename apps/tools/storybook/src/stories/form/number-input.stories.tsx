import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { NumberInput } from '@weldsuite/ui/components/number-input';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '@weldsuite/ui/components/popover';

const meta = {
  title: 'Form/NumberInput',
  component: NumberInput,
  args: {
    value: 10,
    onValueChange: () => undefined,
  },
} satisfies Meta<typeof NumberInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The value is a number, or `undefined` while the field is empty (never `NaN` or a string). */
export const Default: Story = {
  render: () => {
    const [value, setValue] = useState<number | undefined>(25);
    return (
      <div className="w-[240px] space-y-2">
        <Label htmlFor="days">Annual leave days</Label>
        <NumberInput id="days" min={0} value={value} onValueChange={setValue} />
        <p className="text-xs text-muted-foreground">Value: {value === undefined ? 'undefined' : value}</p>
      </div>
    );
  },
};

/** `stepper` adds − and + buttons, kept within `min` and `max`; the field can still be typed in. */
export const Stepper: Story = {
  render: () => {
    const [value, setValue] = useState<number | undefined>(2);
    return (
      <div className="space-y-2">
        <Label htmlFor="seats">Seats</Label>
        <NumberInput id="seats" stepper min={1} max={10} value={value} onValueChange={setValue} />
        <p className="text-xs text-muted-foreground">Value: {value === undefined ? 'undefined' : value}</p>
      </div>
    );
  },
};

/**
 * `onLimit` keeps + pressable at `max` (and − at `min`) so the limit can be
 * explained: here a popover above the field, which keeps focus on the stepper.
 */
export const ExplainsItsLimit: Story = {
  render: () => {
    const [value, setValue] = useState<number | undefined>(10);
    const [open, setOpen] = useState(false);
    return (
      <div className="pt-28">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <div className="w-fit space-y-2">
              <Label htmlFor="limited-seats">Seats</Label>
              <NumberInput
                id="limited-seats"
                stepper
                min={1}
                max={10}
                value={value}
                onValueChange={setValue}
                onLimit={(limit) => setOpen(limit === 'max')}
              />
            </div>
          </PopoverAnchor>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={6}
            aria-label="Starter includes up to 10 seats"
            className="w-64 p-3"
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            <p className="text-sm font-medium">Starter includes up to 10 seats</p>
            <p className="mt-1 text-[13px] text-muted-foreground">Business has no seat limit.</p>
            <PopoverArrow />
          </PopoverContent>
        </Popover>
      </div>
    );
  },
};

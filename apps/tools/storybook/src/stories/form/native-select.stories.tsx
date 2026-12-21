import type { Meta, StoryObj } from '@storybook/react';

import { Label } from '@weldsuite/ui/components/label';
import { NativeSelect } from '@weldsuite/ui/components/native-select';

const meta = {
  title: 'Form/NativeSelect',
  component: NativeSelect,
} satisfies Meta<typeof NativeSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The platform's own picker, styled like an input: for long lists and phones. */
export const Default: Story = {
  render: (args) => (
    <div className="w-[320px] space-y-2">
      <Label htmlFor="zone">Time zone</Label>
      <NativeSelect {...args} id="zone" defaultValue="Europe/Amsterdam">
        <optgroup label="Europe">
          <option value="Europe/Amsterdam">Amsterdam</option>
          <option value="Europe/London">London</option>
        </optgroup>
        <optgroup label="America">
          <option value="America/New_York">New York</option>
          <option value="America/Los_Angeles">Los Angeles</option>
        </optgroup>
      </NativeSelect>
    </div>
  ),
};

/** `aria-invalid` gives it the destructive border, like `Input`. */
export const Invalid: Story = {
  render: (args) => (
    <div className="w-[320px] space-y-2">
      <Label htmlFor="zone-invalid">Choice</Label>
      <NativeSelect {...args} id="zone-invalid" aria-invalid="true" defaultValue="">
        <option value="">Select…</option>
        <option value="a">A</option>
      </NativeSelect>
    </div>
  ),
};

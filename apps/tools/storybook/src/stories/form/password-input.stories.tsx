import type { Meta, StoryObj } from '@storybook/react';

import { Label } from '@weldsuite/ui/components/label';
import { PasswordInput } from '@weldsuite/ui/components/password-input';

const meta = {
  title: 'Form/PasswordInput',
  component: PasswordInput,
  args: {
    showLabel: 'Show password',
    hideLabel: 'Hide password',
    placeholder: 'Password',
  },
} satisfies Meta<typeof PasswordInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A password someone enters: `autocomplete="current-password"`, as on a protected link's page. */
export const EnterPassword: Story = {
  render: (args) => (
    <form className="grid w-72 gap-1.5" onSubmit={(event) => event.preventDefault()}>
      <Label htmlFor="story-current-password">Password</Label>
      <PasswordInput {...args} id="story-current-password" name="password" autoComplete="current-password" required />
    </form>
  ),
};

/** A password someone chooses: `autocomplete="new-password"`, so the browser can suggest a strong one. */
export const ChoosePassword: Story = {
  render: (args) => (
    <form className="grid w-72 gap-1.5" onSubmit={(event) => event.preventDefault()}>
      <Label htmlFor="story-new-password">Link password</Label>
      <PasswordInput {...args} id="story-new-password" name="new-password" autoComplete="new-password" minLength={6} />
    </form>
  ),
};

export const Disabled: Story = {
  args: { disabled: true, defaultValue: 'hunter22' },
};

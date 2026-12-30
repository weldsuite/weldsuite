import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { RadioCards } from '@weldsuite/ui/components/radio-cards';

const meta = {
  title: 'Form/RadioCards',
  component: RadioCards,
  args: {
    label: 'Display',
    value: 'page',
    onValueChange: () => undefined,
    options: [
      { value: 'page', label: 'In the page', picture: <Picture x={14} width={68} /> },
      { value: 'side', label: 'Side panel', picture: <Picture x={60} width={36} /> },
      { value: 'full', label: 'Full page', picture: <Picture x={0} width={96} /> },
    ],
  },
} satisfies Meta<typeof RadioCards>;

export default meta;
type Story = StoryObj<typeof meta>;

function Picture({ x, width }: Readonly<{ x: number; width: number }>) {
  return (
    <svg viewBox="0 0 96 56" className="block w-full" aria-hidden="true">
      <rect x={x} y="14" width={width} height="28" rx="3" className="fill-primary/20 stroke-primary/60" strokeWidth="1" />
    </svg>
  );
}

function Stateful(args: React.ComponentProps<typeof RadioCards>) {
  const [value, setValue] = useState(args.value);
  return (
    <div className="max-w-xl">
      <RadioCards {...args} value={value} onValueChange={setValue} />
    </div>
  );
}

/** Cards with a picture, three in a row. */
export const Pictures: Story = {
  args: { className: 'sm:grid-cols-3' },
  render: (args) => <Stateful {...args} />,
};

/** Without pictures only the names show. */
export const NamesOnly: Story = {
  args: {
    options: [
      { value: 'page', label: 'In the page' },
      { value: 'side', label: 'Side panel' },
    ],
  },
  render: (args) => <Stateful {...args} />,
};

export const Disabled: Story = {
  args: { className: 'sm:grid-cols-3', disabled: true },
};

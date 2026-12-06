import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { StepIndicator } from '@weldsuite/ui/components/step-indicator';

const STEPS = [
  { id: 'number', label: 'Number' },
  { id: 'identity', label: 'Identity' },
  { id: 'address', label: 'Address' },
  { id: 'documents', label: 'Documents' },
  { id: 'check', label: 'Check' },
  { id: 'confirm', label: 'Confirm and pay' },
];

const meta = {
  title: 'Data Display/StepIndicator',
  component: StepIndicator,
  args: {
    steps: STEPS,
    current: 'address',
    label: 'Progress',
    completedLabel: 'completed',
    attentionLabel: 'needs attention',
  },
  argTypes: {
    current: { control: 'select', options: STEPS.map((s) => s.id) },
  },
} satisfies Meta<typeof StepIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const FirstStep: Story = { args: { current: 'number' } };

export const NeedsAttention: Story = {
  args: {
    current: 'check',
    steps: STEPS.map((s) => (s.id === 'identity' ? { ...s, attention: true } : s)),
  },
};

/** The finished steps are buttons that go back. */
export const GoBack: Story = {
  render: (args) => {
    const [current, setCurrent] = useState('check');
    return <StepIndicator {...args} current={current} onSelect={setCurrent} />;
  },
};

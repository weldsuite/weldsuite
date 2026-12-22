import type { Meta, StoryObj } from '@storybook/react';

import { Button } from '@weldsuite/ui/components/button';
import { CheckoutLayout, CheckoutSummaryRow } from '@weldsuite/ui/components/checkout-layout';

const meta = {
  title: 'Layout/CheckoutLayout',
  component: CheckoutLayout,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="flex h-[640px]">
        <Story />
      </div>
    ),
  ],
  args: {
    title: 'Get a number',
    subtitle: 'Find a number, register it where the country requires it, and pay from your tokens',
    summaryTitle: 'Purchase summary',
    children: null,
  },
} satisfies Meta<typeof CheckoutLayout>;

export default meta;
type Story = StoryObj<typeof meta>;

function Results() {
  return (
    <div className="divide-y divide-border rounded-lg border border-border bg-card">
      {['Amsterdam (+20)', 'Rotterdam (+10)', 'Mobile (+6)'].map((name) => (
        <div key={name} className="flex items-center justify-between gap-2 px-3 py-3">
          <span className="text-sm font-medium">{name}</span>
          <span className="text-sm font-medium">250 tokens a month</span>
        </div>
      ))}
    </div>
  );
}

/** Nothing chosen yet: an empty summary, the button waiting. */
export const Empty: Story = {
  args: {
    children: <Results />,
    footer: (
      <Button className="w-full" size="lg" disabled>
        Continue
      </Button>
    ),
  },
};

/** Something chosen: its rows in the summary, the total and the buttons at the bottom. */
export const WithSummary: Story = {
  args: {
    children: <Results />,
    summary: (
      <dl className="space-y-3">
        <CheckoutSummaryRow label="Number">+31 20 123 4567</CheckoutSummaryRow>
        <CheckoutSummaryRow label="Country">Netherlands</CheckoutSummaryRow>
        <CheckoutSummaryRow label="Every month">250 tokens</CheckoutSummaryRow>
      </dl>
    ),
    footer: (
      <div className="space-y-4">
        <dl>
          <CheckoutSummaryRow label="Charged now" className="text-base">
            120 tokens
          </CheckoutSummaryRow>
        </dl>
        <div className="space-y-3">
          <Button className="w-full" size="lg">
            Continue
          </Button>
          <Button className="w-full" variant="outline">
            Back
          </Button>
        </div>
      </div>
    ),
  },
};

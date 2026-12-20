import type { Meta, StoryObj } from '@storybook/react';

import { Flag } from '@weldsuite/ui/components/flag';

// Stand-in flags drawn here; an app passes the ones from `country-flag-icons/react/3x2`.
type StandInProps = Readonly<{ className?: string; preserveAspectRatio?: string }>;

function Netherlands({ className, preserveAspectRatio }: StandInProps) {
  return (
    <svg viewBox="0 0 3 2" className={className} preserveAspectRatio={preserveAspectRatio} aria-hidden="true">
      <rect width="3" height="2" fill="#21468B" />
      <rect width="3" height="1.333" fill="#FFF" />
      <rect width="3" height="0.667" fill="#AE1C28" />
    </svg>
  );
}

function Japan({ className, preserveAspectRatio }: StandInProps) {
  return (
    <svg viewBox="0 0 3 2" className={className} preserveAspectRatio={preserveAspectRatio} aria-hidden="true">
      <rect width="3" height="2" fill="#FFF" />
      <circle cx="1.5" cy="1" r="0.6" fill="#BC002D" />
    </svg>
  );
}

const meta = {
  title: 'Data Display/Flag',
  component: Flag,
  args: { icon: Netherlands },
} satisfies Meta<typeof Flag>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Next to a name, as in a language picker: the flag is decorative. */
export const WithName: Story = {
  render: () => (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-center gap-2">
        <Flag icon={Netherlands} />
        <span lang="nl">Nederlands</span>
      </div>
      <div className="flex items-center gap-2">
        <Flag icon={Japan} />
        <span lang="ja">日本語</span>
      </div>
    </div>
  ),
};

/** On its own, a flag needs a label for screen readers. */
export const Labelled: Story = {
  args: { icon: Japan, label: 'Japan' },
};

import type { Meta, StoryObj } from "@storybook/react";

import { UsageMeter } from "@weldsuite/ui/components/usage-meter";

const meta = {
  title: "Primitives/UsageMeter",
  component: UsageMeter,
  argTypes: {
    value: { control: { type: "range", min: 0, max: 15000, step: 100 } },
    tone: { control: "inline-radio", options: ["default", "warning", "danger"] },
  },
  args: { max: 10000, "aria-label": "Recordings", className: "w-[220px]" },
} satisfies Meta<typeof UsageMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { value: 4200 },
};

/** Close to the allowance. */
export const Warning: Story = {
  args: { value: 8500, tone: "warning" },
};

/** Over the allowance: the bar splits into the allowance and the overage. */
export const Over: Story = {
  args: { value: 11380, tone: "warning" },
};

/** Over, and blocked: the overage turns red. */
export const Blocked: Story = {
  args: { value: 12600, tone: "danger" },
};

export const AllStates: Story = {
  args: { value: 0 },
  render: () => (
    <div className="flex w-[220px] flex-col gap-4">
      {(
        [
          [4200, "default", "4,200 of 10,000"],
          [8500, "warning", "8,500 of 10,000"],
          [11380, "warning", "1,380 over"],
          [12600, "danger", "2,600 over, paused"],
        ] as const
      ).map(([value, tone, text]) => (
        <div key={value}>
          <p className="mb-1.5 text-xs text-muted-foreground">{text}</p>
          <UsageMeter value={value} max={10000} tone={tone} aria-label="Recordings" aria-valuetext={text} />
        </div>
      ))}
    </div>
  ),
};

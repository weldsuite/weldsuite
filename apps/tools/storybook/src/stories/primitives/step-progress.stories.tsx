import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";

import { StepProgress } from "@weldsuite/ui/components/step-progress";

const meta = {
  title: "Primitives/StepProgress",
  component: StepProgress,
  argTypes: {
    completed: { control: { type: "range", min: 0, max: 3, step: 1 } },
    stepSeconds: { control: { type: "range", min: 1, max: 20, step: 1 } },
  },
} satisfies Meta<typeof StepProgress>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { steps: 3, completed: 1, label: "Setting up your workspace", valueText: "2 of 3", className: "w-[320px]" },
};

/** The running step's segment keeps filling slowly until the step finishes. */
export const Running: Story = {
  args: { steps: 3, completed: 0, label: "Setting up your workspace" },
  render: function Render(args) {
    const [completed, setCompleted] = useState(0);
    useEffect(() => {
      const timer = setTimeout(() => setCompleted((current) => (current >= args.steps ? 0 : current + 1)), completed >= args.steps ? 1500 : 3000);
      return () => clearTimeout(timer);
    }, [completed, args.steps]);
    return (
      <div className="w-[320px]">
        <StepProgress {...args} completed={completed} stepSeconds={3} valueText={`${Math.min(completed + 1, args.steps)} of ${args.steps}`} />
        <p className="mt-3 text-xs text-muted-foreground">
          {completed >= args.steps ? "Done" : `Step ${completed + 1} of ${args.steps}`}
        </p>
      </div>
    );
  },
};

export const AllStates: Story = {
  args: { steps: 3, completed: 0, label: "Progress" },
  render: () => (
    <div className="flex w-[320px] flex-col gap-4">
      {[0, 1, 2, 3].map((completed) => (
        <div key={completed}>
          <p className="mb-1 text-sm text-muted-foreground">{completed} of 3 finished</p>
          <StepProgress steps={3} completed={completed} label={`${completed} of 3 finished`} />
        </div>
      ))}
    </div>
  ),
};

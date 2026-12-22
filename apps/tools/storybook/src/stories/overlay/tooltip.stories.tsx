import type { Meta, StoryObj } from "@storybook/react";

import {
  Tooltip,
  TooltipContent,
  TooltipGroup,
  TooltipProvider,
  TooltipTrigger,
} from "@weldsuite/ui/components/tooltip";
import { Button } from "@weldsuite/ui/components/button";
import { Bold, Italic, Plus, Underline } from "lucide-react";

const meta = {
  title: "Overlay/Tooltip",
  component: Tooltip,
  decorators: [
    (Story) => (
      <TooltipProvider>
        <Story />
      </TooltipProvider>
    ),
  ],
  parameters: { layout: "centered" },
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline">Hover me</Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>This is a tooltip</p>
      </TooltipContent>
    </Tooltip>
  ),
};

export const OnIconButton: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="icon">
          <Plus />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>Add item</p>
      </TooltipContent>
    </Tooltip>
  ),
};

/**
 * A toolbar's tooltips in a `TooltipGroup`: each waits half a second, and once
 * one shows, moving to the next button shows its tooltip at once.
 */
export const InToolbarGroup: Story = {
  render: () => (
    <TooltipGroup>
      <div role="toolbar" aria-label="Text" className="flex gap-0.5 rounded-md border bg-muted/30 p-1">
        {[
          ["Bold", Bold],
          ["Italic", Italic],
          ["Underline", Underline],
        ].map(([label, Icon]) => (
          <Tooltip key={label as string}>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={label as string}>
                <Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{label as string}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </TooltipGroup>
  ),
};

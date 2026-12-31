import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { TextAlignCenter, TextAlignEnd, TextAlignStart } from "lucide-react";

import { ToolbarIconMenu } from "@weldsuite/ui/components/toolbar-icon-menu";

const CHOICES = [
  { key: "left", label: "Left", icon: <TextAlignStart /> },
  { key: "center", label: "Centre", icon: <TextAlignCenter /> },
  { key: "right", label: "Right", icon: <TextAlignEnd /> },
];

const meta = {
  title: "Navigation/ToolbarIconMenu",
  component: ToolbarIconMenu,
  args: { label: "Align", trigger: <TextAlignStart />, items: [] },
} satisfies Meta<typeof ToolbarIconMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Text alignment in an editor's tools row, as in WeldDocs, WeldSheets and WeldBoard. */
export const Alignment: Story = {
  render: () => {
    const [align, setAlign] = useState("left");
    return (
      <div className="flex h-12 w-[640px] items-center border-b bg-muted/30 px-2">
        <ToolbarIconMenu
          label="Align"
          trigger={CHOICES.find((c) => c.key === align)!.icon}
          items={CHOICES.map((c) => ({ ...c, checked: c.key === align, onSelect: () => setAlign(c.key) }))}
        />
      </div>
    );
  },
};

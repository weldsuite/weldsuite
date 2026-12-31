import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";

import { ToolbarFontSize } from "@weldsuite/ui/components/toolbar-font-size";

const labels = { size: "Font size", decrease: "Decrease font size", increase: "Increase font size" };

const meta = {
  title: "Navigation/ToolbarFontSize",
  component: ToolbarFontSize,
  args: { value: 11, labels, onChange: () => undefined },
} satisfies Meta<typeof ToolbarFontSize>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In an editor's tools row, as in WeldDocs, WeldSheets and WeldBoard. */
export const InToolsRow: Story = {
  render: () => {
    const [size, setSize] = useState(11);
    return (
      <div className="flex h-12 w-[640px] items-center border-b bg-muted/30 px-2">
        <ToolbarFontSize value={size} labels={labels} onChange={setSize} />
      </div>
    );
  },
};

/** A sticky note can size its text by itself: a choice before the numbers. */
export const WithAuto: Story = {
  render: () => {
    const [size, setSize] = useState<number | null>(null);
    return (
      <ToolbarFontSize
        value={size ?? undefined}
        labels={labels}
        sizes={[10, 12, 16, 20, 24, 32, 48, 64, 96]}
        auto={{ label: "Auto", active: size === null, onSelect: () => setSize(null) }}
        onChange={setSize}
      />
    );
  },
};

/** The selection has several sizes. */
export const Mixed: Story = { args: { value: undefined } };

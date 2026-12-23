import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";

import { stepZoom, ToolbarZoom } from "@weldsuite/ui/components/toolbar-zoom";

const LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const labels = { group: "Zoom", zoomOut: "Zoom out", zoomIn: "Zoom in", reset: "Zoom to 100%" };

const meta = {
  title: "Navigation/ToolbarZoom",
  component: ToolbarZoom,
  args: {
    zoom: 1,
    labels,
    onZoomOut: () => undefined,
    onZoomIn: () => undefined,
    onReset: () => undefined,
  },
} satisfies Meta<typeof ToolbarZoom>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At the right end of an editor's tools row, as in WeldDocs, WeldSlides and WeldBoard. */
export const InToolsRow: Story = {
  render: () => {
    const [zoom, setZoom] = useState(1);
    return (
      <div className="flex h-12 w-[640px] items-center border-b bg-muted/30 px-2">
        <span className="text-xs text-muted-foreground">Tools…</span>
        <ToolbarZoom
          zoom={zoom}
          labels={labels}
          shortcuts={{ zoomOut: ["mod", "-"], zoomIn: ["mod", "+"], reset: ["mod", "0"] }}
          onZoomOut={() => setZoom((z) => stepZoom(LEVELS, z, -1))}
          onZoomIn={() => setZoom((z) => stepZoom(LEVELS, z, 1))}
          onReset={() => setZoom(1)}
          canZoomOut={zoom > LEVELS[0]!}
          canZoomIn={zoom < LEVELS.at(-1)!}
        />
      </div>
    );
  },
};

/** A view that fits the window shows "Fit"; the middle button goes back to it. */
export const FitToWindow: Story = {
  args: { zoom: 0.62, valueText: "Fit", labels: { ...labels, reset: "Fit to window" } },
};

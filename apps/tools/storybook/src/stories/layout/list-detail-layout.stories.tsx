import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';

const meta = {
  title: 'Layout/ListDetailLayout',
  component: ListDetailLayout,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ListDetailLayout>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const [selected, setSelected] = useState<number | null>(null);
    return (
      <div className="h-[500px]">
        <ListDetailLayout
          isDetailSelected={selected !== null}
          list={
            <div className="flex flex-col">
              {[0, 1, 2, 3].map((i) => (
                <button
                  key={i}
                  onClick={() => setSelected(i)}
                  className="border-b px-4 py-3 text-left text-sm hover:bg-muted"
                >
                  Conversation #{i + 1}
                </button>
              ))}
            </div>
          }
        >
          <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
            {selected === null ? 'Select a conversation' : `Viewing conversation #${selected + 1}`}
          </div>
        </ListDetailLayout>
      </div>
    );
  },
};

/**
 * `listHiddenBelow`: with a detail selected, the list steps aside while the
 * layout is narrower than the container size, here `6xl` (72rem). WeldChat
 * does this for a call. Drag the frame's corner to narrow it.
 */
export const ListHiddenBelow: Story = {
  render: () => (
    <div className="h-[500px] w-full min-w-80 resize-x overflow-auto border">
      <ListDetailLayout
        isDetailSelected
        listHiddenBelow="6xl"
        list={
          <div className="flex flex-col">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="border-b px-4 py-3 text-sm">
                Conversation #{i + 1}
              </div>
            ))}
          </div>
        }
      >
        <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-neutral-950 text-sm text-white">
          <span>Call with conversation #1</span>
          <span className="text-xs text-neutral-400">The list comes back once the frame is 72rem wide.</span>
        </div>
      </ListDetailLayout>
    </div>
  ),
};

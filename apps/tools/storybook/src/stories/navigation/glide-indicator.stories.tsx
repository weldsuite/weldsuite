import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { GlideIndicator } from '@weldsuite/ui/components/glide-indicator';

const meta = {
  title: 'Navigation/GlideIndicator',
  component: GlideIndicator,
} satisfies Meta<typeof GlideIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

const ITEMS = ['Inbox', 'Companies', 'People', 'Notes', 'Analytics'];

function Menu() {
  const [active, setActive] = useState('Inbox');
  return (
    <nav data-glide className="isolate flex w-52 flex-col gap-1">
      {ITEMS.map((item) => (
        <button
          key={item}
          type="button"
          aria-current={item === active ? 'page' : undefined}
          onClick={() => setActive(item)}
          className="relative rounded-md px-3 py-1.5 text-left text-sm"
        >
          {item === active && <GlideIndicator className="absolute inset-0 -z-10 rounded-md bg-accent" />}
          {item}
        </button>
      ))}
    </nav>
  );
}

export const Default: Story = { render: () => <Menu /> };

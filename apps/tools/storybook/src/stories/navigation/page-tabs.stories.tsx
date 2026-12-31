import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';
import { Inbox, Users, Settings } from 'lucide-react';

import { Button } from '@weldsuite/ui/components/button';
import { PageTabs } from '@weldsuite/ui/components/page-tabs';

const meta = {
  title: 'Navigation/PageTabs',
  component: PageTabs,
} satisfies Meta<typeof PageTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const [active, setActive] = useState('inbox');
    return (
      <div className="max-w-lg">
        <PageTabs
          activeTab={active}
          onTabChange={setActive}
          tabs={[
            { id: 'inbox', label: 'Inbox', icon: Inbox, count: 12 },
            { id: 'people', label: 'People', icon: Users },
            { id: 'settings', label: 'Settings', icon: Settings },
          ]}
        />
      </div>
    );
  },
};

/** 53px high, like the header rows around it, with a control at the end of the row. */
export const HeaderHeight: Story = {
  render: () => {
    const [active, setActive] = useState('create');
    return (
      <div className="max-w-2xl border">
        <PageTabs
          size="header"
          overflow="dropdown"
          innerClassName="px-4"
          activeTab={active}
          onTabChange={setActive}
          tabs={[
            { id: 'create', label: 'Create' },
            { id: 'design', label: 'Design' },
            { id: 'settings', label: 'Settings' },
          ]}
        >
          <div className="-mt-3 ml-auto flex shrink-0 items-center self-stretch pl-3">
            <Button variant="outline" size="sm">
              Preview
            </Button>
          </div>
        </PageTabs>
      </div>
    );
  },
};

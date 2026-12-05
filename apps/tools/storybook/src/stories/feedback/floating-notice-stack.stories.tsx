import type { Meta, StoryObj } from '@storybook/react';

import { FloatingNoticeStack } from '@weldsuite/ui/components/floating-notice-stack';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';

const meta = {
  title: 'Feedback/FloatingNoticeStack',
  component: FloatingNoticeStack,
  parameters: { layout: 'fullscreen' },
  args: { label: 'Notices' },
  decorators: [
    (Story) => (
      <div className="h-72 bg-muted/30 p-6 text-sm text-muted-foreground">
        Page content. The notices float above it, at the bottom.
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FloatingNoticeStack>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Warning: Story = {
  render: (args) => (
    <FloatingNoticeStack {...args}>
      <InfoBanner variant="warning" title="Licence expires in 12 days" dismissible>
        Ask your administrator to renew it.
      </InfoBanner>
    </FloatingNoticeStack>
  ),
};

export const NotDismissible: Story = {
  render: (args) => (
    <FloatingNoticeStack {...args}>
      <InfoBanner variant="danger" title="This install is read-only">
        You can view and export your data. Ask your administrator to renew the licence.
      </InfoBanner>
    </FloatingNoticeStack>
  ),
};

export const Stacked: Story = {
  render: (args) => (
    <FloatingNoticeStack {...args}>
      <InfoBanner variant="danger" title="This install is read-only">
        You can view and export your data.
      </InfoBanner>
      <InfoBanner variant="warning" title="Payment method needed" dismissible>
        Add one before the renewal on 14 December.
      </InfoBanner>
    </FloatingNoticeStack>
  ),
};

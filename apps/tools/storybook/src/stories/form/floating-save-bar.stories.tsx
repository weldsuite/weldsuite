import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import {
  FloatingSaveBar,
  FloatingSaveBarDock,
  FloatingSaveBarProvider,
} from '@weldsuite/ui/components/floating-save-bar';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';

const meta = {
  title: 'Form/FloatingSaveBar',
  component: FloatingSaveBar,
  parameters: { layout: 'padded' },
  args: { dirty: true, saving: false, onSave: () => undefined, onCancel: () => undefined },
} satisfies Meta<typeof FloatingSaveBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Something changed: the bar shows. Without changes (`dirty` off) it renders nothing. */
export const Dirty: Story = {};

/** Saving: the buttons wait and Save spins. */
export const Saving: Story = { args: { saving: true } };

/** An extra button before Cancel, here a reset. */
export const WithExtraButton: Story = {
  args: { children: <Button variant="outline">Reset to defaults</Button> },
};

/**
 * In a layout: the page renders the bar, the layout's dock (last in its scroll
 * area) shows it at the bottom of the screen, also below a short page. Change
 * the name to make it appear; Cancel or Save makes it go again.
 */
export const InALayout: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => {
    const [saved, setSaved] = useState('Acme Industries');
    const [name, setName] = useState(saved);
    const [saving, setSaving] = useState(false);
    const save = () => {
      setSaving(true);
      setTimeout(() => {
        setSaved(name);
        setSaving(false);
      }, 800);
    };
    return (
      <FloatingSaveBarProvider>
        <div className="flex h-[480px] flex-col overflow-y-auto bg-background">
          <div className="mx-auto w-full max-w-[715px] space-y-4 px-6 pb-8 pt-10">
            <h1 className="text-2xl font-semibold tracking-tight">Business settings</h1>
            <div className="space-y-2">
              <Label htmlFor="company">Company name</Label>
              <Input id="company" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <FloatingSaveBar dirty={name !== saved} saving={saving} onSave={save} onCancel={() => setName(saved)} />
          </div>
          <FloatingSaveBarDock className="mx-auto w-full max-w-[715px] px-6" />
        </div>
      </FloatingSaveBarProvider>
    );
  },
};

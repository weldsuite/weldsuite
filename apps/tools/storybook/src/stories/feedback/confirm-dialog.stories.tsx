import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { ConfirmDialog, useConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Button } from '@weldsuite/ui/components/button';
import { DEFAULT_UI_LABELS, UiLabelsProvider } from '@weldsuite/ui/providers/ui-labels-provider';

const meta = {
  title: 'Feedback/ConfirmDialog',
  component: ConfirmDialog,
  args: {
    open: false,
    onOpenChange: () => undefined,
    title: 'Save changes?',
    description: 'Your edits will be applied immediately.',
    onConfirm: () => undefined,
  },
} satisfies Meta<typeof ConfirmDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open confirm</Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Save changes?"
          description="Your edits will be applied immediately."
          confirmLabel="Save"
          onConfirm={() => setOpen(false)}
        />
      </>
    );
  },
};

/** A failed try keeps the dialog open and says why, above the buttons. */
export const FailedAction: Story = {
  render: () => (
    <ConfirmDialog
      open
      onOpenChange={() => undefined}
      variant="destructive"
      title="Delete this department?"
      description="Its employees stay, without a department."
      confirmLabel="Delete"
      error="This department could not be deleted. Try again."
      onConfirm={() => undefined}
    />
  ),
};

export const Destructive: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          Delete item
        </Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          variant="destructive"
          title="Delete this customer?"
          description="This action cannot be undone."
          confirmLabel="Delete"
          onConfirm={() => setOpen(false)}
        />
      </>
    );
  },
};

/** `useConfirmDialog` asks and waits for the answer, in place of the browser's `confirm()`. Here without a description. */
export const Awaited: Story = {
  render: () => {
    const { confirm, confirmDialog } = useConfirmDialog();
    const [deleted, setDeleted] = useState(false);
    return (
      <>
        <Button
          variant="destructive"
          disabled={deleted}
          onClick={async () => {
            if (await confirm({ title: 'Delete list "Dealers"?', confirmLabel: 'Delete', variant: 'destructive' })) setDeleted(true);
          }}
        >
          {deleted ? 'Deleted' : 'Delete list'}
        </Button>
        {confirmDialog}
      </>
    );
  },
};

/** `confirmDisabled` holds Confirm back until an acknowledgement inside the description is ticked. */
export const WithAcknowledgement: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    const [ack, setAck] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Allow Claude</Button>
        <ConfirmDialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setAck(false);
          }}
          title="Allow Claude?"
          description={
            <span className="block space-y-3">
              <span className="block">Text you send to Claude leaves the EU.</span>
              <label className="flex items-start gap-2 text-foreground">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>I understand that this data leaves the EU.</span>
              </label>
            </span>
          }
          confirmLabel="Switch on"
          confirmDisabled={!ack}
          onConfirm={() => setOpen(false)}
        />
      </>
    );
  },
};

/**
 * Without `confirmLabel` / `cancelLabel` the buttons take the app's
 * translations from `UiLabelsProvider` (here Dutch).
 */
export const TranslatedLabels: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    return (
      <UiLabelsProvider labels={{ ...DEFAULT_UI_LABELS, confirm: 'Bevestigen', cancel: 'Annuleren' }}>
        <Button onClick={() => setOpen(true)}>Open confirm</Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Wijzigingen opslaan?"
          description="Je wijzigingen worden direct toegepast."
          onConfirm={() => setOpen(false)}
        />
      </UiLabelsProvider>
    );
  },
};

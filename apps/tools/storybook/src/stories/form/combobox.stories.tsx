import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { Button } from '@weldsuite/ui/components/button';
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@weldsuite/ui/components/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@weldsuite/ui/components/dialog';

const PEOPLE = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Margaret Hamilton', 'Katherine Johnson'];

/** People as chips, picked from a list that opens as you type. */
function PeoplePicker({ container }: Readonly<{ container?: HTMLElement | null }>) {
  const anchor = useComboboxAnchor();
  const [value, setValue] = useState<string[]>([]);
  return (
    <Combobox multiple autoHighlight items={PEOPLE} value={value} onValueChange={setValue}>
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(people: string[]) => people.map((person) => <ComboboxChip key={person}>{person}</ComboboxChip>)}
        </ComboboxValue>
        <ComboboxChipsInput placeholder="Add people by name" aria-label="Add people" />
      </ComboboxChips>
      <ComboboxContent anchor={anchor} container={container}>
        <ComboboxEmpty>No one found</ComboboxEmpty>
        <ComboboxList>
          {(person: string) => (
            <ComboboxItem key={person} value={person}>
              {person}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const meta = {
  title: 'Form/Combobox',
  component: Combobox,
} satisfies Meta<typeof Combobox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Chips: Story = {
  render: () => (
    <div className="w-80">
      <PeoplePicker />
    </div>
  ),
};

function DialogExample() {
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Share</Button>
      </DialogTrigger>
      <DialogContent ref={setContent}>
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
          <DialogDescription>Add teammates who can open it.</DialogDescription>
        </DialogHeader>
        <PeoplePicker container={content} />
        <DialogFooter>
          <Button>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * In a modal dialog the list is mounted in the dialog's content (`container`),
 * since the page around a dialog takes no clicks. The dialog keeps its height
 * while the list is open: the portal adds no row to its grid.
 */
export const ChipsInDialog: Story = {
  render: () => <DialogExample />,
};

import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { Dropzone, DropzoneEmptyState, DropzoneContent } from '@weldsuite/ui/components/dropzone';
import { DEFAULT_UI_LABELS, UiLabelsProvider } from '@weldsuite/ui/providers/ui-labels-provider';

const meta = {
  title: 'Form/Dropzone',
  component: Dropzone,
} satisfies Meta<typeof Dropzone>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const [files, setFiles] = useState<File[]>([]);
    return (
      <div className="max-w-md">
        <Dropzone
          src={files}
          accept={{ 'image/*': [] }}
          maxSize={5 * 1024 * 1024}
          maxFiles={3}
          onDrop={(accepted) => setFiles(accepted)}
        >
          <DropzoneEmptyState />
          <DropzoneContent>
            <p className="text-sm font-medium">{files.length} file(s) selected</p>
          </DropzoneContent>
        </Dropzone>
      </div>
    );
  },
};

/**
 * The text comes from `UiLabelsProvider` (`dropzone`), and the caption is
 * formatted for its `locale`: the list of types, the size and the plural of
 * the file count (here Dutch).
 */
export const Translated: Story = {
  render: () => (
    <UiLabelsProvider
      labels={{
        ...DEFAULT_UI_LABELS,
        locale: 'nl-NL',
        dropzone: {
          uploadFile: 'Upload een bestand',
          dragAndDrop: 'Sleep een bestand hierheen of klik om te uploaden',
          accepts: 'Accepteert {types}',
          maxSize: 'tot {size} MB',
          maxFiles: { one: 'max. {count} bestand', other: 'max. {count} bestanden' },
        },
      }}
    >
      <div className="max-w-md">
        <Dropzone accept={{ 'image/png': [], 'image/jpeg': [] }} maxSize={5 * 1024 * 1024} maxFiles={1}>
          <DropzoneEmptyState />
        </Dropzone>
      </div>
    </UiLabelsProvider>
  ),
};

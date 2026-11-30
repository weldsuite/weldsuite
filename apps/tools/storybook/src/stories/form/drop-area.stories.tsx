import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';
import { Upload } from 'lucide-react';

import { DropArea, DropAreaOverlay } from '@weldsuite/ui/components/drop-area';

const meta = {
  title: 'Form/DropArea',
  component: DropArea,
} satisfies Meta<typeof DropArea>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A photo posted in the conversation (an inline SVG, so the story needs no network). */
const PHOTO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#94a3b8"/><circle cx="120" cy="30" r="14" fill="#f8fafc"/><path d="M0 100 L55 45 L95 85 L120 65 L160 100 Z" fill="#475569"/></svg>',
  );

/**
 * Drag a file from your desktop over the panel: a dashed border with the text
 * centred, as in WhatsApp. Dragging the photo in the conversation does nothing:
 * drags that start in the page aren't uploads.
 */
export const Conversation: Story = {
  args: { onDrop: () => {} },
  render: () => {
    const [files, setFiles] = useState<File[]>([]);
    return (
      <DropArea onDrop={setFiles} className="flex h-[420px] w-[560px] flex-col rounded-lg border">
        <div className="border-b px-4 py-3 text-sm font-medium">#general</div>
        <div className="flex-1 space-y-2 p-4 text-sm text-muted-foreground">
          <p>Messages would be here.</p>
          <img src={PHOTO} alt="Mountains at sunrise" className="h-[100px] w-[160px] rounded-md" />
          {files.length > 0 && (
            <p className="text-foreground">Dropped: {files.map((file) => file.name).join(', ')}</p>
          )}
        </div>
        <div className="border-t p-3 text-sm text-muted-foreground">Type a message…</div>
        <DropAreaOverlay title="Upload to #general" />
      </DropArea>
    );
  },
};

/** Images only (`options.accept`), with an icon and a second line. */
export const ImagesOnly: Story = {
  args: { onDrop: () => {} },
  render: () => {
    const [files, setFiles] = useState<File[]>([]);
    return (
      <DropArea
        onDrop={setFiles}
        options={{ accept: { 'image/*': [] } }}
        className="flex h-[320px] w-[480px] items-center justify-center rounded-lg border text-sm text-muted-foreground"
      >
        {files.length > 0 ? `${files.length} image(s) dropped` : 'Drag an image over this panel'}
        <DropAreaOverlay
          title="Drop images here"
          description="PNG, JPG or GIF"
          icon={
            <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Upload className="h-6 w-6" />
            </span>
          }
        />
      </DropArea>
    );
  },
};

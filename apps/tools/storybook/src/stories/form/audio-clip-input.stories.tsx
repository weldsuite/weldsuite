import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';

import { AudioClipInput } from '@weldsuite/ui/components/audio-clip-input';
import { Label } from '@weldsuite/ui/components/label';

const meta = {
  title: 'Form/AudioClipInput',
  component: AudioClipInput,
  args: {
    hasClip: false,
    maxDurationMs: 60_000,
    onClip: () => undefined,
    onRemove: () => undefined,
  },
} satisfies Meta<typeof AudioClipInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Record with the microphone or pick an audio file. Either way the browser
 * converts the clip to 16 kHz mono 16-bit WAV (what a phone line plays) before
 * `onClip` gets it; the host stores it and sets `hasClip`.
 */
export const Default: Story = {
  render: (args) => {
    const [clip, setClip] = useState<{ durationMs: number; url: string } | null>(null);
    return (
      <div className="w-[420px] space-y-2">
        <Label htmlFor="greeting-clip">Greeting</Label>
        <AudioClipInput
          {...args}
          id="greeting-clip"
          hasClip={clip !== null}
          durationMs={clip?.durationMs}
          getPlaybackUrl={clip ? () => Promise.resolve(clip.url) : undefined}
          onClip={(next) => setClip({ durationMs: next.durationMs, url: URL.createObjectURL(next.wav) })}
          onRemove={() => setClip(null)}
        />
      </div>
    );
  },
};

/** A stored clip: played through a link the host mints, replaced by recording or uploading again, or removed. */
export const WithStoredClip: Story = {
  args: { hasClip: true, durationMs: 12_400 },
  render: (args) => (
    <div className="w-[420px]">
      <AudioClipInput {...args} getPlaybackUrl={() => Promise.reject(new Error('The story has no audio to play'))} />
    </div>
  ),
};

/** The host is storing the clip: the controls lock and a status line says so. */
export const Saving: Story = {
  args: { hasClip: true, durationMs: 8_000, saving: true },
};

/** A failure the host reports (a refused upload) shows under the controls. */
export const WithHostError: Story = {
  args: { error: 'The server did not accept this clip. Try a shorter one.' },
};

export const Disabled: Story = {
  args: { hasClip: true, durationMs: 5_000, disabled: true },
};

/** The menu prompt may run longer than a greeting. */
export const LongerLimit: Story = {
  args: { maxDurationMs: 90_000 },
};

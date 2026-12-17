import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MEET_LABELS } from '../labels/meet-labels';
import { MeetLabelsProvider } from '../providers/meet-labels-provider';
import { PreviewDeviceControls, type PreviewDeviceControlsProps } from './preview-view';

const noop = () => undefined;

function render(props: Partial<PreviewDeviceControlsProps>, labels = DEFAULT_MEET_LABELS): string {
  const controls = createElement(PreviewDeviceControls, {
    previewAudioEnabled: true,
    previewVideoEnabled: true,
    togglePreviewAudio: noop,
    togglePreviewVideo: noop,
    ...props,
  });
  // The children go in as createElement's third argument; the props type still names them.
  const providerProps = { labels } as Omit<ComponentProps<typeof MeetLabelsProvider>, 'children'> as ComponentProps<typeof MeetLabelsProvider>;
  return renderToStaticMarkup(createElement(MeetLabelsProvider, providerProps, controls));
}

describe('PreviewDeviceControls', () => {
  it('offers to turn each device off while it is on', () => {
    const html = render({});
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.turnOffMicrophone}"`);
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.turnOffCamera}"`);
  });

  it('offers to turn each device on while it is off', () => {
    const html = render({ previewAudioEnabled: false, previewVideoEnabled: false });
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.turnOnMicrophone}"`);
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.turnOnCamera}"`);
  });

  it('adds a device menu only when the host app can switch devices', () => {
    expect(render({})).not.toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.microphone}"`);
    const html = render({ onChangeAudioInput: noop, onChangeVideoInput: noop });
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.microphone}"`);
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.camera}"`);
  });

  it('turns a blocked device into the help button', () => {
    const html = render({ audioPermission: 'denied' });
    expect(html).toContain(`aria-label="${DEFAULT_MEET_LABELS.permissionHelp.microphoneBlockedAction}"`);
    expect(html).not.toContain(`aria-label="${DEFAULT_MEET_LABELS.preview.turnOffMicrophone}"`);
  });

  it("reads the provider's labels, with the prop's on top", () => {
    const labels = { ...DEFAULT_MEET_LABELS, preview: { ...DEFAULT_MEET_LABELS.preview, turnOffCamera: 'Camera uit' } };
    expect(render({}, labels)).toContain('aria-label="Camera uit"');
    expect(render({ labels: { turnOffCamera: 'Kamera aus' } }, labels)).toContain('aria-label="Kamera aus"');
  });
});

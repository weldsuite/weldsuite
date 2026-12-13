import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render as baseRender, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { ChatClipAttachment, ChatClipTranscript } from '@weldsuite/db/schema';
import { setRuntimeConfig } from '@/lib/runtime-config';

const transcribe = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));

vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useTranscribeClip: () => transcribe,
}));

import { ClipPlayer } from './clip-player';

const t = en.weldchat.clipPlayer;

function render(ui: ReactNode) {
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;
  return baseRender(ui, { wrapper });
}

function clip(transcript?: ChatClipTranscript, clipType: ChatClipAttachment['clipType'] = 'audio'): ChatClipAttachment {
  return {
    id: 'att_1',
    fileName: 'voice-clip.webm',
    fileSize: 4096,
    mimeType: 'audio/webm',
    url: 'https://files.test/workspaces/ws_1/chat/ch_1/files/abc/voice-clip.webm',
    clipType,
    durationSeconds: 12,
    transcript,
  };
}

function renderClip(attachment: ChatClipAttachment) {
  render(<ClipPlayer attachment={attachment} channelId="ch_1" messageId="msg_1" />);
}

function offerTranscripts(offered: boolean) {
  setRuntimeConfig({
    backend: 'rust',
    modules: ['core', 'chat'],
    unavailableFeatures: offered ? [] : ['chat-clip-transcription'],
  } as never);
}

beforeEach(() => {
  transcribe.mutate.mockReset();
  transcribe.isPending = false;
  offerTranscripts(true);
});

afterEach(() => {
  cleanup();
  setRuntimeConfig(null);
});

describe('ClipPlayer transcripts', () => {
  it('asks for a transcript of a clip that has none', () => {
    renderClip(clip());
    fireEvent.click(screen.getByRole('button', { name: t.generateTranscript }));
    expect(transcribe.mutate).toHaveBeenCalledWith({ channelId: 'ch_1', messageId: 'msg_1', attachmentId: 'att_1' });
  });

  it('offers no transcript where the install does not transcribe clips', () => {
    offerTranscripts(false);
    renderClip(clip());
    expect(screen.queryByRole('button', { name: t.generateTranscript })).toBeNull();
  });

  it('shows a running transcript as busy, not as a button to press again', () => {
    renderClip(clip({ status: 'processing' }));
    const busy = screen.getByRole('button', { name: t.generatingTranscript });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(transcribe.mutate).not.toHaveBeenCalled();
  });

  it('says a transcript failed and offers to try again', () => {
    renderClip(clip({ status: 'failed', errorMessage: 'The clip could not be transcribed' }));
    expect(screen.getByText(t.transcriptFailed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.retryTranscript }));
    expect(transcribe.mutate).toHaveBeenCalledOnce();
  });

  it('shows a finished transcript in a disclosure, without a button', () => {
    offerTranscripts(false);
    renderClip(clip({ status: 'completed', fullText: 'Ship it on Friday.', segments: [] }));
    const summary = screen.getByText(t.transcript);
    expect(summary.closest('details')).not.toBeNull();
    expect(screen.getByText('Ship it on Friday.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.generateTranscript })).toBeNull();
  });

  it('offers a retry on a video clip whose transcript failed', () => {
    renderClip(clip({ status: 'failed' }, 'video'));
    fireEvent.click(screen.getByRole('button', { name: t.retryTranscript }));
    expect(transcribe.mutate).toHaveBeenCalledWith({ channelId: 'ch_1', messageId: 'msg_1', attachmentId: 'att_1' });
  });
});

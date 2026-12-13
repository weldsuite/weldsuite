import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MeetingIntelligenceProps } from '@/components/weldcrm/calls/meeting-intelligence/types';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';
import { setRuntimeConfig } from '@/lib/runtime-config';

const mocks = vi.hoisted(() => ({
  props: [] as MeetingIntelligenceProps[],
  transcribe: vi.fn(),
  get: vi.fn(),
}));

vi.mock('@/components/weldcrm/calls/meeting-intelligence', () => ({
  MeetingIntelligence: (props: MeetingIntelligenceProps) => {
    mocks.props.push(props);
    return null;
  },
}));

vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({
  useDeleteVoipCall: () => ({ mutateAsync: vi.fn() }),
  useTranscribeVoipCall: () => ({ mutateAsync: mocks.transcribe }),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get }) }),
}));

import { CallDetailClient, type Transcription } from './call-detail-client';

const call: VoipCall = {
  id: 'call_1',
  workspaceId: 'ws_1',
  userId: 'user_1',
  provider: 'telnyx',
  direction: 'inbound',
  status: 'completed',
  fromNumber: '+31201234567',
  toNumber: '+31207654321',
  initiatedAt: '2026-12-01T10:00:00.000Z',
  duration: 60,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:01:00.000Z',
};

const pending: Transcription = { id: 'vtr_1', status: 'pending' };

function offerCallTranscripts(offered: boolean) {
  setRuntimeConfig({
    backend: 'rust',
    modules: ['core', 'call'],
    unavailableFeatures: offered ? [] : ['call-transcription'],
  } as never);
}

function renderCall(transcription: Transcription | null) {
  render(<CallDetailClient call={call} transcription={transcription} />);
  const props = mocks.props.at(-1);
  if (!props) throw new Error('MeetingIntelligence was not rendered');
  return props;
}

beforeEach(() => {
  mocks.props.length = 0;
  mocks.transcribe.mockReset();
  mocks.get.mockReset();
});

afterEach(() => {
  cleanup();
  setRuntimeConfig(null);
});

describe('CallDetailClient transcription', () => {
  it('offers no Transcribe, and says why, where calls cannot be transcribed', async () => {
    offerCallTranscripts(false);
    mocks.get.mockResolvedValue({ data: { exists: true, status: 'pending' } });

    const props = renderCall(pending);

    expect(props.transcriptionActions?.onTranscribe).toBeUndefined();
    expect(props.transcriptEmptyHint).toBe(en.weldmeet.weldcall.callDetail.transcriptUnavailable);
    // A row an older version left pending shows as no transcript, not as one
    // that never finishes.
    expect(props.initialTranscription).toBeNull();
    await expect(props.transcriptionActions?.onPollStatus('call_1')).resolves.toEqual({
      status: { exists: true, status: 'pending' },
    });
    expect(mocks.get).toHaveBeenCalledWith('/call-intelligence/calls/call_1/transcription/status');
  });

  it('offers Transcribe and keeps a running transcription where calls can be transcribed', async () => {
    offerCallTranscripts(true);
    mocks.transcribe.mockResolvedValueOnce({ data: { id: 'vtr_2' } }).mockRejectedValueOnce(new Error('Transcription is not configured'));

    const props = renderCall(pending);

    expect(props.transcriptEmptyHint).toBeUndefined();
    expect(props.initialTranscription).toMatchObject({ id: 'vtr_1', status: 'pending' });
    await expect(props.transcriptionActions?.onTranscribe?.('call_1')).resolves.toEqual({ success: true });
    expect(mocks.transcribe).toHaveBeenCalledWith({ callId: 'call_1' });
    await expect(props.transcriptionActions?.onTranscribe?.('call_1')).resolves.toEqual({
      success: false,
      error: 'Transcription is not configured',
    });
  });
});

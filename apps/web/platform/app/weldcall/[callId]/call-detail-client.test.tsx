import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MeetingIntelligenceProps } from '@/components/weldcrm/calls/meeting-intelligence/types';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';
import { setRuntimeConfig } from '@/lib/runtime-config';

const mocks = vi.hoisted(() => ({
  props: [] as MeetingIntelligenceProps[],
  transcribe: vi.fn(),
  get: vi.fn(),
  mintLink: vi.fn(),
  linkFor: vi.fn(),
  can: vi.fn((_permission: string) => true),
}));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));

vi.mock('@/components/weldcrm/calls/meeting-intelligence', () => ({
  MeetingIntelligence: (props: MeetingIntelligenceProps) => {
    mocks.props.push(props);
    return null;
  },
}));

vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({
  useDeleteVoipCall: () => ({ mutateAsync: vi.fn() }),
  useTranscribeVoipCall: () => ({ mutateAsync: mocks.transcribe }),
  useMintVoipCallRecordingLink: () => mocks.mintLink,
  useVoipCallRecordingLink: (callId: string, enabled: boolean) => ({ data: mocks.linkFor(callId, enabled) }),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get }) }),
}));

import { CallDetailClient, type Transcription } from './call-detail-client';

const call: VoipCall = {
  id: 'call_1',
  workspaceId: 'ws_1',
  userId: 'user_1',
  provider: 'didww',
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
  mocks.mintLink.mockReset();
  mocks.linkFor.mockReset();
  mocks.linkFor.mockReturnValue(undefined);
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

describe('CallDetailClient recording', () => {
  it('badges a call that ended in a voicemail, and no other', () => {
    offerCallTranscripts(true);
    render(<CallDetailClient call={{ ...call, outcome: 'voicemail' }} />);
    const badge = mocks.props.at(-1)?.headerBadge;
    const { container } = render(<>{badge}</>);
    expect(container.textContent).toBe(en.weldmeet.weldcall.callDetail.voicemailBadge);

    render(<CallDetailClient call={{ ...call, outcome: 'answered' }} />);
    expect(mocks.props.at(-1)?.headerBadge).toBeUndefined();
  });

  it('plays an older recording from the URL on its row, minting nothing', () => {
    offerCallTranscripts(true);
    render(<CallDetailClient call={{ ...call, recordingStorageUrl: 'https://recordings.example/rec.mp3' }} />);
    const props = mocks.props.at(-1);
    expect(props?.recordingUrl).toBe('https://recordings.example/rec.mp3');
    expect(props?.onRefreshRecordingUrl).toBeUndefined();
    expect(mocks.linkFor).toHaveBeenLastCalledWith('call_1', false);
  });

  it('plays a stored recording through a link, and asks for a new one before it lapses', async () => {
    offerCallTranscripts(true);
    const link = { url: 'https://api.example/public/call-recordings/tok', expiresAt: '2026-12-18T12:00:00.000Z' };
    mocks.linkFor.mockReturnValue(link);
    mocks.mintLink.mockResolvedValue({ ...link, url: 'https://api.example/public/call-recordings/tok2' });
    render(
      <CallDetailClient
        call={{ ...call, provider: 'didww', recordingStorageKey: 'workspaces/ws_1/call-recordings/call_1.mp3' }}
      />,
    );
    const props = mocks.props.at(-1);
    expect(mocks.linkFor).toHaveBeenLastCalledWith('call_1', true);
    expect(props?.recordingUrl).toBe(link.url);
    expect(props?.recordingUrlExpiresAt).toBe(link.expiresAt);
    await expect(props?.onRefreshRecordingUrl?.()).resolves.toMatchObject({ url: 'https://api.example/public/call-recordings/tok2' });
    expect(mocks.mintLink).toHaveBeenCalledWith('call_1');
  });

  it('words the delete action for a call, not a meeting', () => {
    offerCallTranscripts(true);
    const props = renderCall(null);
    expect(props.deleteLabels).toEqual({
      menuItem: en.weldmeet.weldcall.callDetail.deleteCall,
      title: en.weldmeet.weldcall.callDetail.deleteCallTitle,
      description: en.weldmeet.weldcall.callDetail.deleteCallDescription,
    });
    expect(props.deleteLabels?.menuItem).toBe('Delete call');
  });

  it('offers no delete to a member without activities:delete', () => {
    offerCallTranscripts(true);
    mocks.can.mockReturnValueOnce(false);
    expect(renderCall(null).onDelete).toBeUndefined();
    expect(mocks.can).toHaveBeenCalledWith('activities:delete');
  });

  it('shows the call summary in its own tab', () => {
    offerCallTranscripts(true);
    render(<CallDetailClient call={{ ...call, aiSummary: '**Agreed** on a demo.' }} />);
    const props = mocks.props.at(-1);
    expect(props?.tabs).toContain('summary');
    expect(props?.tabLabels?.summary).toBe(en.weldmeet.weldcall.callDetail.summaryTab);
    const summary = render(<>{props?.renderSummary?.()}</>);
    expect(summary.getByText('Agreed')).toBeTruthy();
  });

  it('shows the summary that comes with a finished transcription', async () => {
    offerCallTranscripts(true);
    const props = renderCall(pending);
    // The tab as the page renders it now, in a container of its own.
    const summaryTab = () => render(<>{mocks.props.at(-1)?.renderSummary?.()}</>, { container: document.createElement('div') });
    expect(summaryTab().getByText(en.weldmeet.weldcall.callDetail.summaryEmpty)).toBeTruthy();

    mocks.get.mockResolvedValueOnce({
      data: { id: 'vtr_1', status: 'completed', summary: 'A **demo** next week.', segments: [] },
    });
    const fetched = await act(() => props.transcriptionActions!.onFetchTranscription('call_1'));
    expect(fetched).toMatchObject({ success: true, transcription: { id: 'vtr_1', status: 'completed' } });
    expect(mocks.get).toHaveBeenCalledWith('/call-intelligence/calls/call_1/transcription');
    expect(summaryTab().getByText('demo')).toBeTruthy();
  });

  it('reports a transcription that is not there yet', async () => {
    offerCallTranscripts(true);
    const props = renderCall(pending);
    mocks.get.mockRejectedValueOnce(new Error('Not found'));
    await expect(props.transcriptionActions!.onFetchTranscription('call_1')).resolves.toEqual({
      success: false,
      transcription: null,
    });
  });

  it('leaves the summary tab out where calls are not transcribed and none was written', () => {
    offerCallTranscripts(false);
    render(<CallDetailClient call={call} />);
    expect(mocks.props.at(-1)?.tabs).not.toContain('summary');
  });
});

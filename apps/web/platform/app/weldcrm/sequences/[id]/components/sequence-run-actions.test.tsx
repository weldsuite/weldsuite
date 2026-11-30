import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mutations = {
  launch: { mutateAsync: vi.fn(), isPending: false },
  pause: { mutateAsync: vi.fn(), isPending: false },
  resume: { mutateAsync: vi.fn(), isPending: false },
};
vi.mock('@/hooks/queries/use-sequences-queries', () => ({
  useLaunchSequence: () => mutations.launch,
  usePauseSequence: () => mutations.pause,
  useResumeSequence: () => mutations.resume,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// The key and its params, so the tests see which message and count were used.
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

import { SequenceRunButtons, useSequenceRunActions } from './sequence-run-actions';

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of Object.values(mutations)) m.isPending = false;
});

describe('useSequenceRunActions', () => {
  it('launches the sequence and says how many people started', async () => {
    mutations.launch.mutateAsync.mockResolvedValue({ data: { activated: 3 } });
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    let count: number | null = null;
    await act(async () => {
      count = await result.current.launch();
    });
    expect(mutations.launch.mutateAsync).toHaveBeenCalledWith('seq_1');
    expect(count).toBe(3);
    expect(toast.success).toHaveBeenCalledWith('crm.sequenceEditorPage.launchedSuccessPlural:{"count":3}');
  });

  it('uses the singular message for one person and counts none as zero', async () => {
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    mutations.launch.mutateAsync.mockResolvedValueOnce({ data: { activated: 1 } });
    await act(async () => {
      await result.current.launch();
    });
    expect(toast.success).toHaveBeenLastCalledWith('crm.sequenceEditorPage.launchedSuccess:{"count":1}');

    mutations.launch.mutateAsync.mockResolvedValueOnce({});
    let count: number | null = null;
    await act(async () => {
      count = await result.current.launch();
    });
    expect(count).toBe(0);
    expect(toast.success).toHaveBeenLastCalledWith('crm.sequenceEditorPage.launchedSuccessPlural:{"count":0}');
  });

  it('shows the server reason when the launch fails and resolves to null', async () => {
    mutations.launch.mutateAsync.mockRejectedValue(new Error('Step 2 is not set up'));
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    let count: number | null = 0;
    await act(async () => {
      count = await result.current.launch();
    });
    expect(count).toBeNull();
    expect(toast.error).toHaveBeenCalledWith('Step 2 is not set up');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('falls back to the generic message when the error has no text', async () => {
    mutations.launch.mutateAsync.mockRejectedValue('boom');
    mutations.pause.mutateAsync.mockRejectedValue(new Error('   '));
    mutations.resume.mutateAsync.mockRejectedValue(undefined);
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    await act(async () => {
      await result.current.launch();
      await result.current.pause();
      await result.current.resume();
    });
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([
      'crm.sequenceEditorPage.launchFailed',
      'crm.sequenceEditorPage.pauseFailed',
      'crm.sequenceEditorPage.resumeFailed',
    ]);
  });

  it('pauses and resumes with a success toast', async () => {
    mutations.pause.mutateAsync.mockResolvedValue({});
    mutations.resume.mutateAsync.mockResolvedValue({});
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    await act(async () => {
      await result.current.pause();
    });
    expect(mutations.pause.mutateAsync).toHaveBeenCalledWith('seq_1');
    expect(toast.success).toHaveBeenLastCalledWith('crm.sequenceEditorPage.pausedSuccess');
    await act(async () => {
      await result.current.resume();
    });
    expect(mutations.resume.mutateAsync).toHaveBeenCalledWith('seq_1');
    expect(toast.success).toHaveBeenLastCalledWith('crm.sequenceEditorPage.resumedSuccess');
  });

  it('shows the server message when a pause or resume is refused', async () => {
    mutations.pause.mutateAsync.mockRejectedValue(new Error('Sequence is not active'));
    mutations.resume.mutateAsync.mockRejectedValue(new Error('Sequence is not paused'));
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    await act(async () => {
      await result.current.pause();
      await result.current.resume();
    });
    expect(toast.error).toHaveBeenNthCalledWith(1, 'Sequence is not active');
    expect(toast.error).toHaveBeenNthCalledWith(2, 'Sequence is not paused');
  });

  it('exposes the pending state of each mutation', () => {
    mutations.pause.isPending = true;
    const { result } = renderHook(() => useSequenceRunActions('seq_1'));
    expect(result.current).toMatchObject({ isLaunching: false, isPausing: true, isResuming: false });
  });
});

describe('SequenceRunButtons', () => {
  const actions = { pause: vi.fn(), resume: vi.fn(), isPausing: false, isResuming: false };

  it('offers Pause for an active sequence', async () => {
    render(<SequenceRunButtons status="active" actions={actions} />);
    expect(screen.queryByText('crm.sequenceEditorPage.buttonResume')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'crm.sequenceEditorPage.buttonPause' }));
    expect(actions.pause).toHaveBeenCalledTimes(1);
  });

  it('offers Resume for a paused sequence', async () => {
    render(<SequenceRunButtons status="paused" actions={actions} />);
    expect(screen.queryByText('crm.sequenceEditorPage.buttonPause')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'crm.sequenceEditorPage.buttonResume' }));
    expect(actions.resume).toHaveBeenCalledTimes(1);
  });

  it('disables the button while its call runs', () => {
    const { rerender } = render(<SequenceRunButtons status="active" actions={{ ...actions, isPausing: true }} />);
    expect(screen.getByRole('button')).toBeDisabled();
    rerender(<SequenceRunButtons status="paused" actions={{ ...actions, isResuming: true }} />);
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('renders nothing for a draft', () => {
    const { container } = render(<SequenceRunButtons status="draft" actions={actions} />);
    expect(container).toBeEmptyDOMElement();
  });
});

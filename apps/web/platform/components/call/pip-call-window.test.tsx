import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PipCallWindow, type CallPeer, type PipCallWindowProps } from './pip-call-window';
import { selectPipLayout } from './pip-layout';
import { fakePeer, fakeTrack, presenting, testLabels, withCamera } from './test-fixtures';

class FakeMediaStream {
  constructor(readonly tracks: MediaStreamTrack[] = []) {}
}

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const me = fakePeer('me', { name: 'Gert' });

function renderWindow(remotes: CallPeer[], overrides: Partial<PipCallWindowProps> = {}, self: CallPeer | null = me) {
  const props: PipCallWindowProps = {
    t: testLabels,
    title: 'Instant Meeting',
    duration: 754,
    connecting: false,
    layout: selectPipLayout<CallPeer>(self, remotes, null),
    fallbackTrack: null,
    isMuted: false,
    isVideoOff: false,
    isScreenSharing: false,
    handRaised: false,
    onToggleMute: vi.fn(),
    onToggleVideo: vi.fn(),
    onScreenShare: vi.fn(),
    onToggleHandRaise: vi.fn(),
    onExpand: vi.fn(),
    onLeave: vi.fn(),
    ...overrides,
  };
  const view = render(<PipCallWindow {...props} />);
  return { ...view, props };
}

describe('PipCallWindow', () => {
  it('shows the title, the running time and the local participant while alone', () => {
    renderWindow([]);
    expect(screen.getByText('Instant Meeting')).toBeInTheDocument();
    expect(screen.getByText('12:34')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Waiting for others to join')).toBeInTheDocument();
  });

  it('shows hours once the call passes an hour', () => {
    renderWindow([], { duration: 3723 });
    expect(screen.getByText('1:02:03')).toBeInTheDocument();
  });

  it('says it is connecting while the call is being set up', () => {
    renderWindow([], { connecting: true });
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
    expect(screen.queryByText('Waiting for others to join')).not.toBeInTheDocument();
  });

  it('shows the other person large and the local camera mirrored in the corner', () => {
    const { container } = renderWindow([fakePeer('ann', { name: 'Ann Peeters', audioEnabled: false })], {}, withCamera('me', { name: 'Gert' }));
    expect(screen.getByText('Ann Peeters')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    // Ann's camera is off: her initials, and the muted icon on her name tag.
    expect(screen.getByText('AP')).toBeInTheDocument();
    expect(container.querySelectorAll('.lucide-mic-off')).toHaveLength(1);
    const video = container.querySelector('video');
    expect(video).toHaveClass('-scale-x-100');
    expect((video as HTMLVideoElement & { srcObject: FakeMediaStream }).srcObject.tracks[0]?.id).toBe('me-cam');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
  });

  it('marks the local tile muted from the call state, not from RTK', () => {
    const { container } = renderWindow([], { isMuted: true });
    // The name tag's icon and the mic button's.
    expect(container.querySelectorAll('.lucide-mic-off')).toHaveLength(2);
  });

  it('shows the pre-warmed camera for the local participant before the call has one', () => {
    const { container } = renderWindow([], { fallbackTrack: fakeTrack('prewarmed') });
    const video = container.querySelector('video') as HTMLVideoElement & { srcObject: FakeMediaStream };
    expect(video.srcObject.tracks[0]?.id).toBe('prewarmed');
  });

  it('puts up to four people in a grid and counts the rest', () => {
    renderWindow(['a', 'b', 'c', 'd', 'e'].map((id) => fakePeer(id, { name: `Person ${id}` })));
    expect(screen.getByText('Person a')).toBeInTheDocument();
    expect(screen.getByText('Person c')).toBeInTheDocument();
    expect(screen.queryByText('Person d')).not.toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('makes the first of three tiles span both rows', () => {
    renderWindow([fakePeer('a', { name: 'Person a' }), fakePeer('b', { name: 'Person b' })]);
    const first = screen.getByText('Person a').closest('.relative');
    expect(first).toHaveClass('row-span-2');
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it('shows a presenter\'s screen whole, named after them', () => {
    const { container } = renderWindow([presenting('ann', { name: 'Ann' })]);
    expect(screen.getByText("Ann's screen")).toBeInTheDocument();
    expect(container.querySelector('video')).toHaveClass('object-contain');
  });

  it('names an unnamed presenter "Participant"', () => {
    renderWindow([presenting('ann', { name: '' })]);
    expect(screen.getByText("Participant's screen")).toBeInTheDocument();
  });

  it('tells the local participant they are presenting', () => {
    renderWindow([fakePeer('ann')], { isScreenSharing: true });
    expect(screen.getByText('You are presenting')).toBeInTheDocument();
  });

  it('shows the raised hand on the local tile', () => {
    const { container } = renderWindow([], { handRaised: true });
    // On the tile and on the hand button.
    expect(container.querySelectorAll('.lucide-hand')).toHaveLength(2);
  });

  it('names people without a name', () => {
    renderWindow([fakePeer('x', { name: '' })], {}, null);
    expect(screen.getByText('Participant')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
  });

  it('runs the window\'s controls', async () => {
    const user = userEvent.setup();
    const { props } = renderWindow([fakePeer('ann')]);
    await user.click(screen.getByTitle('Turn off microphone'));
    await user.click(screen.getByTitle('Raise hand'));
    await user.click(screen.getByTitle('Open meeting'));
    await user.click(screen.getByRole('button', { name: 'Leave meeting' }));
    expect(props.onToggleMute).toHaveBeenCalledOnce();
    expect(props.onToggleHandRaise).toHaveBeenCalledOnce();
    expect(props.onExpand).toHaveBeenCalledOnce();
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('lets go of the video stream when a tile goes away', () => {
    const { container, unmount } = renderWindow([], {}, withCamera('me'));
    const video = container.querySelector('video') as HTMLVideoElement & { srcObject: unknown };
    unmount();
    expect(video.srcObject).toBeNull();
  });
});

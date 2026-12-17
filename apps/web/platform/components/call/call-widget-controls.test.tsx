import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallWidgetControls, type CallWidgetControlsProps } from './call-widget-controls';
import { testLabels } from './test-fixtures';

function renderControls(overrides: Partial<CallWidgetControlsProps> = {}) {
  const props: CallWidgetControlsProps = {
    t: testLabels,
    variant: 'widget',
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
  render(<CallWidgetControls {...props} />);
  return props;
}

describe('CallWidgetControls', () => {
  it('names each button after what it will do', () => {
    renderControls({ isMuted: true, isVideoOff: true, isScreenSharing: true });
    expect(screen.getByTitle('Turn on microphone')).toBeInTheDocument();
    expect(screen.getByTitle('Turn on camera')).toBeInTheDocument();
    expect(screen.getByTitle('Stop sharing')).toBeInTheDocument();
  });

  it('runs mic, camera, screen share and leave from the in-page widget', async () => {
    const user = userEvent.setup();
    const props = renderControls();
    await user.click(screen.getByTitle('Turn off microphone'));
    await user.click(screen.getByTitle('Turn off camera'));
    await user.click(screen.getByTitle('Share screen'));
    await user.click(screen.getByRole('button', { name: 'Leave meeting' }));
    expect(props.onToggleMute).toHaveBeenCalledOnce();
    expect(props.onToggleVideo).toHaveBeenCalledOnce();
    expect(props.onScreenShare).toHaveBeenCalledOnce();
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('keeps hand raise, open and joining info in the widget\'s More menu', async () => {
    const user = userEvent.setup();
    const onCopyJoiningInfo = vi.fn();
    const props = renderControls({ onCopyJoiningInfo });

    await user.click(screen.getByTitle('More options'));
    await user.click(await screen.findByRole('menuitem', { name: 'Raise hand' }));
    expect(props.onToggleHandRaise).toHaveBeenCalledOnce();

    await user.click(screen.getByTitle('More options'));
    await user.click(await screen.findByRole('menuitem', { name: 'Open meeting' }));
    expect(props.onExpand).toHaveBeenCalledOnce();

    await user.click(screen.getByTitle('More options'));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy joining info' }));
    expect(onCopyJoiningInfo).toHaveBeenCalledOnce();
  });

  it('offers "Lower hand" in the menu while the hand is up, and no joining info without a handler', async () => {
    const user = userEvent.setup();
    renderControls({ handRaised: true });
    await user.click(screen.getByTitle('More options'));
    expect(await screen.findByRole('menuitem', { name: 'Lower hand' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Copy joining info' })).not.toBeInTheDocument();
  });

  it('shows hand raise and open as buttons in the pop-out window, without a menu or screen share', async () => {
    const user = userEvent.setup();
    const props = renderControls({ variant: 'window' });
    expect(screen.queryByTitle('More options')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Share screen')).not.toBeInTheDocument();

    const hand = screen.getByTitle('Raise hand');
    expect(hand).toHaveAttribute('aria-pressed', 'false');
    await user.click(hand);
    await user.click(screen.getByTitle('Open meeting'));
    expect(props.onToggleHandRaise).toHaveBeenCalledOnce();
    expect(props.onExpand).toHaveBeenCalledOnce();
  });

  it('marks the hand button pressed while the hand is up', () => {
    renderControls({ variant: 'window', handRaised: true });
    expect(screen.getByTitle('Lower hand')).toHaveAttribute('aria-pressed', 'true');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { MAIL_ACTION_EVENT, requestMailAction, takeMailAction } from './mail-action';

describe('mail actions from the list', () => {
  it('waits for the mail to be on screen, and is handed out once', () => {
    const heard = vi.fn();
    window.addEventListener(MAIL_ACTION_EVENT, heard);
    requestMailAction('reply', 'msg_1');
    window.removeEventListener(MAIL_ACTION_EVENT, heard);

    expect(heard).toHaveBeenCalledOnce();
    expect(takeMailAction(['msg_other'])).toBeNull();
    expect(takeMailAction(['msg_0', 'msg_1'])).toBe('reply');
    expect(takeMailAction(['msg_1'])).toBeNull();
  });

  it('is forgotten when the mail takes too long to open', () => {
    vi.useFakeTimers();
    requestMailAction('forward', 'msg_1');
    vi.advanceTimersByTime(31_000);
    expect(takeMailAction(['msg_1'])).toBeNull();
    vi.useRealTimers();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { settleChange, type ChangeOutcome } from './domain-pricing-change';

const notifier = () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() });

function outcome<T>(overrides: Partial<ChangeOutcome<T>> = {}) {
  return {
    message: vi.fn(() => 'Saved'),
    close: vi.fn(),
    refresh: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('settleChange', () => {
  it('shows the error and keeps the dialog open when the change is refused', async () => {
    const notify = notifier();
    const done = outcome();
    await expect(settleChange(Promise.resolve({ ok: false, error: 'Read-only' }), done, notify)).resolves.toBe(false);
    expect(notify.error).toHaveBeenCalledWith('Read-only');
    expect(notify.success).not.toHaveBeenCalled();
    expect(done.close).not.toHaveBeenCalled();
    expect(done.refresh).not.toHaveBeenCalled();
  });

  it('shows the message from the answer, closes the dialog and reloads the page', async () => {
    const notify = notifier();
    const done = outcome<{ updated: number }>({ message: ({ updated }) => `Updated ${updated}` });
    await expect(settleChange(Promise.resolve({ ok: true, data: { updated: 3 } }), done, notify)).resolves.toBe(true);
    expect(notify.success).toHaveBeenCalledWith('Updated 3');
    expect(notify.info).not.toHaveBeenCalled();
    expect(done.close).toHaveBeenCalledOnce();
    expect(done.refresh).toHaveBeenCalledOnce();
  });

  it('adds the notice when the change has one', async () => {
    const notify = notifier();
    const notice = (data: { ote: boolean }) => (data.ote ? 'Test prices' : null);
    await settleChange(Promise.resolve({ ok: true, data: { ote: true } }), outcome({ notice }), notify);
    expect(notify.info).toHaveBeenCalledWith('Test prices');

    const quiet = notifier();
    await settleChange(Promise.resolve({ ok: true, data: { ote: false } }), outcome({ notice }), quiet);
    expect(quiet.info).not.toHaveBeenCalled();
  });

  it('waits for the page to reload before it is done', async () => {
    let reloaded = false;
    const done = outcome({
      refresh: async () => {
        await Promise.resolve();
        reloaded = true;
      },
    });
    await settleChange(Promise.resolve({ ok: true, data: null }), done, notifier());
    expect(reloaded).toBe(true);
  });
});

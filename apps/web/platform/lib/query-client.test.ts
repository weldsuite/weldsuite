import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import type { Query } from '@tanstack/react-query';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

import { queryClient } from './query-client';

function fail(body: unknown) {
  const onError = queryClient.getQueryCache().config.onError;
  onError?.(new ApiError('forbidden', 403, body), {} as Query<unknown, unknown>);
}

let run = 0;

describe('explainLicenceError toasts', () => {
  beforeEach(() => {
    toastError.mockClear();
    // Each kind of toast has a cooldown; start every test well past it.
    vi.useFakeTimers();
    vi.setSystemTime(++run * 10 * 60_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says the install licence expired, not the partner wording', () => {
    fail({ error: { code: 'WORKSPACE_READ_ONLY', message: 'read only', details: { reason: 'install_licence_expired' } } });
    expect(toastError).toHaveBeenCalledTimes(1);
    const [title, options] = toastError.mock.calls[0] as [string, { id: string; description: string }];
    expect(title).toBe('This install is read-only');
    expect(options.id).toBe('install-licence-expired');
    expect(options.description).toMatch(/licence of this WeldSuite install expired/);
    expect(options.description).not.toMatch(/partner/i);
  });

  it('keeps the partner wording for a workspace that is read-only for another reason', () => {
    fail({ error: { code: 'WORKSPACE_READ_ONLY', message: 'read only', details: { reason: 'partner_suspended' } } });
    expect(toastError).toHaveBeenCalledTimes(1);
    const [title, options] = toastError.mock.calls[0] as [string, { id: string; description: string }];
    expect(title).toBe('This workspace is read-only');
    expect(options.id).toBe('workspace-read-only');
    expect(options.description).toMatch(/partner/i);
  });

  it('keeps the partner wording when there are no details at all', () => {
    fail({ error: { code: 'WORKSPACE_READ_ONLY', message: 'read only' } });
    expect(toastError.mock.calls[0]?.[1]).toMatchObject({ id: 'workspace-read-only' });
  });
});

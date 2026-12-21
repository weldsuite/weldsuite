import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { explainInviteOnly } from './invite-only';

const refusal = (status: number, code: string) => new ApiError('Refused', status, { error: { code, message: 'Refused' } });

describe('explainInviteOnly', () => {
  beforeEach(() => toast.error.mockClear());

  it('says that only invited people can join', () => {
    expect(explainInviteOnly(refusal(403, 'INVITE_ONLY'))).toBe(true);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("You're not invited to this meeting", {
      description: 'Only invited people can join. Ask the organizer to invite you.',
    });
  });

  it('leaves every other failure to the caller', () => {
    for (const err of [refusal(404, 'NOT_FOUND'), refusal(403, 'FORBIDDEN'), new Error('offline'), undefined]) {
      expect(explainInviteOnly(err)).toBe(false);
    }
    expect(toast.error).not.toHaveBeenCalled();
  });
});

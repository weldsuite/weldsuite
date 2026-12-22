import { describe, it, expect } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { isSlugTakenError } from './booking-slug';

describe('isSlugTakenError', () => {
  it('recognises the refused booking link', () => {
    expect(isSlugTakenError(new ApiError('taken', 409, { error: { code: 'SLUG_TAKEN' } }))).toBe(true);
  });

  it('ignores other failures', () => {
    expect(isSlugTakenError(new ApiError('conflict', 409, { error: { code: 'CONFLICT' } }))).toBe(false);
    expect(isSlugTakenError(new Error('boom'))).toBe(false);
  });
});

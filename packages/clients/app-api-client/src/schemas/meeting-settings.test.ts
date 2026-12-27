import { describe, expect, it, vi } from 'vitest';
import { createMeetingSettingsApi } from '../domains/meeting-settings';
import type { ClientApi } from '../types';
import { MAX_BLOCKED_NAME_WORD_LENGTH, MAX_BLOCKED_NAME_WORDS, updateMeetingSettingsSchema } from './meeting-settings';

const valid = (blockedNameWords: unknown) => updateMeetingSettingsSchema.safeParse({ blockedNameWords }).success;

describe('meeting settings', () => {
  it('takes a list of words, trimmed', () => {
    expect(updateMeetingSettingsSchema.parse({ blockedNameWords: [' admin ', 'Модератор'] })).toEqual({
      blockedNameWords: ['admin', 'Модератор'],
    });
    expect(valid([])).toBe(true);
  });

  it('refuses entries that can never match, and lists that are too long', () => {
    expect(valid(['  '])).toBe(false);
    expect(valid(['?!'])).toBe(false);
    expect(valid(['a'.repeat(MAX_BLOCKED_NAME_WORD_LENGTH + 1)])).toBe(false);
    expect(valid(Array.from({ length: MAX_BLOCKED_NAME_WORDS + 1 }, () => 'a'))).toBe(false);
  });

  it('calls the meeting-settings path', async () => {
    const api = { get: vi.fn(), put: vi.fn() };
    const client = createMeetingSettingsApi(api as unknown as ClientApi);
    await client.get();
    await client.update({ blockedNameWords: ['admin'] });
    expect(api.get).toHaveBeenCalledWith('/meeting-settings');
    expect(api.put).toHaveBeenCalledWith('/meeting-settings', { blockedNameWords: ['admin'] });
  });
});

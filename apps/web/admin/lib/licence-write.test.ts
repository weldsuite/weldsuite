// The apply action (actions/licence.server.ts): the guard, the input check and the server's answer.

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Guard = { ok: true; identity: Record<string, unknown> } | { ok: false; error: string };

const fake = vi.hoisted(() => ({
  guard: { ok: true, identity: { userId: 'user_1', email: 'admin@example.com', role: 'admin' } } as Guard,
  apply: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ guardWrite: async () => fake.guard }));
vi.mock('@/lib/licence-api', () => ({ applyLicenceToken: fake.apply }));

import { applyLicence } from '@/actions/licence.server';

beforeEach(() => {
  fake.apply.mockReset();
  fake.guard = { ok: true, identity: { userId: 'user_1', email: 'admin@example.com', role: 'admin' } };
});

describe('applyLicence', () => {
  it('refuses read-only viewers before calling the server', async () => {
    fake.guard = { ok: false, error: 'Your account has read-only access' };
    await expect(applyLicence('wsl1.abc', 'renewal')).resolves.toEqual({ ok: false, error: 'Your account has read-only access' });
    expect(fake.apply).not.toHaveBeenCalled();
  });

  it('checks the token and the reason before calling the server', async () => {
    await expect(applyLicence('abc', 'renewal')).resolves.toEqual({ ok: false, error: 'A licence token starts with wsl1.' });
    await expect(applyLicence('wsl1.abc', 'no')).resolves.toMatchObject({ ok: false });
    await expect(applyLicence(undefined, 'renewal')).resolves.toMatchObject({ ok: false });
    expect(fake.apply).not.toHaveBeenCalled();
  });

  it('sends the trimmed token and reason as the signed-in admin', async () => {
    const stored = { state: 'valid' };
    fake.apply.mockResolvedValue({ ok: true, data: stored });
    await expect(applyLicence('  wsl1.abc\n', ' renewal ')).resolves.toEqual({ ok: true, data: stored });
    expect(fake.apply).toHaveBeenCalledWith(
      { userId: 'user_1', email: 'admin@example.com', role: 'admin' },
      { token: 'wsl1.abc', reason: 'renewal' },
    );
  });

  it("returns the server's message when it refuses the licence", async () => {
    fake.apply.mockResolvedValue({ ok: false, code: 'LICENCE_INVALID', error: 'The signature does not match.' });
    await expect(applyLicence('wsl1.abc', 'renewal')).resolves.toEqual({ ok: false, error: 'The signature does not match.' });
  });

  it('explains an install whose server API is not configured', async () => {
    fake.apply.mockResolvedValue({ ok: false, code: 'NOT_CONFIGURED', error: 'x' });
    const result = await applyLicence('wsl1.abc', 'renewal');
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? '' : result.error).toMatch(/not configured/);
  });
});

import { describe, expect, it, vi } from 'vitest';

const applyOnServer = vi.fn();

vi.mock('./licence.server', () => ({ applyLicence: (...args: unknown[]) => applyOnServer(...args) }));
// createServerFn(...).validator(v).handler(h) returns a function that runs v
// then h with `{ data }`, as on the server.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    validator: (validate: (input: unknown) => unknown) => ({
      handler:
        (handle: (ctx: { data: unknown }) => unknown) =>
        ({ data }: { data: unknown }) =>
          handle({ data: validate(data) }),
    }),
  }),
}));

const { applyLicence } = await import('./licence');

describe('applyLicence', () => {
  it('passes the token and the reason to the server, and its answer back', async () => {
    applyOnServer.mockResolvedValue({ ok: false, error: 'This licence is signed by a key this install does not trust' });
    await expect(applyLicence('wsl1.a.b', 'renewal')).resolves.toEqual({
      ok: false,
      error: 'This licence is signed by a key this install does not trust',
    });
    expect(applyOnServer).toHaveBeenCalledWith('wsl1.a.b', 'renewal');
  });
});

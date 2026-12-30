import { expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('./auth', () => ({ requireAdmin: vi.fn(async () => ({ role: 'viewer' })) }));
vi.mock('./db', async () => ({
  masterSchema: await import('@weldsuite/db/schema/master'),
  getMasterDb: () => ({ execute: fake.execute }),
}));

const { loadAdResultsPage } = await import('../app/ad-results/data');
const { requireAdmin } = await import('./auth');

it('reads every workspace that chose a trial, for staff only', async () => {
  fake.execute.mockResolvedValue([
    // Postgres hands a numeric back as text.
    { workspace_id: 'ws_1', ad_source: { campaign: 'crm-nl' }, trial_started: true, paid_cents: '5000' },
    { workspace_id: 'ws_2', ad_source: null, trial_started: false, paid_cents: null },
  ]);

  await expect(loadAdResultsPage()).resolves.toEqual({
    workspaces: [
      { workspaceId: 'ws_1', adSource: { campaign: 'crm-nl' }, trialStarted: true, paidCents: 5000 },
      { workspaceId: 'ws_2', adSource: null, trialStarted: false, paidCents: 0 },
    ],
  });

  vi.mocked(requireAdmin).mockRejectedValueOnce(new Error('Not staff'));
  fake.execute.mockClear();
  await expect(loadAdResultsPage()).rejects.toThrow('Not staff');
  expect(fake.execute).not.toHaveBeenCalled();
});

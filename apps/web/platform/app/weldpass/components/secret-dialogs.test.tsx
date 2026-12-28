import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const versions = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/queries/use-weldpass-queries', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWeldPassSecretVersions: () => ({ data: versions.data, isLoading: false, error: null }),
  useRestoreWeldPassSecret: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { HistoryDialog } from './secret-dialogs';

describe('HistoryDialog', () => {
  it('says in words what each version did, also one it does not know', () => {
    versions.data = ['updated', 'key_rotated'].map((action, i) => ({
      id: `v_${i}`, version: 2 - i, action, createdAt: '2026-12-01T10:00:00.000Z', createdBy: null, checksum: 'h1:0123456789',
    }));
    render(
      <HistoryDialog
        projectId="p"
        environmentId="e"
        secret={{ id: 's_1', key: 'API_KEY', version: 2 } as never}
        onClose={vi.fn()}
        onRestored={vi.fn()}
      />,
    );
    expect(screen.getByText(/history\.actions\.updated/)).toBeInTheDocument();
    expect(screen.getByText(/key rotated/i)).toBeInTheDocument();
  });
});

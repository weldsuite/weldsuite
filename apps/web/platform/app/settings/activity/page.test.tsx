import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { AuditLogRecord } from '@/hooks/queries/use-audit-log-queries';

const m = vi.hoisted(() => ({ logs: undefined as unknown, isError: false, refetch: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@/hooks/queries/use-audit-log-queries', () => ({
  useAuditLogs: () => ({ data: m.logs, isLoading: false, isError: m.isError, refetch: m.refetch }),
}));
vi.mock('@/hooks/queries/use-team-queries', () => ({ useTeamMembers: () => ({ data: undefined }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => false }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('./log-streaming-section', () => ({ LogStreamingSection: () => null }));

import { en } from '@weldsuite/i18n/locales/en';
import ActivitySettingsPage from './page';

const ts = en.settings.activity;

function log(over: Partial<AuditLogRecord>): AuditLogRecord {
  return {
    id: 'log_1',
    createdAt: '2025-03-04T10:00:00.000Z',
    entityType: 'task',
    entityId: 'tsk_1',
    action: 'updated',
    description: 'Task updated',
    ...over,
  };
}
const page = (...logs: AuditLogRecord[]) => ({ data: logs, pagination: undefined });

async function expand() {
  const user = userEvent.setup();
  render(<ActivitySettingsPage />);
  const [, row] = screen.getAllByRole('row');
  await user.click(within(row).getByRole('button'));
}

beforeEach(() => {
  m.logs = page();
  m.isError = false;
  m.refetch.mockReset();
});

describe('ActivitySettingsPage', () => {
  it('names the changed fields in words, with the old and the new value', async () => {
    m.logs = page(log({ changes: { dueDate: { from: null, to: '2025-04-01' }, warehouse_zone: { from: 'A', to: 'B' } } }));
    await expand();
    expect(screen.getByText(ts.changes)).toBeInTheDocument();
    expect(screen.getByText(ts.fields.dueDate)).toBeInTheDocument();
    expect(screen.getByText('2025-04-01')).toBeInTheDocument();
    expect(screen.getByText('Warehouse zone')).toBeInTheDocument();
    expect(screen.queryByText('dueDate')).toBeNull();
  });

  it('shows the data of a new record without its technical and empty fields', async () => {
    m.logs = page(log({ action: 'created', data: { id: 'tsk_1', workspaceId: 'ws_1', dueDate: '2025-04-01', notes: '' } }));
    await expand();
    expect(screen.getByText(ts.entityData)).toBeInTheDocument();
    expect(screen.getByText(ts.fields.dueDate)).toBeInTheDocument();
    expect(screen.queryByText('ws_1')).toBeNull();
    expect(screen.queryByText(/^notes$/i)).toBeNull();
  });

  it('has nothing to open for an entry without details', () => {
    m.logs = page(log({ data: { id: 'tsk_1' } }));
    render(<ActivitySettingsPage />);
    const [, row] = screen.getAllByRole('row');
    expect(within(row).queryByRole('button')).toBeNull();
  });

  it('says so when there is nothing, and offers a retry when loading failed', async () => {
    const { unmount } = render(<ActivitySettingsPage />);
    expect(screen.getByText(ts.noLogs)).toBeInTheDocument();
    unmount();

    m.logs = undefined;
    m.isError = true;
    render(<ActivitySettingsPage />);
    await userEvent.setup().click(within(screen.getByRole('alert')).getByRole('button'));
    expect(m.refetch).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from 'vitest';
import {
  isWorkspaceExportActive,
  workspaceExportDownloadResponseSchema,
  workspaceExportListResponseSchema,
  workspaceExportSchema,
} from './workspace-exports';

const ready = {
  id: 'wsexp_1',
  status: 'ready',
  requestedBy: 'user_1',
  requestedByName: 'Sam Owner',
  createdAt: '2026-12-01T10:00:00.000Z',
  startedAt: '2026-12-01T10:00:05.000Z',
  completedAt: '2026-12-01T10:20:00.000Z',
  expiresAt: '2026-12-08T10:20:00.000Z',
  tables: 120,
  rows: 5000,
  files: 40,
  bytes: 123456,
  error: null,
};

describe('workspace export schemas', () => {
  it('reads a ready export and a pending one with empty counts', () => {
    expect(workspaceExportSchema.safeParse(ready).success).toBe(true);
    const pending = { ...ready, status: 'pending', startedAt: null, completedAt: null, expiresAt: null, tables: null, rows: null, files: null, bytes: null };
    expect(workspaceExportSchema.safeParse(pending).success).toBe(true);
    expect(workspaceExportListResponseSchema.safeParse({ data: [ready, pending] }).success).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(workspaceExportSchema.safeParse({ ...ready, status: 'done' }).success).toBe(false);
  });

  it('reads the download link', () => {
    const body = { data: { path: '/public/workspace-exports/abc', expiresAt: '2026-12-01T10:35:00.000Z' } };
    expect(workspaceExportDownloadResponseSchema.safeParse(body).success).toBe(true);
  });

  it('knows which statuses are still being built', () => {
    expect(isWorkspaceExportActive('pending')).toBe(true);
    expect(isWorkspaceExportActive('running')).toBe(true);
    expect(isWorkspaceExportActive('ready')).toBe(false);
    expect(isWorkspaceExportActive('failed')).toBe(false);
  });
});

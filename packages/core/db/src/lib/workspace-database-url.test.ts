import { describe, expect, it } from 'vitest';
import { encrypt, encryptField, encryptWorkspaceDatabaseUrl } from './crypto';
import { resolveWorkspaceDatabaseUrl } from './workspace-database-url';

// 32-byte hex keys (64 chars), fixed for deterministic tests
const KEY_V1 = 'a'.repeat(64);
const KEY_V2 = 'b'.repeat(64);
const RING = { v1: KEY_V1, v2: KEY_V2 };
const AAD_RING = { ...RING, aadWrites: true };
const URL_A = 'postgresql://user:s3cret@db-a.internal/db?sslmode=require';
const URL_B = 'postgresql://user:s3cret@db-b.internal/db?sslmode=require';

describe('resolveWorkspaceDatabaseUrl', () => {
  it('returns a plaintext postgres URL untouched', async () => {
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: URL_A }, RING)).toBe(URL_A);
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: URL_A })).toBe(URL_A);
  });

  it('opens a v3 value for the workspace it belongs to', async () => {
    const stored = await encryptWorkspaceDatabaseUrl(URL_A, 'ws_a', AAD_RING);
    expect(stored).toMatch(/^v3:/);
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: stored }, RING)).toBe(URL_A);
  });

  it('does not route a workspace to the database of another one', async () => {
    // workspace B's row carries the ciphertext that was sealed for workspace A
    const storedForA = await encryptWorkspaceDatabaseUrl(URL_A, 'ws_a', AAD_RING);
    await expect(
      resolveWorkspaceDatabaseUrl({ id: 'ws_b', databaseUrl: storedForA }, RING),
    ).rejects.toThrow(/authentication failed/);
  });

  it('still opens legacy v1 and v2 values and a bare v1 key string', async () => {
    const v1 = await encrypt(URL_A, KEY_V1);
    const v2 = await encryptField(URL_B, RING);
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: v1 }, RING)).toBe(URL_A);
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: v2 }, RING)).toBe(URL_B);
    expect(await resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: v1 }, KEY_V1)).toBe(URL_A);
  });

  it('throws on a v3 value without the v2 key', async () => {
    const stored = await encryptWorkspaceDatabaseUrl(URL_A, 'ws_a', AAD_RING);
    await expect(
      resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: stored }, { v1: KEY_V1 }),
    ).rejects.toThrow(/no v2 key/);
  });

  it('throws when there is no stored URL, or no key for an encrypted one', async () => {
    await expect(resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: null }, RING)).rejects.toThrow(
      /ws_a has no database URL/,
    );
    const stored = await encryptWorkspaceDatabaseUrl(URL_A, 'ws_a', AAD_RING);
    await expect(resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: stored })).rejects.toThrow(/no key/);
    await expect(resolveWorkspaceDatabaseUrl({ id: 'ws_a', databaseUrl: stored }, {})).rejects.toThrow(/no key/);
  });
});

import { describe, expect, it } from 'vitest';
import {
  MAX_EXCLUDED_CREDENTIALS,
  MAX_USER_HANDLE_B64,
  assertPasskeySchema,
  rpIdSchema,
  savePasskeySchema,
  weldpassPasskeyAssertionSchema,
  weldpassPasskeyMatchSchema,
  weldpassSavedPasskeySchema,
} from './weldpass-passkeys';

const PASSKEY = {
  id: 'wpk_1',
  vaultId: 'vault_1',
  itemId: 'item_1',
  credentialId: 'AAECAwQFBgcICQoLDA0ODw',
  rpId: 'id.example.com',
  userName: 'ada@example.com',
  userDisplayName: null,
  createdAt: '2026-12-10T10:00:00Z',
  lastUsedAt: null,
};

const SAVE = {
  rp: { id: 'example.com', name: 'Example' },
  user: { id: 'dXNlci0x', name: 'ada@example.com' },
  clientDataJSON: 'eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIn0',
};

describe('saving a passkey (ADR PASS-013)', () => {
  it('hangs it on a login or on a new one, never both or neither', () => {
    expect(savePasskeySchema.safeParse({ ...SAVE, itemId: 'item_1' }).success).toBe(true);
    expect(savePasskeySchema.safeParse({ ...SAVE, newLogin: { title: 'Example', url: 'https://example.com' } }).success).toBe(
      true,
    );
    const both = savePasskeySchema.safeParse({ ...SAVE, itemId: 'item_1', newLogin: { title: 'Example', url: '' } });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.path).toEqual(['itemId']);
    expect(savePasskeySchema.safeParse(SAVE).success).toBe(false);
  });

  it('prefers verification and excludes nothing unless the site says so', () => {
    const parsed = savePasskeySchema.parse({ ...SAVE, itemId: 'item_1' });
    expect(parsed.userVerification).toBe('preferred');
    expect(parsed.excludeCredentialIds).toEqual([]);
  });

  it('refuses a user handle or client data that is not base64url, or too long', () => {
    for (const user of [{ ...SAVE.user, id: 'not base64!' }, { ...SAVE.user, id: 'A'.repeat(MAX_USER_HANDLE_B64 + 1) }]) {
      expect(savePasskeySchema.safeParse({ ...SAVE, itemId: 'item_1', user }).success).toBe(false);
    }
    expect(savePasskeySchema.safeParse({ ...SAVE, itemId: 'item_1', clientDataJSON: '' }).success).toBe(false);
    const tooMany = Array.from({ length: MAX_EXCLUDED_CREDENTIALS + 1 }, () => 'AAAA');
    expect(savePasskeySchema.safeParse({ ...SAVE, itemId: 'item_1', excludeCredentialIds: tooMany }).success).toBe(false);
  });

  it('takes an RP id as a lower-case host name only', () => {
    for (const ok of ['example.com', 'login.example.co.uk', 'localhost']) expect(rpIdSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['', 'Example.com', 'https://example.com', 'example.com:443', 'example.com/login']) {
      expect(rpIdSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('signing in with a passkey', () => {
  it('needs the client data and prefers verification', () => {
    expect(assertPasskeySchema.parse({ clientDataJSON: 'eyJ9' })).toEqual({ clientDataJSON: 'eyJ9', userVerification: 'preferred' });
    expect(assertPasskeySchema.safeParse({ clientDataJSON: 'eyJ9', userVerification: 'always' }).success).toBe(false);
  });
});

describe('what the server answers', () => {
  it('reads a match, a saved passkey and an assertion', () => {
    expect(weldpassPasskeyMatchSchema.parse({ ...PASSKEY, itemTitle: 'Example' }).itemTitle).toBe('Example');
    expect(weldpassPasskeyMatchSchema.safeParse(PASSKEY).success).toBe(false);
    const saved = {
      passkey: PASSKEY,
      credentialId: PASSKEY.credentialId,
      attestationObject: 'o2NmbXRkbm9uZQ',
      authenticatorData: 'SZYN5YgO',
      publicKey: 'MFkwEwYH',
      publicKeyAlgorithm: -7,
      transports: ['internal', 'hybrid'],
      userVerified: true,
    };
    expect(weldpassSavedPasskeySchema.parse(saved)).toEqual(saved);
    expect(weldpassSavedPasskeySchema.safeParse({ ...saved, publicKeyAlgorithm: -7.5 }).success).toBe(false);
    const assertion = {
      credentialId: PASSKEY.credentialId,
      authenticatorData: 'SZYN5YgO',
      signature: 'MEUCIQ',
      userHandle: 'dXNlci0x',
      userVerified: false,
    };
    expect(weldpassPasskeyAssertionSchema.parse(assertion)).toEqual(assertion);
  });
});

import { describe, expect, it } from 'vitest';
import { createWeldPassPasskeysApi } from './weldpass-passkeys';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldPass passkeys client (ADR PASS-013)', () => {
  it('matches, saves, signs with and deletes passkeys', async () => {
    const { api, calls } = recordingApi();
    const passkeys = createWeldPassPasskeysApi(api);
    const save = {
      itemId: 'item_1',
      rp: { id: 'example.com' },
      user: { id: 'dXNlci0x', name: 'ada@example.com' },
      clientDataJSON: 'eyJ9',
    };
    expect(await passkeys.matchPasskeys('https://login.example.com/?next=/a&b')).toBe(RESPONSE);
    await passkeys.savePasskey('vault_1', save);
    await passkeys.assertPasskey('vault_1', 'item_1', 'wpk_1', { clientDataJSON: 'eyJ9' });
    await passkeys.deletePasskey('vault_1', 'item_1', 'wpk_1');
    expect(calls).toEqual([
      {
        method: 'GET',
        path: '/weldpass/passkeys/match?url=https%3A%2F%2Flogin.example.com%2F%3Fnext%3D%2Fa%26b',
        body: undefined,
      },
      { method: 'POST', path: '/weldpass/vaults/vault_1/passkeys', body: save },
      {
        method: 'POST',
        path: '/weldpass/vaults/vault_1/items/item_1/passkeys/wpk_1/assert',
        body: { clientDataJSON: 'eyJ9' },
      },
      { method: 'DELETE', path: '/weldpass/vaults/vault_1/items/item_1/passkeys/wpk_1', body: undefined },
    ]);
  });
});

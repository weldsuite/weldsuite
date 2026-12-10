import { describe, expect, it } from 'vitest';
import { createWeldPassPasskeysApi } from './weldpass-passkeys';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldPass client: passkeys', () => {
  it('matches, and deletes under the item', async () => {
    const { api, calls } = recordingApi();
    const client = createWeldPassPasskeysApi(api);

    expect(await client.matchPasskeys('https://example.com/login')).toBe(RESPONSE);
    await client.deletePasskey('wpv_1', 'wpi_1', 'wpk_1');

    expect(calls).toEqual([
      {
        method: 'GET',
        path: '/weldpass/passkeys/match?url=https%3A%2F%2Fexample.com%2Flogin',
        body: undefined,
      },
      {
        method: 'DELETE',
        path: '/weldpass/vaults/wpv_1/items/wpi_1/passkeys/wpk_1',
        body: undefined,
      },
    ]);
  });
});

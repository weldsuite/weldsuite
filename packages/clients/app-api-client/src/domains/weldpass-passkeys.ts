/**
 * WeldPass passkeys (ADR PASS-013): `/api/weldpass/passkeys/match` and the
 * passkey routes under a vault. Rust backend only. The private key never
 * travels: the server signs (see `schemas/weldpass-passkeys`).
 */

import type { ClientApi, DataResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  AssertPasskeyInput,
  SavePasskeyInput,
  WeldPassPasskeyAssertion,
  WeldPassPasskeyMatch,
  WeldPassSavedPasskey,
} from '../schemas/weldpass-passkeys';

export type {
  AssertPasskeyInput,
  PasskeyUserVerification,
  SavePasskeyInput,
  WeldPassPasskey,
  WeldPassPasskeyAssertion,
  WeldPassPasskeyMatch,
  WeldPassSavedPasskey,
} from '../schemas/weldpass-passkeys';

const base = '/weldpass';

const passkeyPath = (vaultId: string, itemId: string, passkeyId: string) =>
  `${base}/vaults/${vaultId}/items/${itemId}/passkeys/${passkeyId}`;

export function createWeldPassPasskeysApi(api: ClientApi) {
  return {
    /** The caller's passkeys whose RP id is the page's host or a parent of it. */
    matchPasskeys(url: string): Promise<DataResponse<WeldPassPasskeyMatch[]>> {
      return api.get(`${base}/passkeys/match${buildQueryString({ url })}`);
    },

    /** Save a new passkey on a login (or a new login): the server makes the key and keeps it. Editor. */
    savePasskey(vaultId: string, body: SavePasskeyInput): Promise<DataResponse<WeldPassSavedPasskey>> {
      return api.post(`${base}/vaults/${vaultId}/passkeys`, body);
    },

    /** Sign a sign-in with a saved passkey. Viewer and up. */
    assertPasskey(
      vaultId: string,
      itemId: string,
      passkeyId: string,
      body: AssertPasskeyInput,
    ): Promise<DataResponse<WeldPassPasskeyAssertion>> {
      return api.post(`${passkeyPath(vaultId, itemId, passkeyId)}/assert`, body);
    },

    /** Delete a passkey: the site stops accepting it from WeldPass. Editor. */
    deletePasskey(vaultId: string, itemId: string, passkeyId: string): Promise<void> {
      return api.delete(passkeyPath(vaultId, itemId, passkeyId));
    },
  };
}

export type WeldPassPasskeysApi = ReturnType<typeof createWeldPassPasskeysApi>;

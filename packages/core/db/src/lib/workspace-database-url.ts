import { decryptWorkspaceDatabaseUrl, type EncryptionKeyring } from './crypto';

/**
 * The connection URL of a workspace's tenant database, from the master
 * `workspaces.database_url` value it was read from.
 *
 *   - Plaintext (starts with postgres(ql)://) → returned as it is.
 *   - Encrypted (v1 / v2 / AAD-bound v3) → decrypted with the keyring.
 *
 * `workspace.id` is the master `workspaces.id` of the row `databaseUrl` was read
 * from. It is the AAD of a v3 value (audit finding 657), so a ciphertext copied
 * onto another workspace's row throws instead of routing that tenant to the
 * wrong database. Every caller must pass the id of the row it selected.
 *
 * A workspace without a stored URL, or an encrypted URL without a key, throws:
 * there is no other place to look the database up.
 */
export async function resolveWorkspaceDatabaseUrl(
  workspace: { id: string; databaseUrl?: string | null },
  encryptionKey?: string | EncryptionKeyring,
): Promise<string> {
  const { databaseUrl } = workspace;
  if (!databaseUrl) throw new Error(`Workspace ${workspace.id} has no database URL`);
  if (databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://')) {
    return databaseUrl;
  }
  // A bare string is the legacy v1 key; a keyring handles v1, v2 and v3.
  const keyring: EncryptionKeyring | undefined =
    typeof encryptionKey === 'string' ? { v1: encryptionKey } : encryptionKey;
  if (!keyring || (!keyring.v1 && !keyring.v2)) {
    throw new Error(`Workspace ${workspace.id} has an encrypted database URL and no key is set to open it`);
  }
  return decryptWorkspaceDatabaseUrl(databaseUrl, workspace.id, keyring);
}

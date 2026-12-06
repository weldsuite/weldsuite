/**
 * Encrypts a registration document in the browser for DIDWW, so WeldSuite
 * never receives the clear file (ADR CALL-012). The scheme is DIDWW's
 * (`@didww/encrypt`):
 *
 * - the file with AES-256-CBC (PKCS#7 padding), a random 32-byte key and a
 *   random 16-byte IV;
 * - the key and the IV (48 bytes) with RSA-OAEP (SHA-256), once for each of
 *   DIDWW's public keys, in the order DIDWW lists them;
 * - the output is those RSA blocks one after the other, then the ciphertext.
 *
 * WebCrypto's AES-CBC pads with PKCS#7, as DIDWW expects.
 */

const AES_KEY_BYTES = 32;
const AES_IV_BYTES = 16;

/**
 * The largest file a person may choose. DIDWW and WeldSuite take an encrypted
 * file of 20 MB at most; encrypting adds an RSA block per key (512 bytes at
 * most for a 4096-bit key) and up to 16 bytes of padding, so 4 KB is kept free.
 */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024 - 4096;

/** What a registration document may be: a PDF or an image. */
export const ACCEPTED_DOCUMENT_TYPES = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/heic': ['.heic'],
};

/** An SPKI PEM (`-----BEGIN PUBLIC KEY-----`) as the DER bytes WebCrypto imports. */
export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('-----'))
    .join('');
  // atob gives one character per byte, so every code point is below 256.
  return Uint8Array.from(atob(body), (char) => char.codePointAt(0) ?? 0);
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function importPublicKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', pemToDer(pem), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
}

/** Encrypts `data` for DIDWW's `publicKeyPems`; the result is what is uploaded as an `.enc` file. */
export async function encryptForDidww(
  data: ArrayBuffer | Uint8Array<ArrayBuffer>,
  publicKeyPems: readonly string[],
): Promise<Uint8Array<ArrayBuffer>> {
  if (publicKeyPems.length === 0) throw new Error('No public key to encrypt for');

  const aesKeyBytes = randomBytes(AES_KEY_BYTES);
  const iv = randomBytes(AES_IV_BYTES);

  const aesKey = await crypto.subtle.importKey('raw', aesKeyBytes, { name: 'AES-CBC' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, aesKey, data));

  const credentials = new Uint8Array(AES_KEY_BYTES + AES_IV_BYTES);
  credentials.set(aesKeyBytes, 0);
  credentials.set(iv, AES_KEY_BYTES);

  // One block per key, in the order of the keys.
  const blocks = await Promise.all(
    publicKeyPems.map(async (pem) => {
      const publicKey = await importPublicKey(pem);
      return new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, credentials));
    }),
  );

  const total = blocks.reduce((sum, block) => sum + block.length, 0) + ciphertext.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.length;
  }
  out.set(ciphertext, offset);
  return out;
}

/** Reads and encrypts a file chosen by the user. */
export async function encryptFileForDidww(file: Blob, publicKeyPems: readonly string[]): Promise<Blob> {
  const encrypted = await encryptForDidww(await file.arrayBuffer(), publicKeyPems);
  return new Blob([encrypted], { type: 'application/octet-stream' });
}

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encryptFileForDidww, encryptForDidww, pemToDer } from './encrypt-document';

const subtle = crypto.subtle;
const RSA_BYTES = 256;

async function generateKeyPair() {
  return subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  );
}

async function toPem(publicKey: CryptoKey): Promise<string> {
  const der = new Uint8Array(await subtle.exportKey('spki', publicKey));
  const base64 = btoa(String.fromCharCode(...der));
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----\n`;
}

/** What DIDWW does: an RSA block opens the key and the IV, the rest is AES-256-CBC. */
async function decrypt(encrypted: Uint8Array<ArrayBuffer>, privateKey: CryptoKey, keyIndex: number, keyCount: number) {
  const block = encrypted.slice(keyIndex * RSA_BYTES, (keyIndex + 1) * RSA_BYTES);
  const credentials = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, block));
  expect(credentials).toHaveLength(48);
  const aesKey = await subtle.importKey('raw', credentials.slice(0, 32), { name: 'AES-CBC' }, false, ['decrypt']);
  const ciphertext = encrypted.slice(keyCount * RSA_BYTES);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: credentials.slice(32, 48) }, aesKey, ciphertext));
}

describe('encryptForDidww', () => {
  it('round-trips with each of the two keys, in order', async () => {
    const first = await generateKeyPair();
    const second = await generateKeyPair();
    const pems = [await toPem(first.publicKey), await toPem(second.publicKey)];
    const clear = new TextEncoder().encode('passport scan, not a real one');

    const encrypted = await encryptForDidww(clear, pems);

    expect(await decrypt(encrypted, first.privateKey, 0, 2)).toEqual(clear);
    expect(await decrypt(encrypted, second.privateKey, 1, 2)).toEqual(clear);
  });

  it('lays out the RSA blocks first and the padded ciphertext after them', async () => {
    const pair = await generateKeyPair();
    const pem = await toPem(pair.publicKey);
    const encrypted = await encryptForDidww(new Uint8Array(20), [pem, pem]);
    // Two 256-byte RSA blocks, then 20 bytes padded up to the next multiple of 16: 32.
    expect(encrypted).toHaveLength(2 * RSA_BYTES + 32);
  });

  it('uses a fresh key and IV every time', async () => {
    const pair = await generateKeyPair();
    const pem = await toPem(pair.publicKey);
    const clear = new Uint8Array([1, 2, 3]);
    const a = await encryptForDidww(clear, [pem]);
    const b = await encryptForDidww(clear, [pem]);
    expect(a).not.toEqual(b);
  });

  it('never holds the clear bytes in its output', async () => {
    const pair = await generateKeyPair();
    const clear = new TextEncoder().encode('0123456789abcdef0123456789abcdef');
    const encrypted = await encryptForDidww(clear, [await toPem(pair.publicKey)]);
    expect(Buffer.from(encrypted).includes(Buffer.from(clear))).toBe(false);
  });

  it('needs a key', async () => {
    await expect(encryptForDidww(new Uint8Array(1), [])).rejects.toThrow('No public key');
  });
});

describe('encryptFileForDidww', () => {
  it('encrypts the bytes of a file', async () => {
    const pair = await generateKeyPair();
    const bytes = new Uint8Array([9, 8, 7, 6, 5]);
    const blob = await encryptFileForDidww(new Blob([bytes]), [await toPem(pair.publicKey)]);
    const out = new Uint8Array(await blob.arrayBuffer());
    expect(await decrypt(out, pair.privateKey, 0, 1)).toEqual(bytes);
  });
});

describe('pemToDer', () => {
  it('drops the armour and decodes the base64', () => {
    expect(Array.from(pemToDer('-----BEGIN PUBLIC KEY-----\nAQID\n-----END PUBLIC KEY-----\n'))).toEqual([1, 2, 3]);
  });
});

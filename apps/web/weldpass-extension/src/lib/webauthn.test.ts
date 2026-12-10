import { describe, expect, it } from 'vitest';
import {
  clientDataJSON,
  createUnsupported,
  fromBase64url,
  isOwnSignInServer,
  isRequestId,
  readPasskeyRequest,
  rpVerdict,
  toBase64url,
  userVerificationOf,
  type CreateRequestJson,
} from './webauthn';

const CHALLENGE = toBase64url(new Uint8Array(32).fill(7));

const create = (patch: Partial<CreateRequestJson> = {}): CreateRequestJson => ({
  challenge: CHALLENGE,
  rp: { id: 'example.com', name: 'Example' },
  user: { id: 'dXNlcg', name: 'ada@example.com' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  ...patch,
});

describe('base64url', () => {
  it('round-trips bytes without padding', () => {
    const bytes = Uint8Array.from([0, 251, 255, 1, 2]);
    const text = toBase64url(bytes);
    expect(text).toBe('APv_AQI');
    expect(Array.from(fromBase64url(text))).toEqual(Array.from(bytes));
  });
});

describe('readPasskeyRequest', () => {
  it('reads a get request field by field', () => {
    expect(
      readPasskeyRequest({
        kind: 'get',
        mediation: 'conditional',
        publicKey: { challenge: CHALLENGE, rpId: 'example.com', allowCredentials: [{ id: 'AAEC', type: 'public-key' }], extra: 1 },
      }),
    ).toEqual({
      kind: 'get',
      mediation: 'conditional',
      publicKey: { challenge: CHALLENGE, rpId: 'example.com', allowCredentials: [{ id: 'AAEC' }] },
    });
  });

  it('reads a create request, dropping what it does not know', () => {
    const request = readPasskeyRequest({ kind: 'create', publicKey: { ...create(), timeout: 60000 } });
    expect(request).toEqual({ kind: 'create', publicKey: create() });
  });

  it('refuses anything that is not a request it can read', () => {
    for (const raw of [
      null,
      'get',
      { kind: 'get' },
      { kind: 'other', publicKey: {} },
      // A challenge shorter than WebAuthn's 16 bytes, or not base64url.
      { kind: 'get', publicKey: { challenge: 'AAAA' } },
      { kind: 'get', publicKey: { challenge: `${CHALLENGE}+/` } },
      { kind: 'get', publicKey: { challenge: CHALLENGE, rpId: 42 } },
      { kind: 'get', publicKey: { challenge: CHALLENGE, allowCredentials: [{ id: '' }] } },
      { kind: 'get', publicKey: { challenge: CHALLENGE, allowCredentials: 'all' } },
      { kind: 'get', publicKey: { challenge: CHALLENGE, allowCredentials: Array.from({ length: 101 }, () => ({ id: 'AA' })) } },
      { kind: 'create', publicKey: { ...create(), user: { id: 'x'.repeat(87), name: 'ada' } } },
      { kind: 'create', publicKey: { ...create(), user: { id: 'dXNlcg' } } },
      { kind: 'create', publicKey: { ...create(), pubKeyCredParams: [{ type: 'public-key', alg: 'ES256' }] } },
    ]) {
      expect(readPasskeyRequest(raw), JSON.stringify(raw)?.slice(0, 80)).toBeNull();
    }
  });

  it('takes an unknown mediation as an ordinary request', () => {
    expect(readPasskeyRequest({ kind: 'get', mediation: 'sideways', publicKey: { challenge: CHALLENGE } })).toMatchObject({
      mediation: 'optional',
    });
  });
});

describe('rpVerdict', () => {
  it("takes the page's host, or a parent of it that isn't a public suffix", () => {
    expect(rpVerdict('https://login.example.com/signin?x=1', undefined)).toEqual({
      ok: true,
      origin: 'https://login.example.com',
      host: 'login.example.com',
      rpId: 'login.example.com',
    });
    expect(rpVerdict('https://login.example.com/', 'Example.COM')).toMatchObject({ ok: true, rpId: 'example.com' });
    expect(rpVerdict('https://id.weldsuite.eu:8443/', 'weldsuite.eu')).toMatchObject({
      ok: true,
      origin: 'https://id.weldsuite.eu:8443',
    });
    expect(rpVerdict('http://localhost:3000/', undefined)).toMatchObject({ ok: true, rpId: 'localhost' });
  });

  it('refuses another site, a look-alike, a public suffix and an IP address', () => {
    expect(rpVerdict('https://login.example.com/', 'other.com')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://badexample.com/', 'example.com')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://example.com/', 'login.example.com')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://a.github.io/', 'github.io')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://example.co.uk/', 'co.uk')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://www.example.com/', 'com')).toEqual({ ok: false, reason: 'bad-rp-id' });
    expect(rpVerdict('https://192.168.1.10/', undefined)).toEqual({ ok: false, reason: 'bad-rp-id' });
  });

  it('refuses a page that is not https or localhost', () => {
    expect(rpVerdict('http://example.com/', undefined)).toEqual({ ok: false, reason: 'insecure-page' });
    expect(rpVerdict('file:///tmp/x.html', undefined)).toEqual({ ok: false, reason: 'insecure-page' });
    expect(rpVerdict('not a url', undefined)).toEqual({ ok: false, reason: 'insecure-page' });
  });
});

describe('createUnsupported', () => {
  it('offers to save an ES256 platform passkey', () => {
    expect(createUnsupported(create())).toBeNull();
    expect(createUnsupported(create({ pubKeyCredParams: [] }))).toBeNull();
    expect(createUnsupported(create({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }, { type: 'public-key', alg: -7 }] }))).toBeNull();
  });

  it('leaves security keys, enterprise attestation and other algorithms to the browser', () => {
    expect(createUnsupported(create({ authenticatorSelection: { authenticatorAttachment: 'cross-platform' } }))).toBe(
      'attachment',
    );
    expect(createUnsupported(create({ attestation: 'enterprise' }))).toBe('attestation');
    expect(createUnsupported(create({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] }))).toBe('algorithm');
  });
});

describe('userVerificationOf', () => {
  it('reads required and discouraged, and takes anything else as preferred', () => {
    expect(userVerificationOf({ kind: 'get', mediation: 'optional', publicKey: { challenge: CHALLENGE, userVerification: 'required' } })).toBe(
      'required',
    );
    expect(userVerificationOf({ kind: 'create', publicKey: create({ authenticatorSelection: { userVerification: 'discouraged' } }) })).toBe(
      'discouraged',
    );
    expect(userVerificationOf({ kind: 'get', mediation: 'optional', publicKey: { challenge: CHALLENGE, userVerification: 'always' } })).toBe(
      'preferred',
    );
  });
});

describe('clientDataJSON', () => {
  it('is the type, the challenge and the origin, in the order WebAuthn writes them', () => {
    const text = new TextDecoder().decode(fromBase64url(clientDataJSON('webauthn.get', CHALLENGE, 'https://example.com')));
    expect(text).toBe(`{"type":"webauthn.get","challenge":"${CHALLENGE}","origin":"https://example.com","crossOrigin":false}`);
  });
});

describe('isOwnSignInServer', () => {
  it("knows the sign-in server's host and its parents", () => {
    expect(isOwnSignInServer('auth.weldsuite.eu', 'https://auth.weldsuite.eu')).toBe(true);
    expect(isOwnSignInServer('weldsuite.eu', 'https://auth.weldsuite.eu/')).toBe(true);
    expect(isOwnSignInServer('example.com', 'https://auth.weldsuite.eu')).toBe(false);
    expect(isOwnSignInServer('eu', null)).toBe(false);
  });
});

describe('isRequestId', () => {
  it('takes a UUID and nothing odd', () => {
    expect(isRequestId('0b5f8a52-1e6c-4f3e-9d2a-6c1e0f6b7a10')).toBe(true);
    expect(isRequestId('short')).toBe(false);
    expect(isRequestId('a'.repeat(65))).toBe(false);
    expect(isRequestId('<script>alert(1)</script>')).toBe(false);
    expect(isRequestId(7)).toBe(false);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTENT_SOURCE, PAGE_SOURCE, fromBase64url, toBase64url, type PasskeyResultJson } from '../lib/passkey-wire';
import { installPasskeyProvider, readCreateOptions, readGetOptions } from './passkey-page';

const CHALLENGE = new Uint8Array(32).fill(3);

/** A page: the browser's own WebAuthn (spied), and the window the content script shares. */
function page(options: { contentScript?: boolean; passkeys?: boolean; readyOrigin?: string } = {}) {
  const nativeGet = vi.fn(async (_options?: CredentialRequestOptions): Promise<Credential | null> => null);
  const nativeCreate = vi.fn(async (_options?: CredentialCreationOptions): Promise<Credential | null> => null);
  class FakeCredentialsContainer {
    get(request?: CredentialRequestOptions) {
      return nativeGet(request);
    }
    create(request?: CredentialCreationOptions) {
      return nativeCreate(request);
    }
  }
  class FakePublicKeyCredential {
    static isUserVerifyingPlatformAuthenticatorAvailable = async () => false;
    static isConditionalMediationAvailable = async () => false;
    static getClientCapabilities = async () => ({ conditionalGet: false, hybridTransport: true });
  }
  class FakeAssertionResponse {}
  class FakeAttestationResponse {}

  const events = new EventTarget();
  const fromPage: Array<Record<string, unknown>> = [];
  const win = {
    navigator: { credentials: new FakeCredentialsContainer() },
    location: { origin: 'https://id.example.com' },
    crypto: globalThis.crypto,
    CredentialsContainer: FakeCredentialsContainer,
    PublicKeyCredential: FakePublicKeyCredential,
    AuthenticatorAssertionResponse: FakeAssertionResponse,
    AuthenticatorAttestationResponse: FakeAttestationResponse,
    addEventListener: events.addEventListener.bind(events),
    postMessage: (message: unknown, targetOrigin: string) => {
      expect(targetOrigin).toBe('/');
      const data = message as Record<string, unknown>;
      if (data.source === PAGE_SOURCE) fromPage.push(data);
      queueMicrotask(() => events.dispatchEvent(Object.assign(new Event('message'), { data, source: win, origin: win.location.origin })));
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  /** What the content script would post back. */
  const answer = (id: unknown, result: PasskeyResultJson) =>
    events.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { source: CONTENT_SOURCE, type: 'result', id, result },
        source: win,
        origin: win.location.origin,
      }),
    );
  installPasskeyProvider(win as unknown as Parameters<typeof installPasskeyProvider>[0]);
  if (options.contentScript !== false) {
    events.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { source: CONTENT_SOURCE, type: 'ready', passkeys: options.passkeys ?? true },
        source: win,
        origin: options.readyOrigin ?? win.location.origin,
      }),
    );
  }
  const credentials = win.navigator.credentials as unknown as CredentialsContainer;
  const requests = () => fromPage.filter((message) => message.type === 'request');
  const nextRequest = async () => {
    await vi.waitFor(() => expect(requests().length).toBeGreaterThan(0));
    return requests().at(-1) as { id: string; request: Record<string, unknown> };
  };
  return { win, credentials, nativeGet, nativeCreate, fromPage, answer, nextRequest, FakePublicKeyCredential, FakeAssertionResponse, FakeAttestationResponse };
}

const getOptions = (patch: Partial<PublicKeyCredentialRequestOptions> = {}, extra: Partial<CredentialRequestOptions> = {}) =>
  ({
    publicKey: { challenge: CHALLENGE, rpId: 'example.com', userVerification: 'required', ...patch },
    ...extra,
  }) as CredentialRequestOptions;

const createOptions = (patch: Record<string, unknown> = {}) =>
  ({
    publicKey: {
      challenge: CHALLENGE,
      rp: { id: 'example.com', name: 'Example' },
      user: { id: new TextEncoder().encode('user-1'), name: 'ada@example.com', displayName: 'Ada' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      ...patch,
    },
  }) as unknown as CredentialCreationOptions;

afterEach(() => {
  vi.useRealTimers();
});

describe('reading what the site asked', () => {
  it('turns buffers into base64url and keeps what WeldPass decides on', () => {
    expect(readGetOptions(getOptions({ allowCredentials: [{ type: 'public-key', id: Uint8Array.of(1, 2, 3) }] }, { mediation: 'conditional' }))).toEqual({
      kind: 'get',
      mediation: 'conditional',
      publicKey: {
        challenge: toBase64url(CHALLENGE),
        rpId: 'example.com',
        allowCredentials: [{ id: 'AQID' }],
        userVerification: 'required',
      },
    });
    expect(readCreateOptions(createOptions())).toMatchObject({
      kind: 'create',
      publicKey: { user: { id: toBase64url(new TextEncoder().encode('user-1')), name: 'ada@example.com' } },
    });
  });

  it('leaves the browser what WeldPass cannot answer', () => {
    expect(readGetOptions(undefined)).toBeNull();
    expect(readGetOptions({ password: true } as CredentialRequestOptions)).toBeNull();
    expect(readGetOptions(getOptions({}, { mediation: 'silent' }))).toBeNull();
    expect(readGetOptions(getOptions({ extensions: { prf: { eval: { first: new Uint8Array(32) } } } } as never))).toBeNull();
    expect(readGetOptions(getOptions({ challenge: 'not a buffer' as never }))).toBeNull();
    // A silent registration after a password sign-in: WeldPass saves only after a click.
    expect(readCreateOptions({ ...createOptions(), mediation: 'conditional' } as CredentialCreationOptions)).toBeNull();
    expect(readCreateOptions(createOptions({ extensions: { largeBlob: { support: 'required' } } }))).toBeNull();
  });
});

describe('installPasskeyProvider', () => {
  it('passes anything that is not a passkey request straight to the browser', async () => {
    const p = page();
    const options = { password: true } as CredentialRequestOptions;
    await p.credentials.get(options);
    expect(p.nativeGet).toHaveBeenCalledWith(options);
    expect(p.fromPage.filter((message) => message.type === 'request')).toEqual([]);
  });

  it('hands the request to the browser when the extension never answers', async () => {
    vi.useFakeTimers();
    const p = page({ contentScript: false });
    const options = getOptions();
    const result = p.credentials.get(options);
    await vi.advanceTimersByTimeAsync(3000);
    await result;
    expect(p.nativeGet).toHaveBeenCalledWith(options);
  });

  it('hands the request to the browser when the worker says so', async () => {
    const p = page();
    const options = getOptions();
    const result = p.credentials.get(options);
    const { id } = await p.nextRequest();
    p.answer(id, { kind: 'native' });
    await result;
    expect(p.nativeGet).toHaveBeenCalledWith(options);
  });

  it("answers with a PublicKeyCredential the site's checks accept", async () => {
    const p = page();
    const result = p.credentials.get(getOptions());
    const { id, request } = await p.nextRequest();
    expect(request).toMatchObject({ kind: 'get', publicKey: { rpId: 'example.com' } });
    p.answer(id, {
      kind: 'assertion',
      id: 'Y3JlZA',
      clientDataJSON: 'e30',
      authenticatorData: 'YXV0aA',
      signature: 'c2ln',
      userHandle: 'dXNlcg',
    });
    const credential = (await result) as PublicKeyCredential;
    expect(credential).toBeInstanceOf(p.FakePublicKeyCredential);
    expect(credential.response).toBeInstanceOf(p.FakeAssertionResponse);
    expect(credential.id).toBe('Y3JlZA');
    expect(credential.type).toBe('public-key');
    expect(credential.authenticatorAttachment).toBe('platform');
    expect(new Uint8Array(credential.rawId)).toEqual(fromBase64url('Y3JlZA'));
    const response = credential.response as AuthenticatorAssertionResponse;
    expect(new TextDecoder().decode(response.signature)).toBe('sig');
    expect(new TextDecoder().decode(response.userHandle!)).toBe('user');
    expect(credential.getClientExtensionResults()).toEqual({});
    expect(JSON.parse(JSON.stringify(credential))).toEqual({
      id: 'Y3JlZA',
      rawId: 'Y3JlZA',
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { clientDataJSON: 'e30', authenticatorData: 'YXV0aA', signature: 'c2ln', userHandle: 'dXNlcg' },
    });
    expect(p.nativeGet).not.toHaveBeenCalled();
  });

  it('answers a registration with an attestation response', async () => {
    const p = page();
    const result = p.credentials.create(createOptions({ extensions: { credProps: true } }));
    const { id } = await p.nextRequest();
    p.answer(id, {
      kind: 'attestation',
      id: 'bmV3',
      clientDataJSON: 'e30',
      attestationObject: 'YXR0',
      authenticatorData: 'YXV0aA',
      publicKey: 'c3BraQ',
      publicKeyAlgorithm: -7,
      transports: ['internal', 'hybrid'],
    });
    const credential = (await result) as PublicKeyCredential;
    const response = credential.response as AuthenticatorAttestationResponse;
    expect(response).toBeInstanceOf(p.FakeAttestationResponse);
    expect(response.getTransports()).toEqual(['internal', 'hybrid']);
    expect(response.getPublicKeyAlgorithm()).toBe(-7);
    expect(new TextDecoder().decode(response.getPublicKey()!)).toBe('spki');
    expect(credential.getClientExtensionResults()).toEqual({ credProps: { rk: true } });
  });

  it('rejects as the browser would when the person closes the dialog', async () => {
    const p = page();
    const result = p.credentials.get(getOptions());
    const { id } = await p.nextRequest();
    p.answer(id, { kind: 'error', name: 'NotAllowedError' });
    await expect(result).rejects.toMatchObject({ name: 'NotAllowedError' });
  });

  it("follows the site's abort signal and tells the extension", async () => {
    const p = page();
    const controller = new AbortController();
    const result = p.credentials.get(getOptions({}, { signal: controller.signal }));
    const { id } = await p.nextRequest();
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(p.fromPage).toContainEqual({ source: PAGE_SOURCE, type: 'abort', id });
  });

  describe('the autofill flow', () => {
    it("takes the browser's own answer when it comes first", async () => {
      const p = page();
      const own = { id: 'from-the-browser' } as Credential;
      let finish: (credential: Credential) => void = () => undefined;
      p.nativeGet.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const result = p.credentials.get(getOptions({}, { mediation: 'conditional' }));
      const { id } = await p.nextRequest();
      p.answer(id, { kind: 'race' });
      await vi.waitFor(() => expect(p.nativeGet).toHaveBeenCalled());
      finish(own);
      await expect(result).resolves.toBe(own);
      expect(p.fromPage).toContainEqual({ source: PAGE_SOURCE, type: 'abort', id });
    });

    it("aborts the browser's own request when the person picks in WeldPass", async () => {
      const p = page();
      let signal: AbortSignal | undefined;
      p.nativeGet.mockImplementationOnce(
        (options) =>
          new Promise((_resolve, reject) => {
            signal = options?.signal ?? undefined;
            signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      );
      const result = p.credentials.get(getOptions({}, { mediation: 'conditional' }));
      const { id } = await p.nextRequest();
      p.answer(id, { kind: 'race' });
      await vi.waitFor(() => expect(signal).toBeDefined());
      p.answer(id, {
        kind: 'assertion',
        id: 'Y3JlZA',
        clientDataJSON: 'e30',
        authenticatorData: 'YXV0aA',
        signature: 'c2ln',
        userHandle: 'dXNlcg',
      });
      await expect(result).resolves.toBeInstanceOf(p.FakePublicKeyCredential);
      expect(signal?.aborted).toBe(true);
    });
  });

  it('says it can verify the person and offer passkeys, but keeps silent registration for the browser', async () => {
    const p = page();
    const statics = p.win.PublicKeyCredential as unknown as Record<string, () => Promise<unknown>>;
    await expect(statics.isUserVerifyingPlatformAuthenticatorAvailable!()).resolves.toBe(true);
    await expect(statics.isConditionalMediationAvailable!()).resolves.toBe(true);
    await expect(statics.getClientCapabilities!()).resolves.toEqual({
      conditionalGet: true,
      hybridTransport: true,
      passkeyPlatformAuthenticator: true,
      userVerifyingPlatformAuthenticator: true,
    });
  });

  it("leaves the browser's answers where WeldPass answers no passkeys", async () => {
    const p = page({ passkeys: false });
    const statics = p.win.PublicKeyCredential as unknown as Record<string, () => Promise<unknown>>;
    await expect(statics.isUserVerifyingPlatformAuthenticatorAvailable!()).resolves.toBe(false);
    await expect(statics.isConditionalMediationAvailable!()).resolves.toBe(false);
    await expect(statics.getClientCapabilities!()).resolves.toEqual({ conditionalGet: false, hybridTransport: true });
  });

  it('ignores a ready from another origin', async () => {
    vi.useFakeTimers();
    const p = page({ readyOrigin: 'https://evil.example' });
    const statics = p.win.PublicKeyCredential as unknown as Record<string, () => Promise<unknown>>;
    const answer = statics.isUserVerifyingPlatformAuthenticatorAvailable!();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(answer).resolves.toBe(false);
  });

  it("gives the browser's answers when the extension never says it is there", async () => {
    vi.useFakeTimers();
    const p = page({ contentScript: false });
    const statics = p.win.PublicKeyCredential as unknown as Record<string, () => Promise<unknown>>;
    const answer = statics.isUserVerifyingPlatformAuthenticatorAvailable!();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(answer).resolves.toBe(false);
  });

  it('wraps once, even when injected again', async () => {
    const p = page();
    const wrapped = p.win.CredentialsContainer.prototype.get;
    installPasskeyProvider(p.win as unknown as Parameters<typeof installPasskeyProvider>[0]);
    expect(p.win.CredentialsContainer.prototype.get).toBe(wrapped);
  });
});

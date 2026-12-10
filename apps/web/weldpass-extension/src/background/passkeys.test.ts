import { ApiError } from '@weldsuite/api-client';
import { describe, expect, it, vi } from 'vitest';
import type { ExtensionApi } from '../lib/api';
import type { FrameCommand, FrameResult } from '../lib/protocol';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { fromBase64url, toBase64url } from '../lib/webauthn';
import { PasskeyBroker } from './passkeys';
import type { SenderKind } from './senders';

type Content = Extract<SenderKind, { kind: 'content' }>;

const NOW = 1_800_000_000_000;
const CHALLENGE = toBase64url(new Uint8Array(32).fill(9));
const REQUEST_ID = '0b5f8a52-1e6c-4f3e-9d2a-6c1e0f6b7a10';
const sender: Content = {
  kind: 'content',
  tabId: 4,
  frameId: 0,
  documentId: 'doc-1',
  url: 'https://id.example.com/sign-in?next=%2F',
};

const PASSKEY = {
  id: 'wpk_1',
  vaultId: 'vault-1',
  itemId: 'item-1',
  itemTitle: 'Example ID',
  credentialId: 'Y3JlZC0x',
  rpId: 'example.com',
  userName: 'ada@example.com',
  userDisplayName: 'Ada',
  createdAt: '2026-12-01T00:00:00Z',
  lastUsedAt: null,
};

const getRequest = (patch: Record<string, unknown> = {}, mediation = 'optional') => ({
  kind: 'get',
  mediation,
  publicKey: { challenge: CHALLENGE, rpId: 'example.com', userVerification: 'required', ...patch },
});

const createRequest = (patch: Record<string, unknown> = {}) => ({
  kind: 'create',
  publicKey: {
    challenge: CHALLENGE,
    rp: { id: 'example.com', name: 'Example' },
    user: { id: 'dXNlci0x', name: 'ada@example.com', displayName: 'Ada' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    excludeCredentials: [],
    ...patch,
  },
});

function harness(options: { settings?: Partial<Settings>; ready?: boolean; passkeys?: unknown[]; reverify?: boolean } = {}) {
  const memory = new Map<string, unknown>();
  const frames: Array<{ tabId: number; command: FrameCommand; target: { frameId: number; documentId?: string } }> = [];
  const frameAnswer: { value: FrameResult | Error } = { value: { status: 'delivered' } };
  let ids = 0;
  const api = {
    listVaults: vi.fn(async () => ({
      data: [
        { id: 'vault-1', name: 'Personal', kind: 'personal', role: 'manager' },
        { id: 'vault-2', name: 'Shared', kind: 'shared', role: 'viewer' },
      ],
    })),
    matchItems: vi.fn(async () => ({
      data: [
        { id: 'item-1', vaultId: 'vault-1', type: 'login', title: 'Example ID', subtitle: 'ada@example.com' },
        { id: 'item-9', vaultId: 'vault-2', type: 'login', title: 'Read only', subtitle: 'ada@example.com' },
      ],
    })),
    matchPasskeys: vi.fn(async () => ({ data: options.passkeys ?? [PASSKEY] })),
    assertPasskey: vi.fn(async () => ({
      data: { credentialId: PASSKEY.credentialId, authenticatorData: 'YXV0aA', signature: 'c2ln', userHandle: 'dXNlci0x', userVerified: true },
    })),
    savePasskey: vi.fn(async () => ({
      data: {
        passkey: PASSKEY,
        credentialId: 'bmV3LWNyZWQ',
        attestationObject: 'YXR0',
        authenticatorData: 'YXV0aA',
        publicKey: 'c3BraQ',
        publicKeyAlgorithm: -7,
        transports: ['internal', 'hybrid'],
        userVerified: true,
      },
    })),
  };
  const broker = new PasskeyBroker({
    memory: {
      get: async <T,>(key: string) => memory.get(key) as T | undefined,
      set: async (key, value) => void memory.set(key, value),
      remove: async (key) => void memory.delete(key),
    },
    memoryKeys: async () => [...memory.keys()],
    sendToFrame: async (tabId, command, target) => {
      frames.push({ tabId, command, target });
      if (frameAnswer.value instanceof Error) throw frameAnswer.value;
      return frameAnswer.value;
    },
    randomId: () => `nonce-${String(++ids).padStart(16, '0')}`,
    now: () => NOW,
    api: async () => api as unknown as ExtensionApi,
    ready: async () => options.ready ?? true,
    settings: async () => ({ ...DEFAULT_SETTINGS, ...options.settings }),
    issuer: () => 'https://id.example.com',
    reverify: async () => options.reverify ?? true,
  });
  return { broker, api, memory, frames, frameAnswer };
}

const decode = (text: string) => JSON.parse(new TextDecoder().decode(fromBase64url(text))) as Record<string, unknown>;

describe('PasskeyBroker.start', () => {
  it('opens the dialog for a sign-in WeldPass has a passkey for', async () => {
    const h = harness();
    await expect(h.broker.start(sender, REQUEST_ID, getRequest())).resolves.toEqual({
      action: 'frame',
      nonce: 'nonce-0000000000000001',
      mode: 'pick',
    });
    expect(h.api.matchPasskeys).toHaveBeenCalledWith('https://id.example.com');
  });

  it("offers the site's autofill flow in the inline menu", async () => {
    const h = harness();
    await expect(h.broker.start(sender, REQUEST_ID, getRequest({}, 'conditional'))).resolves.toEqual({
      action: 'menu',
      nonce: 'nonce-0000000000000001',
    });
    const pending = await h.broker.pendingFor({ tabId: 4, frameId: 0, documentId: 'doc-1' });
    expect(pending?.[1]).toMatchObject({ conditional: true, rpId: 'example.com', origin: 'https://id.example.com' });
    expect(await h.broker.pendingFor({ tabId: 4, frameId: 0, documentId: 'doc-2' })).toBeNull();
    await expect(h.broker.menuPasskeys(pending![1])).resolves.toEqual([
      { id: 'wpk_1', title: 'Example ID', userName: 'ada@example.com (Ada)' },
    ]);
  });

  it('leaves the request to the browser whenever WeldPass has nothing to offer', async () => {
    const cases: Array<[ReturnType<typeof harness>, unknown, Content?]> = [
      [harness({ settings: { passkeys: false } }), getRequest()],
      [harness({ ready: false }), getRequest()],
      [harness({ passkeys: [] }), getRequest()],
      // Another RP id than the passkey's, or an allow list that doesn't name it.
      [harness(), getRequest({ rpId: 'id.example.com' })],
      [harness(), getRequest({ allowCredentials: [{ id: 'b3RoZXI' }] })],
      // An RP id the page may not claim, or a page that isn't https.
      [harness(), getRequest({ rpId: 'other.com' })],
      [harness(), getRequest(), { ...sender, url: 'http://id.example.com/' }],
      // A frame: the browser knows the top origin, WeldPass can't vouch for it.
      [harness(), getRequest(), { ...sender, frameId: 2 }],
      [harness(), getRequest({}, 'silent')],
      // The autofill flow shows in the inline menu: not where menus are off.
      [harness({ settings: { inlineMenus: false } }), getRequest({}, 'conditional')],
      [harness({ settings: { neverMenuHosts: ['example.com'] } }), getRequest({}, 'conditional')],
      [harness(), { kind: 'get', publicKey: { challenge: 'short' } }],
      [harness(), createRequest({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] })],
      [harness(), createRequest({ authenticatorSelection: { authenticatorAttachment: 'cross-platform' } })],
    ];
    for (const [h, request, from] of cases) {
      await expect(h.broker.start(from ?? sender, REQUEST_ID, request), JSON.stringify(request)).resolves.toEqual({
        action: 'native',
      });
      expect(h.memory.size).toBe(0);
    }
    await expect(harness().broker.start(sender, 'x', getRequest())).resolves.toEqual({ action: 'native' });
  });

  it('opens the dialog to save a new passkey when the person can edit a vault', async () => {
    const h = harness();
    await expect(h.broker.start(sender, REQUEST_ID, createRequest())).resolves.toEqual({
      action: 'frame',
      nonce: 'nonce-0000000000000001',
      mode: 'save',
    });
    h.api.listVaults.mockResolvedValueOnce({ data: [{ id: 'vault-2', name: 'Shared', kind: 'shared', role: 'viewer' }] });
    await expect(h.broker.start(sender, REQUEST_ID, createRequest())).resolves.toEqual({ action: 'native' });
  });

  it('lets a newer request from the same frame replace the older one', async () => {
    const h = harness();
    await h.broker.start(sender, REQUEST_ID, getRequest());
    await h.broker.start(sender, 'a1b2c3d4-0000-4000-8000-000000000000', getRequest());
    expect(h.memory.size).toBe(1);
    await expect(h.broker.use(4, 'nonce-0000000000000001', 'wpk_1')).resolves.toEqual({ ok: false, reason: 'expired' });
  });
});

describe('PasskeyBroker sign-in', () => {
  it('has the server sign over clientDataJSON built from the browser-reported origin', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await expect(h.broker.context(4, nonce)).resolves.toEqual({
      mode: 'pick',
      rpId: 'example.com',
      passkeys: [{ id: 'wpk_1', itemTitle: 'Example ID', userName: 'ada@example.com', userDisplayName: 'Ada' }],
    });
    await expect(h.broker.use(4, nonce, 'wpk_1')).resolves.toEqual({ ok: true });

    const [, , , body] = h.api.assertPasskey.mock.calls[0] as unknown as [string, string, string, { clientDataJSON: string; userVerification: string }];
    expect(h.api.assertPasskey.mock.calls[0]?.slice(0, 3)).toEqual(['vault-1', 'item-1', 'wpk_1']);
    expect(body.userVerification).toBe('required');
    expect(decode(body.clientDataJSON)).toEqual({
      type: 'webauthn.get',
      challenge: CHALLENGE,
      origin: 'https://id.example.com',
      crossOrigin: false,
    });
    expect(h.frames).toEqual([
      {
        tabId: 4,
        target: { frameId: 0, documentId: 'doc-1' },
        command: {
          type: 'passkey:result',
          requestId: REQUEST_ID,
          result: {
            kind: 'assertion',
            id: PASSKEY.credentialId,
            clientDataJSON: body.clientDataJSON,
            authenticatorData: 'YXV0aA',
            signature: 'c2ln',
            userHandle: 'dXNlci0x',
          },
        },
      },
    ]);
    // Answered once: the registration is gone.
    await expect(h.broker.use(4, nonce, 'wpk_1')).resolves.toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses a nonce from another tab, a passkey it did not offer, and a stale request', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await expect(h.broker.use(5, nonce, 'wpk_1')).resolves.toEqual({ ok: false, reason: 'expired' });
    await expect(h.broker.use(4, nonce, 'wpk_other')).resolves.toEqual({ ok: false, reason: 'refused' });
    await expect(h.broker.context(4, 'short')).resolves.toBeNull();
    expect(h.api.assertPasskey).not.toHaveBeenCalled();
  });

  it('asks the person to confirm when the server wants a fresh verification, then signs', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    h.api.assertPasskey.mockRejectedValueOnce(
      new ApiError('Confirm', 403, { error: { code: 'REVERIFICATION_REQUIRED', details: { level: 'first_factor', afterMinutes: 720 } } }),
    );
    await expect(h.broker.use(4, nonce, 'wpk_1')).resolves.toEqual({ ok: false, reason: 'reverify' });
    expect(h.frames).toEqual([]);
    await expect(h.broker.reverify(4, nonce)).resolves.toEqual({ ok: true });
    await expect(h.broker.use(4, nonce, 'wpk_1')).resolves.toEqual({ ok: true });
  });

  it('says so when the person does not confirm', async () => {
    const h = harness({ reverify: false });
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await expect(h.broker.reverify(4, nonce)).resolves.toEqual({ ok: false, reason: 'cancelled' });
    await expect(h.broker.reverify(4, 'nonce-9999999999999999')).resolves.toEqual({ ok: false, reason: 'expired' });
  });

  it('reports a document that went away before the answer arrived', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    h.frameAnswer.value = new Error('No frame');
    await expect(h.broker.use(4, nonce, 'wpk_1')).resolves.toEqual({ ok: false, reason: 'page-changed' });
  });

  it('hands the request to the browser, or turns it down, as the person chooses', async () => {
    const h = harness();
    const first = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await expect(h.broker.native(4, first.nonce)).resolves.toEqual({ ok: true });
    const second = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await expect(h.broker.cancel(4, second.nonce, true)).resolves.toEqual({ ok: true });
    expect(h.frames.map((frame) => (frame.command as { result: unknown }).result)).toEqual([
      { kind: 'native' },
      // `exists` means nothing for a sign-in: the site hears a plain refusal.
      { kind: 'error', name: 'NotAllowedError' },
    ]);
  });

  it('forgets a request the page aborted', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, getRequest())) as { nonce: string };
    await h.broker.abort({ ...sender, frameId: 3 }, REQUEST_ID);
    expect(h.memory.size).toBe(1);
    await h.broker.abort(sender, REQUEST_ID);
    await expect(h.broker.context(4, nonce)).resolves.toBeNull();
  });
});

describe('PasskeyBroker save', () => {
  it('lists where the passkey can go and warns about the sign-in server itself', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, createRequest())) as { nonce: string };
    await expect(h.broker.context(4, nonce)).resolves.toEqual({
      mode: 'save',
      rpId: 'example.com',
      rpName: 'Example',
      userName: 'ada@example.com',
      userDisplayName: 'Ada',
      ownSignInServer: true,
      exists: false,
      vaults: [{ id: 'vault-1', name: 'Personal', personal: true }],
      logins: [{ id: 'item-1', vaultId: 'vault-1', title: 'Example ID', username: 'ada@example.com' }],
    });
  });

  it('saves on a new login and hands the page its attestation', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, createRequest())) as { nonce: string };
    await expect(h.broker.save(4, nonce, 'vault-1', null)).resolves.toEqual({ ok: true });
    const [vaultId, body] = h.api.savePasskey.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(vaultId).toBe('vault-1');
    expect(body).toMatchObject({
      newLogin: { title: 'Example', url: 'https://id.example.com' },
      rp: { id: 'example.com', name: 'Example' },
      user: { id: 'dXNlci0x', name: 'ada@example.com', displayName: 'Ada' },
      userVerification: 'preferred',
      excludeCredentialIds: [],
    });
    expect(body.itemId).toBeUndefined();
    expect(decode(body.clientDataJSON as string)).toMatchObject({ type: 'webauthn.create', origin: 'https://id.example.com' });
    expect((h.frames[0]?.command as { result: unknown }).result).toEqual({
      kind: 'attestation',
      id: 'bmV3LWNyZWQ',
      clientDataJSON: body.clientDataJSON,
      attestationObject: 'YXR0',
      authenticatorData: 'YXV0aA',
      publicKey: 'c3BraQ',
      publicKeyAlgorithm: -7,
      transports: ['internal', 'hybrid'],
    });
  });

  it('saves on a saved login of the site, and only into a vault the person can edit', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(sender, REQUEST_ID, createRequest())) as { nonce: string };
    await expect(h.broker.save(4, nonce, 'vault-2', 'item-9')).resolves.toEqual({ ok: false, reason: 'refused' });
    await expect(h.broker.save(4, nonce, 'vault-1', 'item-404')).resolves.toEqual({ ok: false, reason: 'refused' });
    await expect(h.broker.save(4, nonce, 'vault-1', 'item-1')).resolves.toEqual({ ok: true });
    expect(h.api.savePasskey).toHaveBeenCalledTimes(1);
    expect((h.api.savePasskey.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]).toMatchObject({
      itemId: 'item-1',
    });
  });

  it('knows a passkey the site excludes, and tells the site only after the person saw it', async () => {
    const h = harness();
    const { nonce } = (await h.broker.start(
      sender,
      REQUEST_ID,
      createRequest({ excludeCredentials: [{ id: PASSKEY.credentialId }] }),
    )) as { nonce: string };
    await expect(h.broker.context(4, nonce)).resolves.toMatchObject({ exists: true });
    h.api.savePasskey.mockRejectedValueOnce(new ApiError('Exists', 409, { error: { code: 'PASSKEY_EXISTS' } }));
    await expect(h.broker.save(4, nonce, 'vault-1', null)).resolves.toEqual({ ok: false, reason: 'exists' });
    await expect(h.broker.cancel(4, nonce, true)).resolves.toEqual({ ok: true });
    expect((h.frames[0]?.command as { result: unknown }).result).toEqual({ kind: 'error', name: 'InvalidStateError' });
  });

  it('clears a closed tab and everything on sign-out', async () => {
    const h = harness();
    await h.broker.start(sender, REQUEST_ID, getRequest());
    await h.broker.start({ ...sender, tabId: 8 }, REQUEST_ID, getRequest());
    await h.broker.clearTab(4);
    expect(h.memory.size).toBe(1);
    await h.broker.clearAll();
    expect(h.memory.size).toBe(0);
  });
});

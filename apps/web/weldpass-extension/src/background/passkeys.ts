/**
 * Passkeys in the service worker (ADR PASS-013). The server makes each key
 * pair, keeps the private key and signs; this decides which requests
 * WeldPass answers, and hands the signed answer to the one frame that asked.
 *
 * - A request comes from the page script through the content script. Its
 *   origin is the content script's sender URL, which the browser sets; the
 *   RP id must be that host or a parent of it, never a public suffix
 *   (`rpVerdict`). `clientDataJSON` is built here from that origin and the
 *   site's challenge, never by the page.
 * - Anything WeldPass can't or shouldn't answer (off in the settings, signed
 *   out, no passkey for the site, an algorithm or authenticator WeldPass
 *   doesn't offer) goes to the browser's own flow.
 * - A passkey is used or saved only after a trusted click in the extension's
 *   own frame (the passkey dialog, or the inline menu for the site's autofill
 *   flow). The registration ties that frame's nonce to the requesting frame's
 *   tab, frame and document.
 * - The answer goes back with `sendToFrame` to that document only.
 *
 * Registrations live in `chrome.storage.session` (`weldpass:passkey:<nonce>`)
 * because MV3 stops an idle worker.
 */

import type { WeldPassItem, WeldPassVault } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import type { WeldPassPasskeyMatch } from '@weldsuite/app-api-client/domains/weldpass-passkeys';
import type { PasskeyUserVerification } from '@weldsuite/app-api-client/schemas/weldpass-passkeys';
import { isApiError } from '@weldsuite/api-client';
import type { ExtensionApi } from '../lib/api';
import type {
  FrameCommand,
  FrameResult,
  MenuPasskey,
  PasskeyChoice,
  PasskeyContext,
  PasskeyOutcome,
  PasskeyResultJson,
  PasskeyStart,
  ReverifyOutcome,
} from '../lib/protocol';
import { isListed, type Settings } from '../lib/settings';
import {
  clientDataJSON,
  createUnsupported,
  isOwnSignInServer,
  isRequestId,
  readPasskeyRequest,
  rpVerdict,
  userVerificationOf,
  type PasskeyRequestJson,
} from '../lib/webauthn';
import type { MemoryStore } from './save-queue';
import type { SenderKind } from './senders';

type Content = Extract<SenderKind, { kind: 'content' }>;

export const PASSKEY_PREFIX = 'weldpass:passkey:';
const passkeyKey = (nonce: string) => `${PASSKEY_PREFIX}${nonce}`;
const REGISTRATION_TTL_MS = 10 * 60_000;

export interface PasskeyRegistration {
  tabId: number;
  frameId: number;
  documentId?: string;
  /** The requesting frame's origin, from the sender URL. */
  origin: string;
  host: string;
  rpId: string;
  /** The page script's id for the request, which the answer names. */
  requestId: string;
  ceremony: 'get' | 'create';
  conditional: boolean;
  challenge: string;
  userVerification: PasskeyUserVerification;
  /** `get`: the site's `allowCredentials` (empty: any of its passkeys). */
  allowCredentialIds: string[];
  /** `create` only. */
  create?: {
    rpName: string | null;
    user: { id: string; name: string; displayName: string | null };
    excludeCredentialIds: string[];
  };
  at: number;
}

export interface PasskeyBrokerDeps {
  memory: MemoryStore;
  memoryKeys: () => Promise<string[]>;
  sendToFrame: (
    tabId: number,
    command: FrameCommand,
    target: { frameId: number; documentId?: string },
  ) => Promise<FrameResult | undefined>;
  randomId: () => string;
  now: () => number;
  /** The API; throws when signed out or no workspace is picked. */
  api: () => Promise<ExtensionApi>;
  /** Signed in, with a workspace: the API can be called. */
  ready: () => Promise<boolean>;
  settings: () => Promise<Settings>;
  /** The current sign-in server, for the warning on a passkey for it. */
  issuer: () => string | null;
  /** Confirm at the sign-in server (`prompt=login`); true when the person did. */
  reverify: () => Promise<boolean>;
}

/** Editors and managers may save to a vault. */
const canEdit = (vault: { role: string | null }) => vault.role === 'editor' || vault.role === 'manager';

const NATIVE: PasskeyStart = { action: 'native' };

/** What every registration carries, before its ceremony's own fields. */
type RegistrationBase = Omit<PasskeyRegistration, 'ceremony' | 'conditional' | 'allowCredentialIds' | 'create'>;
type GetPasskeyRequest = Extract<PasskeyRequestJson, { kind: 'get' }>;
type CreatePasskeyRequest = Extract<PasskeyRequestJson, { kind: 'create' }>;

const isReverification = (error: unknown) => isApiError(error) && error.code === 'REVERIFICATION_REQUIRED';
const isExists = (error: unknown) => isApiError(error) && error.status === 409;

function frameTarget(registration: { frameId: number; documentId?: string }) {
  return registration.documentId
    ? { frameId: registration.frameId, documentId: registration.documentId }
    : { frameId: registration.frameId };
}

export class PasskeyBroker {
  constructor(private readonly deps: PasskeyBrokerDeps) {}

  // ── a request from the page ───────────────────────────────────────────────

  /** The page asked for a passkey: WeldPass's dialog, its inline menu, or the browser's own flow. */
  async start(sender: Content, requestId: unknown, raw: unknown): Promise<PasskeyStart> {
    // Top-level documents only. A framed request needs `crossOrigin: true` and
    // the top origin in clientDataJSON, and the worker can't vouch for the top
    // origin a frame reports, so the browser answers those itself.
    if (sender.frameId !== 0 || !isRequestId(requestId)) return NATIVE;
    const request = readPasskeyRequest(raw);
    if (!request || (request.kind === 'get' && request.mediation === 'silent')) return NATIVE;
    const verdict = rpVerdict(sender.url, request.kind === 'get' ? request.publicKey.rpId : request.publicKey.rp.id);
    if (!verdict.ok) return NATIVE;

    const settings = await this.deps.settings();
    if (!settings.passkeys || !(await this.deps.ready())) return NATIVE;
    // A newer request from the same document replaces any older one.
    await this.dropFor(sender);

    const base: RegistrationBase = {
      tabId: sender.tabId,
      frameId: sender.frameId,
      ...(sender.documentId ? { documentId: sender.documentId } : {}),
      origin: verdict.origin,
      host: verdict.host,
      rpId: verdict.rpId,
      requestId,
      challenge: request.publicKey.challenge,
      userVerification: userVerificationOf(request),
      at: this.deps.now(),
    };

    return request.kind === 'get' ? this.startGet(base, request, settings) : this.startCreate(base, request);
  }

  /** A sign-in: the dialog for a button, the inline menu for the autofill flow. */
  private async startGet(base: RegistrationBase, request: GetPasskeyRequest, settings: Settings): Promise<PasskeyStart> {
    const conditional = request.mediation === 'conditional';
    // The autofill flow shows in WeldPass's inline menu: not where it never shows.
    if (conditional && (!settings.inlineMenus || isListed(base.host, settings.neverMenuHosts))) return NATIVE;
    const registration: PasskeyRegistration = {
      ...base,
      ceremony: 'get',
      conditional,
      allowCredentialIds: request.publicKey.allowCredentials?.map((ref) => ref.id) ?? [],
    };
    if ((await this.offered(registration)).length === 0) return NATIVE;
    const nonce = await this.register(registration);
    return conditional ? { action: 'menu', nonce } : { action: 'frame', nonce, mode: 'pick' };
  }

  /** A new passkey: the dialog to save it, when WeldPass can make it and the person can edit a vault. */
  private async startCreate(base: RegistrationBase, request: CreatePasskeyRequest): Promise<PasskeyStart> {
    if (createUnsupported(request.publicKey)) return NATIVE;
    const api = await this.deps.api();
    const vaults = (await api.listVaults()).data.filter(canEdit);
    if (vaults.length === 0) return NATIVE;
    const { rp, user, excludeCredentials } = request.publicKey;
    const nonce = await this.register({
      ...base,
      ceremony: 'create',
      conditional: false,
      allowCredentialIds: [],
      create: {
        rpName: rp.name?.trim() || null,
        user: { id: user.id, name: user.name, displayName: user.displayName?.trim() || null },
        excludeCredentialIds: excludeCredentials?.map((ref) => ref.id) ?? [],
      },
    });
    return { action: 'frame', nonce, mode: 'save' };
  }

  /** The page aborted its request (or replaced it): forget it. */
  async abort(sender: Content, requestId: unknown): Promise<void> {
    if (!isRequestId(requestId)) return;
    for (const [nonce, registration] of await this.registrations(sender.tabId)) {
      if (registration.requestId === requestId && registration.frameId === sender.frameId) {
        await this.deps.memory.remove(passkeyKey(nonce));
      }
    }
  }

  // ── the passkey dialog ────────────────────────────────────────────────────

  async context(tabId: number, nonce: string): Promise<PasskeyContext | null> {
    const registration = await this.registration(tabId, nonce);
    if (!registration) return null;
    if (registration.ceremony === 'get') {
      return {
        mode: 'pick',
        rpId: registration.rpId,
        passkeys: (await this.offered(registration)).map(choice),
      };
    }
    const create = registration.create;
    if (!create) return null;
    const api = await this.deps.api();
    const vaults = (await api.listVaults()).data.filter(canEdit);
    const editable = new Set(vaults.map((vault) => vault.id));
    const logins = (await api.matchItems(registration.origin).then((res) => res.data, () => [] as WeldPassItem[]))
      .filter((item) => item.type === 'login' && editable.has(item.vaultId))
      .map((item) => ({ id: item.id, vaultId: item.vaultId, title: item.title, username: item.subtitle }));
    return {
      mode: 'save',
      rpId: registration.rpId,
      rpName: create.rpName,
      userName: create.user.name,
      userDisplayName: create.user.displayName,
      ownSignInServer: isOwnSignInServer(registration.rpId, this.deps.issuer()),
      exists: (await this.existing(registration)).length > 0,
      vaults: vaults.map(vaultChoice),
      logins,
    };
  }

  /** Sign in with `passkeyId`: the server signs, the requesting frame gets the answer. */
  async use(tabId: number, nonce: string, passkeyId: string): Promise<PasskeyOutcome> {
    const registration = await this.registration(tabId, nonce);
    if (registration?.ceremony !== 'get') return { ok: false, reason: 'expired' };
    const passkey = (await this.offered(registration)).find((match) => match.id === passkeyId);
    if (!passkey) return { ok: false, reason: 'refused' };
    const data = clientDataJSON('webauthn.get', registration.challenge, registration.origin);
    let assertion;
    try {
      const api = await this.deps.api();
      assertion = (
        await api.assertPasskey(passkey.vaultId, passkey.itemId, passkey.id, {
          clientDataJSON: data,
          userVerification: registration.userVerification,
        })
      ).data;
    } catch (error) {
      if (isReverification(error)) return { ok: false, reason: 'reverify' };
      throw error;
    }
    return this.deliver(nonce, registration, {
      kind: 'assertion',
      id: assertion.credentialId,
      clientDataJSON: data,
      authenticatorData: assertion.authenticatorData,
      signature: assertion.signature,
      userHandle: assertion.userHandle,
    });
  }

  /** Save a new passkey on a login (`itemId`) or on a new login in `vaultId`. */
  async save(tabId: number, nonce: string, vaultId: string, itemId: string | null): Promise<PasskeyOutcome> {
    const registration = await this.registration(tabId, nonce);
    const create = registration?.create;
    if (!registration || registration.ceremony !== 'create' || !create) return { ok: false, reason: 'expired' };
    const api = await this.deps.api();
    const vault = (await api.listVaults()).data.find((entry) => entry.id === vaultId);
    if (!vault || !canEdit(vault)) return { ok: false, reason: 'refused' };
    if (itemId !== null) {
      const login = (await api.matchItems(registration.origin)).data.find(
        (item) => item.id === itemId && item.vaultId === vaultId && item.type === 'login',
      );
      if (!login) return { ok: false, reason: 'refused' };
    }
    const data = clientDataJSON('webauthn.create', registration.challenge, registration.origin);
    let saved;
    try {
      saved = (
        await api.savePasskey(vaultId, {
          ...(itemId !== null
            ? { itemId }
            : { newLogin: { title: create.rpName ?? registration.rpId, url: registration.origin } }),
          rp: { id: registration.rpId, ...(create.rpName ? { name: create.rpName } : {}) },
          user: {
            id: create.user.id,
            name: create.user.name,
            ...(create.user.displayName ? { displayName: create.user.displayName } : {}),
          },
          clientDataJSON: data,
          userVerification: registration.userVerification,
          excludeCredentialIds: create.excludeCredentialIds,
        })
      ).data;
    } catch (error) {
      if (isReverification(error)) return { ok: false, reason: 'reverify' };
      if (isExists(error)) return { ok: false, reason: 'exists' };
      throw error;
    }
    return this.deliver(nonce, registration, {
      kind: 'attestation',
      id: saved.credentialId,
      clientDataJSON: data,
      attestationObject: saved.attestationObject,
      authenticatorData: saved.authenticatorData,
      publicKey: saved.publicKey,
      publicKeyAlgorithm: saved.publicKeyAlgorithm,
      transports: saved.transports,
    });
  }

  /** Confirm at the sign-in server, for a request that is still open. */
  async reverify(tabId: number, nonce: string): Promise<ReverifyOutcome> {
    if (!(await this.registration(tabId, nonce))) return { ok: false, reason: 'expired' };
    return (await this.deps.reverify()) ? { ok: true } : { ok: false, reason: 'cancelled' };
  }

  /** "Use another device or security key": the browser takes the request over. */
  async native(tabId: number, nonce: string): Promise<PasskeyOutcome> {
    const registration = await this.registration(tabId, nonce);
    if (!registration) return { ok: false, reason: 'expired' };
    return this.deliver(nonce, registration, { kind: 'native' });
  }

  /**
   * Closed: the site hears `NotAllowedError`, as when someone closes the
   * browser's own dialog. `exists`, after the person was shown that WeldPass
   * already has the passkey: `InvalidStateError`, as WebAuthn asks.
   */
  async cancel(tabId: number, nonce: string, exists: boolean): Promise<PasskeyOutcome> {
    const registration = await this.registration(tabId, nonce);
    if (!registration) return { ok: false, reason: 'expired' };
    const known = exists && registration.ceremony === 'create' && (await this.existing(registration)).length > 0;
    return this.deliver(nonce, registration, { kind: 'error', name: known ? 'InvalidStateError' : 'NotAllowedError' });
  }

  // ── the inline menu (the site's autofill flow) ───────────────────────────

  /** The conditional request pending in this document, if any. */
  async pendingFor(target: { tabId: number; frameId: number; documentId?: string }): Promise<
    [string, PasskeyRegistration] | null
  > {
    for (const [nonce, registration] of await this.registrations(target.tabId)) {
      if (
        registration.conditional &&
        registration.frameId === target.frameId &&
        (registration.documentId ?? null) === (target.documentId ?? null)
      ) {
        return [nonce, registration];
      }
    }
    return null;
  }

  /** The passkeys the inline menu lists for a pending conditional request. */
  async menuPasskeys(registration: PasskeyRegistration): Promise<MenuPasskey[]> {
    return (await this.offered(registration)).map((match) => ({
      id: match.id,
      title: match.itemTitle,
      userName: match.userDisplayName && match.userDisplayName !== match.userName
        ? `${match.userName} (${match.userDisplayName})`
        : match.userName,
    }));
  }

  // ── housekeeping ──────────────────────────────────────────────────────────

  async clearTab(tabId: number): Promise<void> {
    for (const [nonce] of await this.registrations(tabId)) await this.deps.memory.remove(passkeyKey(nonce));
  }

  async clearAll(): Promise<void> {
    for (const key of await this.deps.memoryKeys()) {
      if (key.startsWith(PASSKEY_PREFIX)) await this.deps.memory.remove(key);
    }
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** The passkeys WeldPass has for this request: the RP id exactly, and the site's allow list. */
  private async offered(registration: PasskeyRegistration): Promise<WeldPassPasskeyMatch[]> {
    const api = await this.deps.api();
    const allow = new Set(registration.allowCredentialIds);
    return (await api.matchPasskeys(registration.origin)).data.filter(
      (match) => match.rpId === registration.rpId && (allow.size === 0 || allow.has(match.credentialId)),
    );
  }

  /** The caller's passkeys the site's `excludeCredentials` names. */
  private async existing(registration: PasskeyRegistration): Promise<WeldPassPasskeyMatch[]> {
    const excluded = new Set(registration.create?.excludeCredentialIds ?? []);
    if (excluded.size === 0) return [];
    const api = await this.deps.api();
    return (await api.matchPasskeys(registration.origin)).data.filter((match) => excluded.has(match.credentialId));
  }

  private async register(registration: PasskeyRegistration): Promise<string> {
    const nonce = this.deps.randomId();
    await this.deps.memory.set(passkeyKey(nonce), registration);
    return nonce;
  }

  private async registration(tabId: number, nonce: string): Promise<PasskeyRegistration | null> {
    if (typeof nonce !== 'string' || nonce.length < 16) return null;
    const registration = await this.deps.memory.get<PasskeyRegistration>(passkeyKey(nonce));
    if (registration?.tabId !== tabId) return null;
    if (this.deps.now() - registration.at > REGISTRATION_TTL_MS) {
      await this.deps.memory.remove(passkeyKey(nonce));
      return null;
    }
    return registration;
  }

  private async registrations(tabId: number): Promise<Array<[string, PasskeyRegistration]>> {
    const found: Array<[string, PasskeyRegistration]> = [];
    for (const key of await this.deps.memoryKeys()) {
      if (!key.startsWith(PASSKEY_PREFIX)) continue;
      const registration = await this.deps.memory.get<PasskeyRegistration>(key);
      if (registration?.tabId === tabId) found.push([key.slice(PASSKEY_PREFIX.length), registration]);
    }
    return found;
  }

  private async dropFor(sender: Content): Promise<void> {
    for (const [nonce, registration] of await this.registrations(sender.tabId)) {
      if (registration.frameId === sender.frameId) await this.deps.memory.remove(passkeyKey(nonce));
    }
  }

  /** Hand the answer to the requesting document, once: the registration goes either way. */
  private async deliver(
    nonce: string,
    registration: PasskeyRegistration,
    result: PasskeyResultJson,
  ): Promise<PasskeyOutcome> {
    await this.deps.memory.remove(passkeyKey(nonce));
    let answer: FrameResult | undefined;
    try {
      answer = await this.deps.sendToFrame(
        registration.tabId,
        { type: 'passkey:result', requestId: registration.requestId, result },
        frameTarget(registration),
      );
    } catch {
      return { ok: false, reason: 'page-changed' };
    }
    return answer?.status === 'delivered' ? { ok: true } : { ok: false, reason: 'page-changed' };
  }
}

function choice(match: WeldPassPasskeyMatch): PasskeyChoice {
  return {
    id: match.id,
    itemTitle: match.itemTitle,
    userName: match.userName,
    userDisplayName: match.userDisplayName,
  };
}

function vaultChoice(vault: WeldPassVault): { id: string; name: string; personal: boolean } {
  return { id: vault.id, name: vault.name, personal: vault.kind === 'personal' };
}

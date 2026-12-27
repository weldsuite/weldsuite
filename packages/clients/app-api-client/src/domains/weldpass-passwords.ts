/**
 * App-API WeldPass password manager client — `/api/weldpass/{vaults,items}`.
 *
 * A password only ever travels on `revealItem`. Lists return titles, the
 * username line and the site, so a list view can render — and the browser
 * extension can match a page — without a secret reaching the client.
 */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  WeldPassImportFormat,
  WeldPassItemFields,
  WeldPassItemInput,
  WeldPassItemType,
  WeldPassTemplateInput,
  WeldPassTemplateUpdate,
  WeldPassVaultRole,
} from '../schemas/weldpass-passwords';

export type {
  WeldPassCardFields,
  WeldPassCustomFieldKind,
  WeldPassImportFormat,
  WeldPassItemFields,
  WeldPassItemInput,
  WeldPassItemType,
  WeldPassLoginFields,
  WeldPassNoteFields,
  WeldPassTemplateInput,
  WeldPassTemplateUpdate,
  WeldPassVaultRole,
} from '../schemas/weldpass-passwords';

export interface WeldPassVault {
  id: string;
  kind: 'personal' | 'shared';
  ownerId: string | null;
  name: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * The caller's role. Null for a workspace admin looking at a shared vault
   * they are not a member of: they can manage its members, not read its items.
   */
  role: WeldPassVaultRole | null;
  /** Present on the vault list. */
  itemCount?: number;
  memberCount?: number;
}

export interface WeldPassVaultMember {
  userId: string;
  role: WeldPassVaultRole;
  name: string | null;
  email: string | null;
  picture: string | null;
  addedBy: string | null;
  createdAt: string;
}

export interface WeldPassTeammate {
  userId: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

/** What a list shows. Nothing here is secret. */
export interface WeldPassItem {
  id: string;
  vaultId: string;
  type: WeldPassItemType;
  title: string;
  /** Login username, or "•••• 4242" for a card. */
  subtitle: string | null;
  url: string | null;
  host: string | null;
  hasTotp: boolean;
  passwordChangedAt: string | null;
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * The template the item was made from: a built-in slug (`server`) or a
   * workspace template's id. Null when none; left out by an older server.
   */
  templateId?: string | null;
  /** The login has a passkey (ADR PASS-013). Left out by a server older than passkeys. */
  hasPasskey?: boolean;
}

/** A passkey saved on a login, without its key (ADR PASS-013). `credentialId` is base64url. */
export interface WeldPassPasskey {
  id: string;
  vaultId: string;
  itemId: string;
  credentialId: string;
  /** The site the passkey belongs to. */
  rpId: string;
  userName: string;
  userDisplayName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/**
 * One of an item's own extra fields. `kind` is a string, not the closed
 * union: a newer server may send a kind this build doesn't know, which is
 * shown as text (`customFieldKindOf`).
 */
export interface WeldPassCustomField {
  id: string;
  label: string;
  kind: string;
  value: string;
}

export interface WeldPassRevealedItem extends WeldPassItem {
  fields: WeldPassItemFields;
  /** In order. Left out by a server older than custom fields. */
  customFields?: WeldPassCustomField[];
  /** A login's passkeys. Left out by a server older than passkeys. */
  passkeys?: WeldPassPasskey[];
}

/** A field a template adds: no value. */
export interface WeldPassTemplateField {
  id: string;
  label: string;
  kind: string;
}

/** A workspace's own template (`GET /templates`). Built-in ones ship with the clients. */
export interface WeldPassTemplate {
  id: string;
  name: string;
  /** A lucide icon name, or null for the base type's icon. */
  icon: string | null;
  type: WeldPassItemType;
  fields: WeldPassTemplateField[];
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeldPassItemVersion {
  id: string;
  version: number;
  action: string;
  createdBy: string | null;
  createdAt: string;
}

export interface WeldPassTotpCode {
  code: string;
  period: number;
  expiresAt: string;
}

export interface WeldPassImportNote {
  line: number;
  reason: string;
}

export interface WeldPassItemImportResult {
  format: string;
  created: number;
  skipped: WeldPassImportNote[];
  warnings: WeldPassImportNote[];
}

export type WeldPassPasswordIssue = 'leaked' | 'weak' | 'reused' | 'old';

export interface WeldPassHealthEntry extends WeldPassItem {
  issues: WeldPassPasswordIssue[];
  /** How many of the caller's logins share this password, itself included. */
  reuseCount: number;
  /** How often the password was seen in known data breaches, when it was. */
  leakCount?: number;
}

/**
 * Whether passwords were checked against known breaches: `off` when the
 * workspace doesn't use the service, `incomplete` when it didn't answer for
 * every password.
 */
export type WeldPassLeakCheck = 'on' | 'off' | 'incomplete';

/** Counts over the whole workspace; never which login, or whose. */
export interface WeldPassWorkspaceLeaks {
  leakCheck: WeldPassLeakCheck;
  /** Teammates who can open a login with a password. */
  members: number;
  /** Those who can open one whose password leaked. */
  affectedMembers: number;
  checked: number;
  leaked: number;
}

export interface WeldPassHealthReport {
  /** Logins that have a password at all. */
  checked: number;
  healthy: number;
  weak: number;
  reused: number;
  old: number;
  /** With `leaks: true` only; a server older than the check leaves it out. */
  leaked?: number;
  leakCheck?: WeldPassLeakCheck;
  /** Only the logins with something to fix, worst first. */
  items: WeldPassHealthEntry[];
}

export interface WeldPassVaultEvent {
  id: string;
  itemId: string | null;
  actorId: string;
  actorName: string | null;
  action: string;
  targetLabel: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const base = '/weldpass';

function itemPath(vaultId: string, itemId: string) {
  return `${base}/vaults/${vaultId}/items/${itemId}`;
}

export function createWeldPassPasswordsApi(api: ClientApi) {
  return {
    // Vaults ---------------------------------------------------------------
    /** Creates the caller's personal vault on first call. */
    listVaults(): Promise<DataResponse<WeldPassVault[]>> {
      return api.get(`${base}/vaults`);
    },

    createVault(body: {
      name: string;
      description?: string | null;
      /** Teammates who get access straight away; the creator is the first manager. */
      members?: { userId: string; role: WeldPassVaultRole }[];
    }): Promise<DataResponse<WeldPassVault>> {
      return api.post(`${base}/vaults`, body);
    },

    updateVault(
      vaultId: string,
      body: { name?: string; description?: string | null },
    ): Promise<DataResponse<WeldPassVault>> {
      return api.patch(`${base}/vaults/${vaultId}`, body);
    },

    deleteVault(vaultId: string): Promise<void> {
      return api.delete(`${base}/vaults/${vaultId}`);
    },

    // Members --------------------------------------------------------------
    listTeammates(): Promise<DataResponse<WeldPassTeammate[]>> {
      return api.get(`${base}/teammates`);
    },

    listMembers(vaultId: string): Promise<DataResponse<WeldPassVaultMember[]>> {
      return api.get(`${base}/vaults/${vaultId}/members`);
    },

    /** Adds a teammate, or changes their role if they are already a member. */
    addMember(
      vaultId: string,
      body: { userId: string; role: WeldPassVaultRole },
    ): Promise<DataResponse<WeldPassVaultMember[]>> {
      return api.post(`${base}/vaults/${vaultId}/members`, body);
    },

    updateMember(
      vaultId: string,
      userId: string,
      role: WeldPassVaultRole,
    ): Promise<DataResponse<WeldPassVaultMember[]>> {
      return api.patch(`${base}/vaults/${vaultId}/members/${userId}`, { role });
    },

    /** Remove a member — or leave, when `userId` is the caller. */
    removeMember(vaultId: string, userId: string): Promise<void> {
      return api.delete(`${base}/vaults/${vaultId}/members/${userId}`);
    },

    /** Requires the manager role on the vault. */
    listActivity(
      vaultId: string,
      params: { limit?: number; cursor?: string } = {},
    ): Promise<ListResponse<WeldPassVaultEvent>> {
      return api.get(
        `${base}/vaults/${vaultId}/activity${buildQueryString(params as Record<string, unknown>)}`,
      );
    },

    // Items ----------------------------------------------------------------
    /** Every item the caller can open, or one vault's. */
    listItems(
      params: { vaultId?: string; type?: WeldPassItemType } = {},
    ): Promise<DataResponse<WeldPassItem[]>> {
      return api.get(`${base}/items${buildQueryString(params as Record<string, unknown>)}`);
    },

    /** Logins saved for the site at `url`. */
    matchItems(url: string): Promise<DataResponse<WeldPassItem[]>> {
      return api.get(`${base}/items/match${buildQueryString({ url })}`);
    },

    createItem(vaultId: string, body: WeldPassItemInput): Promise<DataResponse<WeldPassItem>> {
      return api.post(`${base}/vaults/${vaultId}/items`, body);
    },

    /** Replaces the whole item — send every field, not only the changed ones. */
    updateItem(
      vaultId: string,
      itemId: string,
      body: WeldPassItemInput,
    ): Promise<DataResponse<WeldPassItem>> {
      return api.put(itemPath(vaultId, itemId), body);
    },

    deleteItem(vaultId: string, itemId: string): Promise<void> {
      return api.delete(itemPath(vaultId, itemId));
    },

    /** Decrypts the item. Every call is written to the vault's trail. */
    revealItem(vaultId: string, itemId: string): Promise<DataResponse<WeldPassRevealedItem>> {
      return api.get(`${itemPath(vaultId, itemId)}/reveal`);
    },

    /** The current 2FA code; the seed stays on the server. */
    generateTotp(vaultId: string, itemId: string): Promise<DataResponse<WeldPassTotpCode>> {
      return api.post(`${itemPath(vaultId, itemId)}/totp`, {});
    },

    /** Moves the item into another vault. Returns the new item — its id changes. */
    moveItem(
      vaultId: string,
      itemId: string,
      targetVaultId: string,
    ): Promise<DataResponse<WeldPassItem>> {
      return api.post(`${itemPath(vaultId, itemId)}/move`, { targetVaultId });
    },

    listItemVersions(
      vaultId: string,
      itemId: string,
    ): Promise<DataResponse<WeldPassItemVersion[]>> {
      return api.get(`${itemPath(vaultId, itemId)}/versions`);
    },

    restoreItemVersion(
      vaultId: string,
      itemId: string,
      version: number,
    ): Promise<DataResponse<WeldPassItem>> {
      return api.post(`${itemPath(vaultId, itemId)}/restore`, { version });
    },

    importItems(
      vaultId: string,
      body: { content: string; format?: WeldPassImportFormat },
    ): Promise<DataResponse<WeldPassItemImportResult>> {
      return api.post(`${base}/vaults/${vaultId}/items/import`, body);
    },

    // Health ---------------------------------------------------------------
    /** With `leaks`, passwords are also checked against known breaches. */
    passwordHealth(options: { leaks?: boolean } = {}): Promise<DataResponse<WeldPassHealthReport>> {
      return api.get(`${base}/password-health${options.leaks ? '?leaks=true' : ''}`);
    },

    /** Needs `passwords:manage`. */
    workspaceLeaks(): Promise<DataResponse<WeldPassWorkspaceLeaks>> {
      return api.get(`${base}/password-health/workspace`);
    },

    // Templates ------------------------------------------------------------
    /** The workspace's own templates, by name. Built-in ones are not listed. */
    listTemplates(): Promise<DataResponse<WeldPassTemplate[]>> {
      return api.get(`${base}/templates`);
    },

    /** Needs `passwords:manage`. */
    createTemplate(body: WeldPassTemplateInput): Promise<DataResponse<WeldPassTemplate>> {
      return api.post(`${base}/templates`, body);
    },

    /** Needs `passwords:manage`. Items made from the template don't change. */
    updateTemplate(
      templateId: string,
      body: WeldPassTemplateUpdate,
    ): Promise<DataResponse<WeldPassTemplate>> {
      return api.patch(`${base}/templates/${templateId}`, body);
    },

    /** Needs `passwords:manage`. Items made from the template keep their fields. */
    deleteTemplate(templateId: string): Promise<void> {
      return api.delete(`${base}/templates/${templateId}`);
    },
  };
}

export type WeldPassPasswordsApi = ReturnType<typeof createWeldPassPasswordsApi>;

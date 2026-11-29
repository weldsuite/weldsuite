import { describe, expect, it } from 'vitest';
import { decideWorkspaceUrl, type WorkspaceUrlGateInput } from './workspace-url-gate';

const memberships = [
  { id: 'org_acme', slug: 'acme' },
  { id: 'org_globex', slug: 'globex' },
  { id: 'org_noslug', slug: null },
];

const base: WorkspaceUrlGateInput = {
  urlRef: 'acme',
  orgId: 'org_acme',
  orgSlug: 'acme',
  pendingOrgId: null,
  memberships: null,
  settled: null,
};

const decide = (overrides: Partial<WorkspaceUrlGateInput>) => decideWorkspaceUrl({ ...base, ...overrides });

describe('decideWorkspaceUrl', () => {
  it('renders when the URL names the active workspace, by slug or org id', () => {
    expect(decide({})).toEqual({ kind: 'ready', ref: 'acme' });
    expect(decide({ urlRef: 'ACME' })).toEqual({ kind: 'ready', ref: 'acme' });
    expect(decide({ urlRef: 'org_acme' })).toEqual({ kind: 'ready', ref: 'acme' });
  });

  it('uses the org id when the workspace has no slug', () => {
    expect(decide({ urlRef: 'org_noslug', orgId: 'org_noslug', orgSlug: null })).toEqual({
      kind: 'ready',
      ref: 'org_noslug',
    });
  });

  it('settles a bare path on the active workspace, or leaves it to the shell without one', () => {
    expect(decide({ urlRef: null })).toEqual({ kind: 'ready', ref: 'acme' });
    expect(decide({ urlRef: null, orgId: null, orgSlug: null })).toEqual({ kind: 'skip' });
  });

  it('waits for the memberships when the URL names another workspace', () => {
    expect(decide({ urlRef: 'globex' })).toEqual({ kind: 'wait' });
  });

  it('activates another of the user workspaces', () => {
    expect(decide({ urlRef: 'globex', memberships })).toEqual({ kind: 'activate', orgId: 'org_globex' });
    expect(decide({ urlRef: 'org_globex', memberships })).toEqual({ kind: 'activate', orgId: 'org_globex' });
    expect(decide({ urlRef: 'acme', orgId: null, orgSlug: null, memberships })).toEqual({
      kind: 'activate',
      orgId: 'org_acme',
    });
  });

  it('never falls back to the active workspace for one the user is not in', () => {
    expect(decide({ urlRef: 'initech', memberships })).toEqual({ kind: 'not-found' });
  });

  describe('in membership mode (WeldID), where the list is keyed by workspaces.id', () => {
    const directory = [
      { id: 'ws_appv', slug: 'app-verification', organizationId: 'org_appv' },
      { id: 'ws_acme', slug: 'acme', organizationId: 'org_acme' },
    ];
    const header = { orgId: 'ws_appv', orgSlug: 'app-verification', memberships: directory };

    // The "Workspace not found" a member got from a link the backend built
    // (emails, OAuth returns, the page /invite opened after accepting).
    it('opens a link that names the workspace by its organization id', () => {
      expect(decide({ ...header, urlRef: 'org_acme' })).toEqual({ kind: 'activate', orgId: 'ws_acme' });
    });

    it('renders such a link once its workspace is active, and moves the URL to the slug', () => {
      expect(decide({ ...header, urlRef: 'org_acme', orgId: 'ws_acme', orgSlug: 'acme' })).toEqual({
        kind: 'ready',
        ref: 'acme',
      });
    });

    it('still says not found for a workspace the member is not in', () => {
      expect(decide({ ...header, urlRef: 'org_initech' })).toEqual({ kind: 'not-found' });
    });
  });

  it('activates a just-created workspace from its own link, before it is listed', () => {
    expect(decide({ urlRef: 'org_new', pendingOrgId: 'org_new' })).toEqual({ kind: 'activate', orgId: 'org_new' });
    expect(decide({ urlRef: 'org_new', pendingOrgId: 'org_new', orgId: 'org_new', orgSlug: null })).toEqual({
      kind: 'ready',
      ref: 'org_new',
    });
  });

  it('accepts a renamed slug while the session claim still has the old one', () => {
    const renamed = [{ id: 'org_acme', slug: 'acme-bv' }];
    expect(decide({ urlRef: 'acme-bv', memberships: renamed })).toEqual({ kind: 'ready', ref: 'acme-bv' });
    // Settled on the new slug, the stale claim is not a switch.
    const settled = { ref: 'acme-bv', orgId: 'org_acme' };
    expect(decide({ urlRef: 'acme-bv', memberships: renamed, settled })).toEqual({ kind: 'ready', ref: 'acme-bv' });
  });

  it('follows a switch this page made, while the URL still names the workspace it settled on', () => {
    const settled = { ref: 'acme', orgId: 'org_acme' };
    const switched = { orgId: 'org_globex', orgSlug: 'globex', memberships, settled };
    expect(decide(switched)).toEqual({ kind: 'follow', ref: 'globex' });
    // Even before the memberships are in, and for a workspace not listed yet.
    expect(decide({ ...switched, orgId: 'org_new', orgSlug: null, memberships: null })).toEqual({
      kind: 'follow',
      ref: 'org_new',
    });
  });

  it('lets a URL that names another workspace win, settled or not', () => {
    const settled = { ref: 'acme', orgId: 'org_acme' };
    expect(decide({ urlRef: 'globex', memberships, settled })).toEqual({ kind: 'activate', orgId: 'org_globex' });
  });
});

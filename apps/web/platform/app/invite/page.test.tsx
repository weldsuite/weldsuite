import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const auth = vi.hoisted(() => ({ isSignedIn: true, orgId: 'org_current' as string | null }));

vi.mock('@/lib/auth', () => ({
  useAuth: () => auth,
}));

vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to }: { to: string }) => <div>navigate:{to}</div>,
}));

vi.mock('./provider-invite', () => ({
  ProviderInviteClient: ({ orgId, userId }: { orgId?: string; userId?: string }) => (
    <div>
      invite-client:{orgId ?? '-'}:{userId ?? '-'}
    </div>
  ),
}));

import InvitePage from './page';

function visit(search: string) {
  window.history.pushState({}, '', `/invite${search}`);
  render(<InvitePage />);
}

beforeEach(() => {
  auth.isSignedIn = true;
  auth.orgId = 'org_current';
});

describe('InvitePage', () => {
  // TASK-1074: a member signed in to another workspace was sent to '/' and
  // never joined the workspace the invite was for.
  it('keeps a signed-in member on the page when the link carries an invitation', () => {
    visit('?org_id=org_new&userId=user_1&code=abc');
    expect(screen.getByText('invite-client:org_new:user_1')).toBeTruthy();
  });

  it('keeps a signed-in member on an invitation WeldSuite keeps, even without a workspace in the link', () => {
    visit('?invitation_id=inv_abc&email=ann%40acme.test');
    expect(screen.getByText('invite-client:-:-')).toBeTruthy();
  });

  it('sends a signed-in member with nothing to accept to the dashboard', () => {
    visit('');
    expect(screen.getByText('navigate:/')).toBeTruthy();
  });

  it('shows the invitation to signed-out visitors', () => {
    auth.isSignedIn = false;
    auth.orgId = null;
    visit('?userId=user_1&code=abc');
    expect(screen.getByText('invite-client:-:user_1')).toBeTruthy();
  });
});

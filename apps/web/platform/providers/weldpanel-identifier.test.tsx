import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeldPanelIdentifier } from './weldpanel-identifier';

const weldpanel = vi.hoisted(() => ({
  identifyWeldPanel: vi.fn(),
  setWeldPanelWorkspace: vi.fn(),
  forgetWeldPanelPerson: vi.fn(),
}));
vi.mock('@/lib/weldpanel', () => weldpanel);

type UserState = { isLoaded: boolean; isSignedIn: boolean | undefined; user: unknown };
const auth = vi.hoisted(() => ({ state: { isLoaded: false, isSignedIn: undefined, user: undefined } as UserState }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useUser: () => auth.state,
}));

const workspace = vi.hoisted(() => ({ current: null as null | { id: string; workspaceId?: string; name: string } }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspace: () => ({ currentWorkspace: workspace.current }) }));

const ADA = {
  id: 'user_1',
  firstName: 'Ada',
  lastName: 'Lovelace',
  fullName: 'Ada Lovelace',
  primaryEmailAddress: { emailAddress: 'ada@example.eu' },
};

afterEach(() => {
  auth.state = { isLoaded: false, isSignedIn: undefined, user: undefined };
  workspace.current = null;
  vi.clearAllMocks();
});

describe('WeldPanelIdentifier', () => {
  it('waits until the session is known', () => {
    render(<WeldPanelIdentifier />);
    expect(weldpanel.identifyWeldPanel).not.toHaveBeenCalled();
    expect(weldpanel.forgetWeldPanelPerson).not.toHaveBeenCalled();
  });

  it('identifies the signed-in person and their workspace by workspaces.id', () => {
    auth.state = { isLoaded: true, isSignedIn: true, user: ADA };
    workspace.current = { id: 'org_1', workspaceId: 'ws_1', name: 'Acme' };
    render(<WeldPanelIdentifier />);
    expect(weldpanel.identifyWeldPanel).toHaveBeenCalledWith({ userId: 'user_1', email: 'ada@example.eu', name: 'Ada Lovelace' });
    expect(weldpanel.setWeldPanelWorkspace).toHaveBeenCalledWith({ id: 'ws_1', name: 'Acme' });
  });

  it('forgets the person when nobody is signed in', () => {
    auth.state = { isLoaded: true, isSignedIn: true, user: ADA };
    const { rerender } = render(<WeldPanelIdentifier />);
    auth.state = { isLoaded: true, isSignedIn: false, user: null };
    rerender(<WeldPanelIdentifier />);
    expect(weldpanel.forgetWeldPanelPerson).toHaveBeenCalledTimes(1);
    expect(weldpanel.setWeldPanelWorkspace).not.toHaveBeenCalled();
  });
});

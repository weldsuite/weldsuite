import { beforeEach, describe, expect, it } from 'vitest';
import { getRecentCommands, pushRecentCommand, resolveRecentCommands } from './command-recents';

describe('command recents', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('keeps the latest command first and drops duplicates', () => {
    pushRecentCommand('org_1', { id: 'nav:home', title: 'Home', subtitle: 'WeldSuite', href: '/' });
    pushRecentCommand('org_1', { id: 'settings', title: 'Settings', subtitle: '', href: '/settings' });
    pushRecentCommand('org_1', { id: 'nav:home', title: 'Home', subtitle: 'WeldSuite', href: '/' });

    expect(getRecentCommands('org_1').map((item) => item.id)).toEqual(['nav:home', 'settings']);
    expect(getRecentCommands('org_2')).toEqual([]);
  });
});
describe('resolveRecentCommands', () => {
  const agents = { id: 'nav:agents', title: 'WeldAgent', subtitle: '', href: '/agents' };

  it('relabels a WeldAgent recent saved as "Weldagent" at a dead link', () => {
    const recents = [{ id: 'nav:weldagent', title: 'Weldagent', subtitle: '', href: '/weldagent', ts: 5 }];
    expect(resolveRecentCommands(recents, [agents])).toEqual([{ ...agents, ts: 5 }]);
  });

  it('drops a renamed recent whose page is not offered', () => {
    const recents = [{ id: 'nav:weldagent', title: 'Weldagent', subtitle: '', href: '/weldagent', ts: 5 }];
    expect(resolveRecentCommands(recents, [])).toEqual([]);
  });

  it('keeps a recent whose command is not in the list (hidden by permissions or an uninstall) as stored', () => {
    const recents = [{ id: 'nav:x', title: 'X', subtitle: 'Y', href: '/x', ts: 1 }];
    expect(resolveRecentCommands(recents, [agents])).toEqual(recents);
  });

  it('lists a command once', () => {
    const recents = [
      { id: 'nav:agents', title: 'Weldagent', subtitle: '', href: '/agents', ts: 9 },
      { id: 'nav:weldagent', title: 'Weldagent', subtitle: '', href: '/weldagent', ts: 5 },
    ];
    expect(resolveRecentCommands(recents, [agents])).toHaveLength(1);
  });
});

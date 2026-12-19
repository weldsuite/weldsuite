/**
 * Connecting a GitHub repository to a WeldApp: the same names the server's
 * `schemas::git_connection` takes (`rust/crates/apps-domain`).
 */

import { describe, expect, it } from 'vitest';
import {
  connectUserAppGitSchema,
  isGitBranch,
  isGitRepository,
  normalizeGitRepository,
} from './user-apps';

describe('connectUserAppGitSchema', () => {
  it('takes a repository and leaves the branch and workflow to the server', () => {
    expect(connectUserAppGitSchema.parse({ repository: 'weldsuite/weldcoach' })).toEqual({
      repository: 'weldsuite/weldcoach',
    });
    expect(
      connectUserAppGitSchema.safeParse({
        repository: 'Weld-Suite/my.app_2',
        branch: 'release/1.2',
        workflow: 'deploy.yaml',
      }).success,
    ).toBe(true);
  });

  it('reads a pasted GitHub address as owner/name', () => {
    for (const pasted of [
      'https://github.com/weldsuite/weldcoach',
      'https://github.com/weldsuite/weldcoach.git',
      'github.com/weldsuite/weldcoach/',
      'git@github.com:weldsuite/weldcoach.git',
      '  weldsuite/weldcoach ',
    ]) {
      expect(normalizeGitRepository(pasted), pasted).toBe('weldsuite/weldcoach');
    }
  });

  it('refuses what GitHub or git would not name so', () => {
    for (const repository of [
      'weldcoach',
      '-weld/app',
      'weld/app/extra',
      'weld/..',
      'https://github.com/weld/app',
    ]) {
      expect(isGitRepository(repository), repository).toBe(false);
    }
    for (const branch of ['', '-x', 'a..b', 'a b', 'x.lock', 'a/.b', 'feat:x', '@', 'a//b']) {
      expect(isGitBranch(branch), branch).toBe(false);
    }
    expect(
      connectUserAppGitSchema.safeParse({ repository: 'a/b', workflow: '../deploy.yml' }).success,
    ).toBe(false);
    expect(
      connectUserAppGitSchema.safeParse({ repository: 'a/b', workflow: 'deploy.sh' }).success,
    ).toBe(false);
  });
});

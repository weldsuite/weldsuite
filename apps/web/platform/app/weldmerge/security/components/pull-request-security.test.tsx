import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { PullRequestSecurity } from './pull-request-security';

const state = vi.hoisted(() => ({
  query: { isLoading: false, isError: false, data: undefined as unknown, refetch: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-merge-security-queries', () => ({ useMergePullRequestSecurity: () => state.query }));

const tp = en.weldmerge.security.pullRequest;

const scan = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'msc_1',
  repositoryId: 'mrp_1',
  status,
  commitSha: 'abcdef1234567',
  errorMessage: null,
  introduced: [],
  notes: {},
  ...extra,
});

beforeEach(() => {
  state.query = { isLoading: false, isError: false, data: undefined, refetch: vi.fn() };
});

describe('PullRequestSecurity', () => {
  it('explains that there is no scan yet', () => {
    state.query.data = { scan: null, introduced: [], conclusion: null };
    render(<PullRequestSecurity pullRequestId="mpr_1" />);
    expect(screen.getByText(tp.noScan)).toBeTruthy();
  });

  it('says a queued scan is queued', () => {
    state.query.data = { scan: scan('queued'), introduced: [], conclusion: null };
    render(<PullRequestSecurity pullRequestId="mpr_1" />);
    expect(screen.getByText(tp.queued)).toBeTruthy();
  });

  it('lists what the pull request introduced with the check conclusion and short commit', () => {
    state.query.data = {
      scan: scan('succeeded'),
      conclusion: 'failure',
      introduced: [
        {
          kind: 'dependency',
          severity: 'critical',
          fingerprint: 'fp1',
          ruleId: 'GHSA-1',
          title: 'Prototype pollution in lodash',
          packageName: 'lodash',
          installedVersion: '4.17.20',
          fixedVersions: ['4.17.21'],
          knownExploited: true,
        },
      ],
    };
    render(<PullRequestSecurity pullRequestId="mpr_1" />);
    expect(screen.getByText('Prototype pollution in lodash')).toBeTruthy();
    expect(screen.getByText(en.weldmerge.security.conclusion.failure)).toBeTruthy();
    expect(screen.getByText('lodash@4.17.20')).toBeTruthy();
    expect(screen.getByText(/Fixed in 4\.17\.21/)).toBeTruthy();
    expect(screen.getByText('Commit abcdef1')).toBeTruthy();
    expect(screen.getByText(en.weldmerge.security.findings.knownExploitedBadge)).toBeTruthy();
  });

  it('says a clean pull request is clear', () => {
    state.query.data = { scan: scan('succeeded'), conclusion: 'success', introduced: [] };
    render(<PullRequestSecurity pullRequestId="mpr_1" />);
    expect(screen.getByText(tp.clear)).toBeTruthy();
  });

  it('shows a failed scan with its message', () => {
    state.query.data = { scan: scan('failed', { errorMessage: 'sandbox timed out' }), conclusion: 'neutral', introduced: [] };
    render(<PullRequestSecurity pullRequestId="mpr_1" />);
    expect(screen.getByText(`${tp.failed}: sandbox timed out`)).toBeTruthy();
  });
});

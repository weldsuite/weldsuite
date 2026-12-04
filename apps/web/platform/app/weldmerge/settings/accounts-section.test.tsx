import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeProviderAccountsDto } from '@weldsuite/app-api-client/schemas/weldmerge';
import { AccountsSection } from './accounts-section';

const state = vi.hoisted(() => ({
  accounts: { isLoading: false, isError: false, data: {} as MergeProviderAccountsDto, refetch: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useMyMergeAccounts: () => state.accounts,
  useUpdateMyMergeAccounts: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldmerge-sync-queries', () => ({
  useMergeAccountAuthorizeUrl: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useLinkMergeGitlabToken: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnlinkMergeAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const ts = en.weldmerge.sync.accounts;

function typedGithub(githubSignIn: boolean | undefined): MergeProviderAccountsDto {
  return {
    github: 'octocat',
    githubSignIn,
    accounts: [
      { id: 'mpa_1', provider: 'github', host: null, login: 'octocat', verified: false, avatarUrl: null, displayName: null },
    ],
  };
}

describe('WeldMerge: your accounts', () => {
  beforeEach(() => {
    state.accounts = { isLoading: false, isError: false, data: { github: null, githubSignIn: true, accounts: [] }, refetch: vi.fn() };
  });

  it('links GitHub by signing in, with no username field, when the install has GitHub sign-in', () => {
    render(<AccountsSection />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: ts.link.replace('{provider}', en.weldmerge.provider.github) })).toBeTruthy();
  });

  it('asks to verify a typed GitHub username instead of editing it', () => {
    state.accounts.data = typedGithub(true);
    render(<AccountsSection />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(ts.verifyHint)).toBeTruthy();
    expect(screen.getByRole('button', { name: ts.verify.replace('{provider}', en.weldmerge.provider.github) })).toBeTruthy();
  });

  it('treats a server that does not say as one with GitHub sign-in', () => {
    state.accounts.data = typedGithub(undefined);
    render(<AccountsSection />);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps the username field on an install without GitHub sign-in', () => {
    state.accounts.data = typedGithub(false);
    render(<AccountsSection />);
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.getByText(ts.typedHint)).toBeTruthy();
    expect(screen.queryByText(ts.verifyHint)).toBeNull();
  });
});

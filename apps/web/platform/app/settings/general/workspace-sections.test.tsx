import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '@/lib/i18n';
import { WorkspaceNameSection } from './workspace-name-section';
import { WorkspaceSlugCard } from './workspace-slug-card';

const env = vi.hoisted(() => ({ isPersonal: false }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: { settings: getTranslations('settings') } }) }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'De Vries', slug: 'de-vries' } }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ workspaceSettings: {} }) }));
vi.mock('@/hooks/use-current-member', () => ({ useCurrentMember: () => ({ data: { role: 'OWNER' } }) }));

const ts = getTranslations('settings').generalSettings;

beforeEach(() => {
  env.isPersonal = false;
});

describe('WorkspaceNameSection', () => {
  it('has its own description unless the page gives one', () => {
    const { rerender } = render(<WorkspaceNameSection />);
    expect(screen.getByText(ts.workspaceName.description)).toBeInTheDocument();
    rerender(<WorkspaceNameSection description={ts.personal.nameDescription} />);
    expect(screen.getByText(ts.personal.nameDescription)).toBeInTheDocument();
    expect(screen.queryByText(ts.workspaceName.description)).toBeNull();
  });
});

describe('WorkspaceSlugCard', () => {
  const warnings = () => {
    render(<WorkspaceSlugCard />);
    fireEvent.click(screen.getByRole('button', { name: ts.workspaceSlug.changeButton }));
    return screen.getAllByRole('listitem').length;
  };

  it('warns a company about its help center too', () => {
    expect(warnings()).toBe(5);
  });

  it('leaves the help center out for private people', () => {
    env.isPersonal = true;
    expect(warnings()).toBe(4);
  });
});

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '@/lib/i18n';
import GeneralSettingsPage from './page';
import { getLogoInitial } from './logo-initial';

// The form owns the page header; stand in for it with just that.
vi.mock('./business-settings-form', () => ({
  BusinessSettingsForm: () => <h1>Business Settings</h1>,
}));

const env = vi.hoisted(() => ({ isPersonal: false, role: 'OWNER', save: vi.fn() }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: { settings: getTranslations('settings') } }) }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'Family De Vries' } }) }));
vi.mock('@/hooks/use-current-member', () => ({ useCurrentMember: () => ({ data: { role: env.role } }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({ data: { data: { logoUrl: 'https://cdn.test/old.png' } }, isLoading: false }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: env.save }),
}));
vi.mock('./workspace-name-section', () => ({ WorkspaceNameSection: () => <div>name</div> }));
vi.mock('./workspace-slug-card', () => ({ WorkspaceSlugCard: () => <div>address</div> }));
vi.mock('./delete-workspace-section', () => ({ DeleteWorkspaceSection: () => <div>delete</div> }));
vi.mock('./logo-upload', () => ({
  LogoUpload: (props: { currentLogoUrl: string | null; label?: string; onLogoRemoved: () => void }) => (
    <button type="button" onClick={props.onLogoRemoved}>
      {props.label} {props.currentLogoUrl ?? 'none'}
    </button>
  ),
}));

describe('GeneralSettingsPage for private people', () => {
  beforeEach(() => {
    env.isPersonal = true;
    env.role = 'OWNER';
    env.save.mockReset();
  });
  afterEach(() => {
    env.isPersonal = false;
  });

  it('has the name, picture, address and deletion, and no company details', () => {
    render(<GeneralSettingsPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workspace details');
    for (const part of ['name', 'address', 'delete']) expect(screen.getByText(part)).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveTextContent('Picture https://cdn.test/old.png');
  });

  it('puts the picture back when removing it fails', async () => {
    env.save.mockRejectedValue(new Error('500'));
    render(<GeneralSettingsPage />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button')).toHaveTextContent('Picture none');
    await waitFor(() => expect(screen.getByRole('button')).toHaveTextContent('old.png'));
    expect(env.save).toHaveBeenCalledWith({ logoUrl: null });
  });

  it('lets only the owner delete it', () => {
    env.role = 'MEMBER';
    render(<GeneralSettingsPage />);
    expect(screen.queryByText('delete')).toBeNull();
  });
});

describe('GeneralSettingsPage', () => {
  it('renders the page header once', () => {
    render(<GeneralSettingsPage />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});

describe('getLogoInitial', () => {
  it('uses the first letter of the name, uppercased', () => {
    expect(getLogoInitial('  qa test workspace')).toBe('Q');
  });

  it('falls back to L only when there is no name', () => {
    expect(getLogoInitial('')).toBe('L');
    expect(getLogoInitial('   ')).toBe('L');
    expect(getLogoInitial(undefined)).toBe('L');
  });
});

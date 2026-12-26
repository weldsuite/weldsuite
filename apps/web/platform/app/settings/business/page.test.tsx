import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { getTranslations } from '@/lib/i18n';
import BusinessSettingsPage from './page';

const env = vi.hoisted(() => ({ isPersonal: false }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: { settings: getTranslations('settings') } }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock('@/app/settings/general/business-settings-form', () => ({
  BusinessSettingsForm: ({ notice }: { notice?: ReactNode }) => <div>company form {notice}</div>,
}));
vi.mock('@/app/settings/general/personal-workspace-settings', () => ({
  PersonalWorkspaceSettings: () => <div>workspace details</div>,
}));

beforeEach(() => {
  env.isPersonal = false;
});

describe('BusinessSettingsPage', () => {
  it('has the company form, with the way to legal entities', () => {
    render(<BusinessSettingsPage />);
    expect(screen.getByText(/company form/)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/settings/legal-entities');
  });

  it('has only the workspace details for private people', () => {
    env.isPersonal = true;
    render(<BusinessSettingsPage />);
    expect(screen.getByText('workspace details')).toBeInTheDocument();
    expect(screen.queryByText(/company form/)).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { UserAppCustomField } from '@/lib/apps/custom-fields';
import { UserAppConsentDialog } from './user-app-consent-dialog';

const height: UserAppCustomField = { entityType: 'person', slug: 'height_cm', name: 'Height (cm)', fieldType: 'number' };

function open(props: { scopes: string[]; customFields?: UserAppCustomField[] }) {
  render(
    <I18nProvider initialLanguage="en">
      <UserAppConsentDialog open onOpenChange={vi.fn()} appName="WeldCoach" mode="install" onConfirm={vi.fn()} {...props} />
    </I18nProvider>,
  );
  return screen.getByRole('dialog');
}

afterEach(cleanup);

describe('UserAppConsentDialog', () => {
  it('lists the custom fields an app adds, with their record and type', () => {
    const dialog = open({ scopes: ['people:read'], customFields: [height] });

    const fields = within(dialog).getByRole('region', { name: 'Custom fields it adds' });
    expect(within(fields).getByText('Height (cm)')).toBeInTheDocument();
    expect(within(fields).getByText('People · Number')).toBeInTheDocument();
    expect(within(dialog).getByText('This app is requesting the following permissions:')).toBeInTheDocument();
  });

  it('is about the fields alone when the app asks for no scopes', () => {
    const dialog = open({ scopes: [], customFields: [height] });

    expect(within(dialog).getByText('This app adds custom fields to your workspace:')).toBeInTheDocument();
    expect(within(dialog).queryByText('This app is requesting the following permissions:')).not.toBeInTheDocument();
  });

  it('shows no field section for an app without fields', () => {
    const dialog = open({ scopes: ['people:read'] });
    expect(within(dialog).queryByRole('region')).not.toBeInTheDocument();
  });
});

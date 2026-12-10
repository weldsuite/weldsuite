import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { PayrollGate } from './payroll-ui';

let permissions: string[] = [];
let permissionsLoading = false;

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => permissions.includes(permission), isLoading: permissionsLoading }),
}));

vi.mock('@weldsuite/ui/components/page-loader', () => ({
  PageLoader: () => <div>page loader</div>,
}));

function renderGate(permission?: string) {
  return render(
    <I18nProvider initialLanguage="en">
      <PayrollGate permission={permission}>payroll page</PayrollGate>
    </I18nProvider>,
  );
}

describe('PayrollGate', () => {
  beforeEach(() => {
    permissions = [];
    permissionsLoading = false;
  });

  it('shows a loader while the permissions load, not a refusal', () => {
    permissionsLoading = true;
    renderGate();

    expect(screen.getByText('page loader')).toBeTruthy();
    expect(screen.queryByText(en.weldhr.common.noPermission)).toBeNull();
    expect(screen.queryByText('payroll page')).toBeNull();
  });

  it('shows the page to whoever holds payroll:read', () => {
    permissions = ['payroll:read'];
    renderGate();

    expect(screen.getByText('payroll page')).toBeTruthy();
  });

  it('refuses without the permission the page asks for', () => {
    permissions = ['payroll:read'];
    renderGate('payroll:approve');

    expect(screen.getByText(en.weldhr.common.noPermission)).toBeTruthy();
    expect(screen.queryByText('payroll page')).toBeNull();
  });
});

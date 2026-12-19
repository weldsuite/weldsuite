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

function renderGate(permission?: string) {
  return render(
    <I18nProvider initialLanguage="en">
      <PayrollGate permission={permission} skeleton={<p>gate skeleton</p>}>payroll page</PayrollGate>
    </I18nProvider>,
  );
}

describe('PayrollGate', () => {
  beforeEach(() => {
    permissions = [];
    permissionsLoading = false;
  });

  it('shows the skeleton while the permissions load, not a refusal', () => {
    permissionsLoading = true;
    renderGate();

    expect(screen.getByText('gate skeleton')).toBeTruthy();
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

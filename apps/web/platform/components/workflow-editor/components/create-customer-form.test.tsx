import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { installPointerPolyfills } from '@/app/weldbooks/banking/feeds/test-support';

const mocks = vi.hoisted(() => ({ statuses: [] as { value: string; label: string; color: string }[] }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', () => ({
  useCustomerStatusOptions: () => ({ options: mocks.statuses, isLoading: false }),
}));
// The variable picker is its own component; a plain input stands in for it here.
vi.mock('./localized-variable-input', () => ({
  VariableInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

import { ActionConfigForm } from './action-config-form';

const acf = en.weldconnect.actionConfigForm;

describe('Create customer step', () => {
  beforeAll(() => {
    installPointerPolyfills();
    Element.prototype.scrollIntoView ??= () => undefined;
  });

  it("offers the workspace's statuses, renamed and custom ones included", async () => {
    mocks.statuses = [
      { value: 'prospect', label: 'Lead in', color: 'blue' },
      { value: 'on_hold', label: 'On hold', color: 'amber' },
    ];
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ActionConfigForm actionType="create_customer" config={{ status: 'prospect' }} onChange={onChange} />);

    expect(screen.getByRole('combobox')).toHaveTextContent('Lead in');
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'On hold' }));
    expect(onChange).toHaveBeenCalledWith({ status: 'on_hold' });
  });

  it('falls back to three built-in statuses when the workspace list cannot be read', async () => {
    mocks.statuses = [];
    const user = userEvent.setup();
    render(<ActionConfigForm actionType="create_customer" config={{}} onChange={vi.fn()} />);

    expect(screen.getByRole('combobox')).toHaveTextContent(acf.customerStatuses.active);
    await user.click(screen.getByRole('combobox'));
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      acf.customerStatuses.active,
      acf.customerStatuses.prospect,
      acf.customerStatuses.inactive,
    ]);
  });
});

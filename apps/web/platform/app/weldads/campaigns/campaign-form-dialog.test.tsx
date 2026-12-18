import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AdAccount } from '@/hooks/queries/use-weldads-queries';

vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  useCreateWeldAdsCampaign: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateWeldAdsCampaign: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

import { CampaignFormDialog } from './campaign-form-dialog';

const accounts: AdAccount[] = [
  { id: 'adacc_nl', connectionId: 'conn_1', platformAccountId: '101', name: 'Netherlands', isSelected: true },
  { id: 'adacc_de', connectionId: 'conn_1', platformAccountId: '102', name: 'Germany', isSelected: true },
  { id: 'adacc_old', connectionId: 'conn_1', platformAccountId: '103', name: 'Old account', isSelected: false },
];

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

afterEach(cleanup);

describe('CampaignFormDialog', () => {
  // The reset that fills the form when it opens depended on a list rebuilt on
  // every render, so it ran on every render: "Maximum update depth exceeded".
  it('opens without resetting itself on every render', () => {
    render(
      <I18nProvider initialLanguage="en">
        <CampaignFormDialog open onOpenChange={vi.fn()} accounts={accounts} />
      </I18nProvider>,
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /account/i }).textContent).toContain('Netherlands');
  });
});

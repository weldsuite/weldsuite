import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  apps: [] as Array<{ appCode: string }>,
  allowed: new Set<string>(),
  generate: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => env.allowed.has(permission) }),
}));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: env.apps }) }));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashWarehouse: () => ({}),
  useGenerateWeldstashPickList: () => ({ mutateAsync: env.generate, isPending: false }),
  useWeldstashWarehouses: () => ({ data: { data: [] } }),
}));
vi.mock('@/hooks/queries/use-commerce-queries', () => ({ commerceKeys: { all: ['commerce'] } }));
vi.mock('@/hooks/queries/use-team-directory-queries', () => ({
  useTeamDirectory: () => ({ data: { data: [] } }),
  memberDisplayName: () => 'Sam Picker',
}));
vi.mock('@/components/team/member-select', () => ({
  MemberSelect: ({ onChange }: { onChange: (value: string) => void }) => (
    <button type="button" onClick={() => onChange('user_2')}>
      choose Sam
    </button>
  ),
}));
vi.mock('./order-picker', () => ({
  OrderPicker: ({ onChange }: { onChange: (value: string) => void }) => (
    <button type="button" onClick={() => onChange('ord_9')}>
      choose order
    </button>
  ),
}));

import { GeneratePickListDialog } from './generate-pick-list-dialog';

const t = en.common.weldstash.pickLists;
const submit = () => screen.getByRole('button', { name: t.newPickList });

beforeEach(() => {
  env.apps = [{ appCode: 'weldcommerce' }];
  env.allowed = new Set(['orders:read']);
  env.generate.mockReset();
  env.generate.mockResolvedValue({ data: {} });
});

describe('GeneratePickListDialog', () => {
  it('generates for the picked order and member, never a typed id', async () => {
    const user = userEvent.setup();
    render(<GeneratePickListDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'choose order' }));
    await user.click(screen.getByRole('button', { name: 'choose Sam' }));
    await user.click(submit());
    await waitFor(() =>
      expect(env.generate).toHaveBeenCalledWith({
        orderId: 'ord_9',
        warehouseId: undefined,
        assignedTo: 'user_2',
        assignedToName: 'Sam Picker',
      }),
    );
  });

  it('asks for an order before generating', async () => {
    const user = userEvent.setup();
    render(<GeneratePickListDialog open onOpenChange={vi.fn()} />);
    await user.click(submit());
    expect(await screen.findByText(t.orderRequired)).toBeInTheDocument();
    expect(env.generate).not.toHaveBeenCalled();
  });

  it.each([
    ['WeldCommerce is not installed', () => (env.apps = []), t.commerceMissing],
    ['the member may not see orders', () => env.allowed.clear(), t.ordersForbidden],
  ])('says so when %s', (_, arrange, message) => {
    arrange();
    render(<GeneratePickListDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it('keeps the order it was opened from, without WeldCommerce lookups', async () => {
    env.allowed = new Set();
    const user = userEvent.setup();
    render(<GeneratePickListDialog open onOpenChange={vi.fn()} order={{ id: 'ord_1', orderNumber: 'WC-1001' }} />);
    expect(screen.getByText('WC-1001')).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(env.generate).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'ord_1' })));
  });
});

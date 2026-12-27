import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { DomainForward } from '@weldsuite/core-api-client/schemas/domain-forwards';

const env = vi.hoisted(() => ({
  forwards: [] as unknown[],
  denied: [] as string[],
  create: vi.fn(),
  update: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (permission: string) => !env.denied.includes(permission),
}));
vi.mock('@/hooks/queries/use-host-queries', () => {
  const mutation = (mutateAsync: unknown) => () => ({ mutateAsync, isPending: false, variables: undefined });
  return {
    useDomainForwards: () => ({ data: env.forwards, isLoading: false, isError: false }),
    useCreateDomainForward: mutation(env.create),
    useUpdateDomainForward: mutation(env.update),
    useRefreshDomainForward: mutation(env.refresh),
    useDeleteDomainForward: mutation(env.remove),
  };
});

import { DomainForwards } from './domain-forwards';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const tf = en.host.domainForwards;

function forward(overrides: Partial<DomainForward> = {}): DomainForward {
  const host = (hostname: string) => ({
    hostname, status: 'active' as const, sslStatus: 'active', dnsReady: true, lastError: null, lastCheckedAt: null,
  });
  return {
    id: 'dfw_1', domainId: 'dom_1', targetUrl: 'https://www.new.com/', statusCode: 301, keepPath: true,
    status: 'active', hosts: [host('acme.com'), host('www.acme.com')], createdAt: '', updatedAt: '',
    ...overrides,
  };
}

function inTheWay() {
  const records = [{ type: 'A', name: 'acme.com', value: '198.51.100.7' }];
  return new ApiError('in the way', 409, { error: { code: 'DNS_RECORDS_IN_THE_WAY', details: { records } } });
}

const show = (hasZone = true) =>
  renderWithProviders(<DomainForwards domainId="dom_1" domainName="acme.com" hasZone={hasZone} />);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  env.forwards = [];
  env.denied = [];
  vi.clearAllMocks();
});

describe('DomainForwards', () => {
  it('adds a permanent forward of the domain and www, with the path, by default', async () => {
    env.create.mockResolvedValue({});
    show();
    expect(screen.getByText(tf.emptyTitle)).toBeInTheDocument();
    await userEvent.click(button(tf.add));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(tf.target), 'www.new.com');
    await userEvent.click(dialog.getByRole('button', { name: tf.add }));

    expect(env.create).toHaveBeenCalledWith({
      hostname: 'acme.com', includeWww: true, targetUrl: 'https://www.new.com/',
      statusCode: 301, keepPath: true, replaceRecords: false,
    });
    expect(toast.success).toHaveBeenCalledWith(tf.added);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('adds a temporary forward of a subdomain without the path', async () => {
    env.create.mockResolvedValue({});
    show();
    await userEvent.click(button(tf.add));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(tf.hostname), 'shop');
    expect(dialog.queryByLabelText('Also forward www.acme.com')).not.toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText(tf.target), 'https://new.com/shop');
    await userEvent.click(dialog.getByLabelText(tf.temporary));
    await userEvent.click(dialog.getByLabelText(tf.keepPath));
    await userEvent.click(dialog.getByRole('button', { name: tf.add }));

    expect(env.create).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'shop.acme.com', includeWww: false, statusCode: 302, keepPath: false }),
    );
  });

  it('says what is wrong with the target instead of sending it', async () => {
    show();
    await userEvent.click(button(tf.add));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(tf.target), 'new{Enter}');
    expect(await dialog.findByText(tf.targetInvalid)).toBeInTheDocument();
    expect(dialog.getByLabelText(tf.target)).toHaveAttribute('aria-invalid', 'true');
    expect(env.create).not.toHaveBeenCalled();
  });

  it('names the records in the way and replaces them only when told to', async () => {
    env.create.mockRejectedValueOnce(inTheWay()).mockResolvedValueOnce({});
    show();
    await userEvent.click(button(tf.add));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(tf.target), 'new.com{Enter}');
    expect(await dialog.findByText('A acme.com 198.51.100.7')).toBeInTheDocument();
    expect(env.create).toHaveBeenLastCalledWith(expect.objectContaining({ replaceRecords: false }));

    await userEvent.click(dialog.getByRole('button', { name: tf.replace }));
    expect(env.create).toHaveBeenLastCalledWith(expect.objectContaining({ replaceRecords: true }));
  });

  it('shows where each name of a new forward stands, and checks again', async () => {
    const [apex, www] = forward().hosts;
    env.forwards = [
      forward({
        status: 'failed',
        hosts: [
          { ...apex!, status: 'pending', dnsReady: false },
          { ...www!, status: 'failed', lastError: 'rate limited' },
        ],
      }),
    ];
    env.refresh.mockRejectedValueOnce(inTheWay()).mockResolvedValueOnce({});
    show();
    expect(screen.getByText(tf.statusFailed)).toBeInTheDocument();
    expect(screen.getByText(tf.missing)).toBeInTheDocument();
    expect(screen.getByText('rate limited')).toBeInTheDocument();

    await userEvent.click(button(new RegExp(`^${tf.check}`)));
    expect(await screen.findByText('A acme.com 198.51.100.7')).toBeInTheDocument();
    await userEvent.click(button(tf.replace));
    expect(env.refresh).toHaveBeenLastCalledWith({ id: 'dfw_1', replaceRecords: true });
  });

  it('changes a live forward', async () => {
    env.forwards = [forward()];
    env.update.mockResolvedValue({});
    show();
    expect(screen.getByText(tf.statusActive)).toBeInTheDocument();
    await userEvent.click(button(new RegExp(`^${tf.edit}`)));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByLabelText(tf.hostname)).not.toBeInTheDocument();
    await userEvent.click(dialog.getByLabelText(tf.temporary));
    await userEvent.click(dialog.getByRole('button', { name: tf.save }));
    expect(env.update).toHaveBeenCalledWith({
      id: 'dfw_1',
      data: { targetUrl: 'https://www.new.com/', statusCode: 302, keepPath: true },
    });
  });

  it('removes a forward after a confirmation', async () => {
    env.forwards = [forward()];
    env.remove.mockResolvedValue(undefined);
    show();
    await userEvent.click(button(new RegExp(`^${tf.remove}`)));
    expect(env.remove).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: tf.remove }));
    expect(env.remove).toHaveBeenCalledWith('dfw_1');
  });

  it('only shows the forwards without permission to change DNS', () => {
    env.forwards = [forward()];
    env.denied = ['weldhost:dns:create', 'weldhost:dns:update', 'weldhost:dns:delete'];
    show();
    expect(screen.getByText('acme.com, www.acme.com')).toBeInTheDocument();
    expect(screen.getByText(tf.readOnly)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says why nothing can be added before WeldHost manages the DNS', () => {
    show(false);
    expect(screen.getByText(tf.noZone)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tf.add })).not.toBeInTheDocument();
  });
});

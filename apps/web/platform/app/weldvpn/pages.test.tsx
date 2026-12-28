/**
 * The pages of WeldVPN on their real queries, against a server that keeps what
 * it is told: what is removed or added there shows up here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CreateVpnOfficeInput, ManagedVpnOffice, UpdateVpnOfficeInput, VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';

const { server, vpn, toastError, access } = vi.hoisted(() => {
  const server = { offices: [] as ManagedVpnOffice[], devices: [] as VpnDevice[], down: false };
  const answer = <T,>(data: T) => (server.down ? Promise.reject(new Error('down')) : Promise.resolve({ data }));
  const removeDevice = vi.fn((id: string) => {
    server.devices = server.devices.filter((device) => device.id !== id);
    server.offices = server.offices.map((office) => ({ ...office, gateways: office.gateways.filter((gateway) => gateway.id !== id) }));
    return answer(undefined);
  });
  const vpn = {
    mine: () => answer({ offices: server.offices, devices: server.devices.filter((device) => device.userId === 'usr_1') }),
    offices: () => answer(server.offices),
    devices: () => answer(server.devices),
    removeMyDevice: removeDevice,
    removeDevice,
    createOffice: vi.fn((input: CreateVpnOfficeInput) => {
      const office: ManagedVpnOffice = { id: 'net_new', name: input.name, addresses: input.addresses, secondAddresses: '10.209.0.0/24', direct: true, online: false, people: input.people ?? [], gateways: [] };
      server.offices = [...server.offices, office];
      return answer(office);
    }),
    updateOffice: vi.fn((id: string, input: UpdateVpnOfficeInput) => {
      server.offices = server.offices.map((office) => (office.id === id ? { ...office, ...input } : office));
      return answer(server.offices.find((office) => office.id === id));
    }),
    removeOffice: vi.fn((id: string) => {
      server.offices = server.offices.filter((office) => office.id !== id);
      return answer(undefined);
    }),
  };
  return { server, vpn, toastError: vi.fn(), access: { can: true, isInstalled: true, isLoading: false } };
});

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="/weldvpn/connect">{children}</a> }));
vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => access.can }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ vpn }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMemberDirectory: () => ({ data: { data: [{ userId: 'usr_1', name: 'Sanne', email: 'sanne@acme.test', status: 'ACTIVE' }] } }),
}));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => access }));
vi.mock('@/components/layout/app-header', () => ({ AppHeader: () => <header /> }));
vi.mock('@/components/layout/module-content', () => ({ ModuleContent: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import VpnDevicesPage from './devices/page';
import WeldVpnLayout from './layout';
import VpnOfficesPage from './offices/page';
import MyVpnPage from './page';

const device = (own: Partial<VpnDevice>): VpnDevice => ({
  id: 'dev_1',
  name: 'Sanne-Laptop',
  system: 'Windows 11',
  address: '100.64.0.2',
  online: true,
  lastSeenAt: '2026-12-01T09:00:00Z',
  userId: 'usr_1',
  officeId: null,
  ...own,
});
const gateway = device({ id: 'dev_gate', name: 'gateway-1', system: 'Ubuntu 24.04', online: false, userId: null, officeId: 'net_1' });
const utrecht: ManagedVpnOffice = {
  id: 'net_1',
  name: 'Utrecht',
  addresses: '192.168.1.0/24',
  secondAddresses: '10.208.0.0/24',
  direct: true,
  online: true,
  people: ['usr_1'],
  gateways: [gateway],
};

function show(page: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

beforeEach(() => {
  server.offices = [utrecht];
  server.devices = [device({}), gateway];
  server.down = false;
  Object.assign(access, { can: true, isInstalled: true, isLoading: false });
  vi.clearAllMocks();
});

describe('my connection', () => {
  it('gives the addresses to use, and the second ones where two offices share a range', async () => {
    server.offices = [utrecht, { ...utrecht, id: 'net_2', name: 'Breda', secondAddresses: '10.210.0.0/24', direct: false, online: false }];
    show(<MyVpnPage />);
    const [first, second] = [await screen.findByText('Utrecht'), screen.getByText('Breda')].map((name) => name.closest('li')!);
    expect(within(first!).getByText('192.168.1.0/24')).toBeInTheDocument();
    expect(within(first!).getByText('Online')).toBeInTheDocument();
    expect(within(second!).getByText('10.210.0.0/24')).toBeInTheDocument();
    expect(within(second!).getByText('Offline')).toBeInTheDocument();
  });

  it('removes a computer only after the person confirms', async () => {
    const user = userEvent.setup();
    show(<MyVpnPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove: Sanne-Laptop' }));
    expect(vpn.removeMyDevice).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(/No computers yet/)).toBeInTheDocument();
    expect(vpn.removeMyDevice).toHaveBeenCalledExactlyOnceWith('dev_1');
  });

  it('shows how to add a computer, for the system it has', async () => {
    const user = userEvent.setup();
    show(<MyVpnPage />);
    await user.click(await screen.findByRole('button', { name: 'Add a computer' }));
    await user.click(screen.getByRole('radio', { name: 'Windows' }));
    expect(screen.getByRole('link', { name: 'Download for Windows' })).toHaveAttribute('href', expect.stringMatching(/weldvpn-windows-amd64\.exe$/));
    await user.click(screen.getByRole('radio', { name: 'Mac' }));
    expect(screen.getByText(/weldvpn-darwin-/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers nothing to change to someone who may only look', async () => {
    access.can = false;
    show(<MyVpnPage />);
    expect(await screen.findByText('Sanne-Laptop')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says so when there is nothing yet', async () => {
    server.offices = [];
    server.devices = [];
    show(<MyVpnPage />);
    expect(await screen.findByText(/No office has been opened to you/)).toBeInTheDocument();
  });
});

describe('offices', () => {
  it('goes on to the gateway once an office is added', async () => {
    const user = userEvent.setup();
    server.offices = [];
    show(<VpnOfficesPage />);
    expect(await screen.findByText('Add your first office')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add an office' }));
    await user.type(screen.getByLabelText('Name'), 'Breda');
    await user.type(screen.getByLabelText('Address range'), '10.1.0.0/24{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Add a gateway for Breda' })).toBeInTheDocument();
    // A gateway is best on Linux.
    expect(screen.getByText(/weldvpn-linux-/)).toBeInTheDocument();
  });

  it('shows who may reach an office and its gateways, and changes its name', async () => {
    const user = userEvent.setup();
    show(<VpnOfficesPage />);
    expect(await screen.findByText('Sanne')).toBeInTheDocument();
    expect(screen.getByText(/Ubuntu 24\.04 · Last seen/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit: Utrecht' }));
    await user.type(screen.getByLabelText('Name'), ' West{Enter}');
    expect(await screen.findByText('Utrecht West')).toBeInTheDocument();
  });

  it('removes a gateway, and then the office', async () => {
    const user = userEvent.setup();
    show(<VpnOfficesPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove: gateway-1' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(/No gateway yet/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Remove office: Utrecht' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove office' }));
    expect(await screen.findByText('Add your first office')).toBeInTheDocument();
  });

  it('keeps the office and says so when removing it fails', async () => {
    const user = userEvent.setup();
    vpn.removeOffice.mockImplementationOnce(() => Promise.reject(new Error('down')));
    show(<VpnOfficesPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove office: Utrecht' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove office' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
    expect(server.offices).toHaveLength(1);
  });
});

describe('devices', () => {
  it('names the person or the office behind each device', async () => {
    server.devices = [device({}), gateway, device({ id: 'dev_3', name: 'old-pc', userId: 'usr_gone' }), device({ id: 'dev_4', name: 'stray', userId: null })];
    show(<VpnDevicesPage />);
    expect(await screen.findByText('Gateway of Utrecht')).toBeInTheDocument();
    expect(screen.getByText('Sanne')).toBeInTheDocument();
    expect(screen.getAllByText('Someone who left')).toHaveLength(2);
  });

  it('removes a device after a confirmation, and says so when that fails', async () => {
    const user = userEvent.setup();
    vpn.removeDevice.mockImplementationOnce(() => Promise.reject(new Error('down')));
    show(<VpnDevicesPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove: gateway-1' }));
    const confirm = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' });
    await user.click(confirm());
    await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
    await user.click(confirm());
    await waitFor(() => expect(screen.queryByText('gateway-1')).not.toBeInTheDocument());
  });

  it('says so when there are none', async () => {
    server.devices = [];
    show(<VpnDevicesPage />);
    expect(await screen.findByText('No devices yet')).toBeInTheDocument();
  });
});

describe('when WeldVPN does not answer', () => {
  it.each([
    ['my connection', MyVpnPage],
    ['offices', VpnOfficesPage],
    ['devices', VpnDevicesPage],
  ])('%s offers to try again', async (_name, Page) => {
    const user = userEvent.setup();
    server.down = true;
    show(<Page />);
    expect(await screen.findByText('WeldVPN could not be loaded.')).toBeInTheDocument();
    server.down = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('WeldVPN could not be loaded.')).not.toBeInTheDocument());
  });
});

describe('the app', () => {
  it('opens only for someone who has it and may use it', () => {
    const { rerender } = render(<WeldVpnLayout>inside</WeldVpnLayout>);
    expect(screen.getByRole('main')).toHaveTextContent('inside');
    access.can = false;
    rerender(<WeldVpnLayout>inside </WeldVpnLayout>);
    expect(screen.getByText("You don't have access to WeldVPN.")).toBeInTheDocument();
    access.isInstalled = false;
    rerender(<WeldVpnLayout>inside</WeldVpnLayout>);
    expect(screen.queryByText('inside')).not.toBeInTheDocument();
  });
});

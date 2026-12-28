/**
 * WeldVPN server state (`/api/vpn`). Keys start with `['weldvpn', …]`, which
 * the realtime sync map invalidates on the `vpn_*` entity events.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import type { CreateVpnOfficeInput, UpdateVpnOfficeInput } from '@weldsuite/app-api-client/schemas/vpn';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { useAppApi } from '@/lib/api/use-app-api';

export const vpnKeys = {
  all: ['weldvpn'] as const,
  mine: ['weldvpn', 'mine'] as const,
  offices: ['weldvpn', 'offices'] as const,
  devices: ['weldvpn', 'devices'] as const,
  waiting: (code: string) => ['weldvpn', 'waiting', code] as const,
};

/** Who is online changes without an event: the VPN server knows, WeldSuite isn't told. */
const ONLINE_REFRESH_MS = 30_000;

/** The offices the person may reach, and their own devices. */
export function useMyVpn() {
  const { vpn } = useAppApi();
  return useQuery({
    queryKey: vpnKeys.mine,
    queryFn: async () => (await vpn.mine()).data,
    refetchInterval: useIdleAwareRefetchInterval(vpnKeys.mine, ONLINE_REFRESH_MS),
  });
}

/** Every office, with its people and gateways (`vpn:manage`). */
export function useVpnOffices(enabled = true) {
  const { vpn } = useAppApi();
  return useQuery({
    queryKey: vpnKeys.offices,
    queryFn: async () => (await vpn.offices()).data,
    enabled,
    refetchInterval: useIdleAwareRefetchInterval(vpnKeys.offices, ONLINE_REFRESH_MS),
  });
}

/** Every device in the workspace (`vpn:manage`). */
export function useVpnDevices() {
  const { vpn } = useAppApi();
  return useQuery({
    queryKey: vpnKeys.devices,
    queryFn: async () => (await vpn.devices()).data,
    refetchInterval: useIdleAwareRefetchInterval(vpnKeys.devices, ONLINE_REFRESH_MS),
  });
}

/** The computer behind a complete code. A 404 is a code that expired or was used. */
export function useWaitingComputer(code: string) {
  const { vpn } = useAppApi();
  return useQuery({
    queryKey: vpnKeys.waiting(code),
    queryFn: async () => (await vpn.waiting(code)).data,
    retry: (count, error) => !(isApiError(error) && error.status === 404) && count < 3,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
}

export function useVpnMutations() {
  const { vpn } = useAppApi();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: vpnKeys.all, predicate: (query) => query.queryKey[1] !== 'waiting' });
  return {
    /** Lets a computer in: as the person's own, or as a gateway of `officeId`. */
    approve: useMutation({
      mutationFn: ({ code, officeId }: { code: string; officeId?: string }) => (officeId ? vpn.approveGateway(officeId, code) : vpn.approve(code)),
      onSuccess: refresh,
    }),
    createOffice: useMutation({
      mutationFn: async (input: CreateVpnOfficeInput) => (await vpn.createOffice(input)).data,
      onSuccess: refresh,
    }),
    updateOffice: useMutation({
      mutationFn: async ({ id, input }: { id: string; input: UpdateVpnOfficeInput }) => (await vpn.updateOffice(id, input)).data,
      onSuccess: refresh,
    }),
    removeOffice: useMutation({ mutationFn: (id: string) => vpn.removeOffice(id), onSuccess: refresh }),
    removeMyDevice: useMutation({ mutationFn: (id: string) => vpn.removeMyDevice(id), onSuccess: refresh }),
    removeDevice: useMutation({ mutationFn: (id: string) => vpn.removeDevice(id), onSuccess: refresh }),
  };
}

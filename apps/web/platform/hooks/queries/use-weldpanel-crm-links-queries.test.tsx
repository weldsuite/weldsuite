/**
 * The WeldPanel ↔ WeldCRM hooks (ADR PANEL-017): each query calls its client
 * method under its key and waits for what it needs, and each change refreshes
 * every link query and the group profiles, whose company follows the link.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({
  weldpanelCrmLinks: {
    getProfileLink: vi.fn(),
    linkProfile: vi.fn(),
    rejectMatch: vi.fn(),
    clearProfileLink: vi.fn(),
    personActivity: vi.fn(),
    companyActivity: vi.fn(),
  },
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://api.test' }));

import { weldpanelAnalysisKeys } from './use-weldpanel-analysis-queries';
import {
  useClearWeldPanelProfileLink,
  useLinkWeldPanelProfile,
  useRejectWeldPanelMatch,
  useWeldPanelCrmCompanyActivity,
  useWeldPanelCrmPersonActivity,
  useWeldPanelCrmProfileLink,
  weldpanelCrmLinkKeys,
} from './use-weldpanel-crm-links-queries';

const links = api.weldpanelCrmLinks;
const user = { projectId: 'wpp_1', kind: 'person', key: 'u-1' } as const;
const group = { projectId: 'wpp_1', kind: 'group', groupType: 'company', key: 'acme' } as const;

let client: QueryClient;
function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const fn of Object.values(links)) fn.mockReset();
});

describe('weldpanelCrmLinkKeys', () => {
  it("puts every key under WeldPanel's root, a user's profile with an empty type", () => {
    expect(weldpanelCrmLinkKeys.profile(user)).toEqual(['weldpanel', 'crm-links', 'profile', 'wpp_1', 'person', '', 'u-1']);
    expect(weldpanelCrmLinkKeys.profile(group)).toEqual(['weldpanel', 'crm-links', 'profile', 'wpp_1', 'group', 'company', 'acme']);
    expect(weldpanelCrmLinkKeys.person('per_1')).toEqual(['weldpanel', 'crm-links', 'person', 'per_1']);
    expect(weldpanelCrmLinkKeys.company('cmp_1', 30)).toEqual(['weldpanel', 'crm-links', 'company', 'cmp_1', 30]);
  });
});

describe('the queries', () => {
  it("read a profile's record and unwrap the envelope", async () => {
    const view = { record: null, source: null, rejected: null, canEdit: true };
    links.getProfileLink.mockResolvedValue({ data: view });
    const { result } = renderHook(() => useWeldPanelCrmProfileLink(group), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(view));
    expect(links.getProfileLink).toHaveBeenCalledWith(group);
  });

  it('wait for a profile, and for the caller to switch them on', () => {
    renderHook(() => useWeldPanelCrmProfileLink({ ...user, key: '' }), { wrapper });
    renderHook(() => useWeldPanelCrmProfileLink(user, false), { wrapper });
    renderHook(() => useWeldPanelCrmPersonActivity(''), { wrapper });
    renderHook(() => useWeldPanelCrmPersonActivity('per_1', false), { wrapper });
    renderHook(() => useWeldPanelCrmCompanyActivity(''), { wrapper });
    renderHook(() => useWeldPanelCrmCompanyActivity('cmp_1', 30, false), { wrapper });
    expect(links.getProfileLink).not.toHaveBeenCalled();
    expect(links.personActivity).not.toHaveBeenCalled();
    expect(links.companyActivity).not.toHaveBeenCalled();
  });

  it("read a WeldCRM person's users", async () => {
    links.personActivity.mockResolvedValue({ data: { people: [] } });
    const { result } = renderHook(() => useWeldPanelCrmPersonActivity('per_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ people: [] }));
    expect(links.personActivity).toHaveBeenCalledWith('per_1');
  });

  it("read a company's groups over 30 days unless asked for another period", async () => {
    links.companyActivity.mockResolvedValue({ data: { days: 30, groups: [] } });
    const { result } = renderHook(() => useWeldPanelCrmCompanyActivity('cmp_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ days: 30, groups: [] }));
    expect(links.companyActivity).toHaveBeenCalledWith('cmp_1', { days: 30 });
    renderHook(() => useWeldPanelCrmCompanyActivity('cmp_1', 90), { wrapper });
    await waitFor(() => expect(links.companyActivity).toHaveBeenCalledWith('cmp_1', { days: 90 }));
  });
});

describe('the changes', () => {
  const refreshed = () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    return () => invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  };

  const linked = { ...group, crmId: 'cmp_1' };
  const turnedDown = { ...user, crmId: 'per_1' };
  /** Mounts the hook, then hands back what makes the change. */
  type Mount = () => () => Promise<unknown>;
  const cases: { name: string; method: (typeof links)[keyof typeof links]; input: object; mount: Mount }[] = [
    {
      name: 'link',
      method: links.linkProfile,
      input: linked,
      mount: () => {
        const { result } = renderHook(() => useLinkWeldPanelProfile(), { wrapper });
        return () => result.current.mutateAsync(linked);
      },
    },
    {
      name: 'turn down',
      method: links.rejectMatch,
      input: turnedDown,
      mount: () => {
        const { result } = renderHook(() => useRejectWeldPanelMatch(), { wrapper });
        return () => result.current.mutateAsync(turnedDown);
      },
    },
    {
      name: 'clear',
      method: links.clearProfileLink,
      input: user,
      mount: () => {
        const { result } = renderHook(() => useClearWeldPanelProfileLink(), { wrapper });
        return () => result.current.mutateAsync(user);
      },
    },
  ];
  it.each(cases)('$name, then refresh every link query and the group profiles', async ({ method, input, mount }) => {
    method.mockResolvedValue({ data: {} });
    const keys = refreshed();
    const change = mount();
    await act(async () => {
      await change();
    });
    expect(method).toHaveBeenCalledWith(input);
    expect(keys()).toEqual([weldpanelCrmLinkKeys.all(), [...weldpanelAnalysisKeys.groups(), 'profile']]);
  });

  it('refresh nothing when the change fails', async () => {
    links.linkProfile.mockRejectedValue(new Error('no'));
    const keys = refreshed();
    const { result } = renderHook(() => useLinkWeldPanelProfile(), { wrapper });
    await act(() => result.current.mutateAsync({ ...group, crmId: 'cmp_1' }).catch(() => undefined));
    expect(keys()).toEqual([]);
  });
});

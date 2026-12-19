import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelCrmProfileLinkDto, PanelCrmProfileParams } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { CrmLinkSection, crmRecordHref } from './crm-link-section';

const state = vi.hoisted(() => ({
  installed: true,
  perms: new Set<string>(['people:read', 'companies:read']),
  query: { data: undefined as unknown, isError: false },
  asked: [] as [unknown, boolean][],
  link: vi.fn(),
  reject: vi.fn(),
  clear: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  /** The filters each WeldCRM list hook was called with. */
  listed: { people: [] as unknown[], companies: [] as unknown[] },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => ({ isInstalled: state.installed, isLoading: false }) }));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldpanel-crm-links-queries', () => ({
  useWeldPanelCrmProfileLink: (params: unknown, enabled: boolean) => {
    state.asked.push([params, enabled]);
    return state.query;
  },
  useLinkWeldPanelProfile: () => ({ mutate: state.link, isPending: false }),
  useRejectWeldPanelMatch: () => ({ mutate: state.reject, isPending: false }),
  useClearWeldPanelProfileLink: () => ({ mutate: state.clear, isPending: false }),
}));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePeople: (filters: unknown) => {
    state.listed.people.push(filters);
    return { data: { data: [{ id: 'per_2', displayName: 'Grace Hopper', email: 'grace@example.com', avatarUrl: null }] }, isLoading: false };
  },
}));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: (filters: unknown) => {
    state.listed.companies.push(filters);
    return { data: { data: [{ id: 'cmp_2', displayName: 'Globex', website: 'globex.example', avatarUrl: null }] }, isLoading: false };
  },
}));
vi.mock('@/components/objects/_shared/record-picker-menu', () => ({
  RecordPickerMenu: ({
    options,
    onSelect,
    isChecked,
    isDisabled,
  }: {
    options: { id: string; name: string }[];
    onSelect: (option: { id: string; name: string }) => void;
    isChecked: (option: { id: string }) => boolean;
    isDisabled: (option: { id: string }) => boolean;
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={isChecked(option)} disabled={isDisabled(option)} onClick={() => onSelect(option)}>
          {option.name}
        </button>
      ))}
    </div>
  ),
}));

const tl = en.weldpanel.observe.crmLink;
const user: PanelCrmProfileParams = { projectId: 'wpp_1', kind: 'person', key: 'u-ada' };
const group: PanelCrmProfileParams = { projectId: 'wpp_1', kind: 'group', groupType: 'company', key: 'acme' };
const ada = { kind: 'person' as const, id: 'per_1', name: 'Ada Lovelace', email: 'ada@example.com', domain: null };
const acme = { kind: 'company' as const, id: 'cmp_1', name: 'Acme', email: null, domain: 'acme.com' };

/** Runs the success or failure callback the component handed a mutation. */
function settle(mutate: ReturnType<typeof vi.fn>, outcome: 'onSuccess' | 'onError') {
  (mutate.mock.calls.at(-1)?.[1] as Record<typeof outcome, () => void>)[outcome]();
}

function answer(view: Partial<PanelCrmProfileLinkDto>) {
  state.query = { data: { record: null, source: null, rejected: null, canEdit: true, ...view }, isError: false };
}

describe('CrmLinkSection', () => {
  beforeEach(() => {
    state.installed = true;
    state.perms = new Set(['people:read', 'companies:read']);
    state.asked = [];
    state.link.mockReset();
    state.reject.mockReset();
    state.clear.mockReset();
    state.listed = { people: [], companies: [] };
    state.toast.success.mockReset();
    state.toast.error.mockReset();
    answer({});
  });

  it.each([
    ['WeldCRM is not installed', () => (state.installed = false)],
    ['the member cannot read WeldCRM people', () => (state.perms = new Set(['companies:read']))],
  ])('stays away, and does not ask the API, when %s', (_name, change) => {
    change();
    const { container } = render(<CrmLinkSection params={user} />);
    expect(container.innerHTML).toBe('');
    expect(state.asked.every(([, enabled]) => !enabled)).toBe(true);
  });

  it('shows the automatic match, how it was found, and lets the member turn it down', async () => {
    answer({ record: ada, source: 'email' });
    render(<CrmLinkSection params={user} />);
    expect(screen.getByRole('link', { name: 'Ada Lovelace' }).getAttribute('href')).toBe('/weldcrm/people/per_1');
    expect(screen.getByText(`ada@example.com · ${tl.source.email}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: tl.unlink })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: tl.notThisOne }));
    expect(state.reject).toHaveBeenCalledWith({ ...user, crmId: 'per_1' }, expect.anything());
    settle(state.reject, 'onSuccess');
    expect(state.toast.success).toHaveBeenCalledWith(tl.turnedDown);
    settle(state.reject, 'onError');
    expect(state.toast.error).toHaveBeenCalledWith(tl.failed);
  });

  it('unlinks a record linked by hand', async () => {
    answer({ record: ada, source: 'manual' });
    render(<CrmLinkSection params={user} />);
    expect(screen.queryByRole('button', { name: tl.notThisOne })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: tl.unlink }));
    expect(state.clear).toHaveBeenCalledWith(user, expect.anything());
  });

  it('names a turned-down match and can undo it', async () => {
    answer({ rejected: ada });
    render(<CrmLinkSection params={user} />);
    expect(screen.getByText(`Ada Lovelace was turned down as the match.`)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: tl.undo }));
    expect(state.clear).toHaveBeenCalledWith(user, expect.anything());
    state.clear.mock.calls[0][1].onSuccess();
    expect(state.toast.success).toHaveBeenCalledWith(tl.restored);
  });

  it('links a record picked from WeldCRM', async () => {
    render(<CrmLinkSection params={user} />);
    expect(screen.getByText(tl.notLinked.person)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: tl.link }));
    await userEvent.click(await screen.findByRole('button', { name: 'Grace Hopper' }));
    expect(state.link).toHaveBeenCalledWith({ ...user, crmId: 'per_2' }, expect.anything());
    expect(state.listed.people.at(-1)).toEqual({ limit: 25, inCrm: true });
    settle(state.link, 'onSuccess');
    expect(state.toast.success).toHaveBeenCalledWith('Linked to Grace Hopper.');
    settle(state.link, 'onError');
    expect(state.toast.error).toHaveBeenCalledWith(tl.failed);
    expect(state.listed.companies).toEqual([]);
  });

  it('links a group to a company', async () => {
    answer({ record: acme, source: 'property' });
    render(<CrmLinkSection params={group} />);
    expect(screen.getByText(`acme.com · ${tl.source.property}`)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: tl.change }));
    expect((await screen.findByRole('button', { name: 'Globex' })).getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: 'Globex' }));
    expect(state.link).toHaveBeenCalledWith({ ...group, crmId: 'cmp_2' }, expect.anything());
    expect(state.listed.companies.at(-1)).toEqual({ limit: 25 });
    expect(state.listed.people).toEqual([]);
  });

  it('says so when the record could not be loaded, and waits quietly while it loads', () => {
    state.query = { data: undefined, isError: true };
    const { rerender } = render(<CrmLinkSection params={user} />);
    expect(screen.getByText(tl.loadFailed)).toBeTruthy();
    state.query = { data: undefined, isError: false };
    rerender(<CrmLinkSection params={user} />);
    expect(screen.getByText(tl.title)).toBeTruthy();
    expect(screen.queryByText(tl.loadFailed)).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('offers no changes to a member who may not change WeldCRM records', () => {
    answer({ record: ada, source: 'email', canEdit: false });
    render(<CrmLinkSection params={user} />);
    expect(screen.getByRole('link', { name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('crmRecordHref', () => {
  it('opens a person on its page and a company in its panel', () => {
    expect(crmRecordHref({ kind: 'person', id: 'per 1' })).toBe('/weldcrm/people/per%201');
    expect(crmRecordHref({ kind: 'company', id: 'cmp_1' })).toBe('/weldcrm/companies?stack=company:cmp_1:panel');
  });
});

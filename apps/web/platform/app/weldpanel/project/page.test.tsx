import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { PanelInstallInfo, PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { resetCurrentProjectChoice, useCurrentProject } from '../lib/use-current-project';
import { makeInstall, makeProject } from '../test-fixtures';
import WeldPanelProjectPage from './page';

const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'nl',
  perms: new Set<string>(),
  project: undefined as unknown,
  projects: [] as unknown[],
  isLoading: false,
  error: null as unknown,
  refetch: vi.fn(),
  install: undefined as unknown,
  update: vi.fn(),
  updateSettings: vi.fn(),
  rotate: vi.fn(),
  remove: vi.fn(),
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  domains: { data: [] as unknown[], isLoading: false, error: null as unknown, refetch: vi.fn() },
  createDomain: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { nl: dutch } = await import('@weldsuite/i18n/locales/nl');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: state.locale === 'nl' ? dutch : english, language: state.locale, format: interpolate }) };
});
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ projectId: 'wpp_1' }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => state.perms.has(permission) }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: state.push }),
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({
  useWeldPanelProjects: () => ({ data: state.projects, isLoading: false, isError: false, refetch: vi.fn() }),
  useWeldPanelProject: () => ({ data: state.project, isLoading: state.isLoading, error: state.error, refetch: state.refetch }),
  useWeldPanelInstall: () => ({ data: state.install, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }),
  useUpdateWeldPanelProject: () => ({ mutateAsync: state.update, isPending: false }),
  useUpdateWeldPanelProjectSettings: () => ({ mutateAsync: state.updateSettings, isPending: false }),
  useRotateWeldPanelToken: () => ({ mutateAsync: state.rotate, isPending: false }),
  useDeleteWeldPanelProject: () => ({ mutateAsync: state.remove, isPending: false }),
}));

vi.mock('@/hooks/queries/use-weldpanel-collab-queries', () => ({
  useWeldPanelDomains: () => state.domains,
  useCreateWeldPanelDomain: () => ({ mutateAsync: state.createDomain, isPending: false }),
  useRefreshWeldPanelDomain: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteWeldPanelDomain: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const tp = en.weldpanel.project;
const READ = 'panel_projects:read';

function show(project: PanelProjectDto = makeProject(), install: PanelInstallInfo = makeInstall({ token: project.token })) {
  state.project = project;
  state.install = install;
  return { user: userEvent.setup(), ...render(<WeldPanelProjectPage />) };
}

describe('WeldPanel project page', () => {
  beforeEach(() => {
    state.locale = 'en';
    state.perms = new Set([READ]);
    state.project = undefined;
    state.projects = [];
    resetCurrentProjectChoice();
    state.isLoading = false;
    state.error = null;
    state.install = undefined;
    for (const fn of [state.refetch, state.update, state.updateSettings, state.rotate, state.remove, state.push, state.toast.success, state.toast.error]) fn.mockReset();
    window.localStorage.clear();
  });

  it('makes the opened project the current one, and leaves a later switch alone', async () => {
    const other = makeProject({ id: 'wpp_2', name: 'Docs' });
    state.projects = [other, makeProject()];
    state.project = makeProject();
    state.install = makeInstall();
    function Current() {
      const { project, select } = useCurrentProject();
      return <button onClick={() => select('wpp_2')}>current: {project?.id}</button>;
    }
    const ui = () => (
      <>
        <Current />
        <WeldPanelProjectPage />
      </>
    );
    const { rerender } = render(ui());
    await userEvent.click(await screen.findByRole('button', { name: 'current: wpp_1' }));
    state.project = makeProject(); // a refetch
    rerender(ui());
    expect(screen.getByRole('button', { name: 'current: wpp_2' })).toBeTruthy();
  });

  describe('header', () => {
    it('shows the name, type, status and creation date', () => {
      show();
      expect(screen.getByRole('heading', { name: 'Marketing site' })).toBeTruthy();
      expect(screen.getByText(en.weldpanel.kinds.website)).toBeTruthy();
      expect(screen.getByText(en.weldpanel.statuses.active)).toBeTruthy();
      expect(screen.getByText(/^Created /)).toBeTruthy();
    });

    it('says when collection is paused', () => {
      show(makeProject({ status: 'paused' }));
      expect(screen.getByText(tp.pausedTitle)).toBeTruthy();
      expect(screen.getByText(tp.pausedDescription)).toBeTruthy();
    });

    it('remembers the project for the Overview', () => {
      show();
      expect(window.localStorage.getItem('weldpanel:last-project:ws_1')).toBe('wpp_1');
    });

    it('says when the project does not exist', () => {
      state.error = new ApiError('not found', 404);
      render(<WeldPanelProjectPage />);
      expect(screen.getByText(tp.notFound)).toBeTruthy();
      expect(screen.getByRole('link', { name: tp.back }).getAttribute('href')).toBe('/weldpanel/projects');
    });

    it('offers a retry when loading fails for another reason', async () => {
      state.error = new Error('network');
      render(<WeldPanelProjectPage />);
      expect(screen.getByText(tp.loadFailed)).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: en.weldpanel.retry }));
      expect(state.refetch).toHaveBeenCalledTimes(1);
    });

    it('shows the project skeleton while loading', () => {
      state.isLoading = true;
      const { container } = render(<WeldPanelProjectPage />);
      expect(container.querySelector('[data-slot="screen-skeleton"]')).not.toBeNull();
    });
  });

  describe('Install tab', () => {
    it('is the first tab, with the script snippet, the npm snippet and the token', () => {
      show();
      expect(screen.getByRole('tab', { name: tp.tabs.install }).getAttribute('data-state')).toBe('active');
      const install = makeInstall();
      expect(screen.getByText(install.scriptSnippet)).toBeTruthy();
      expect(screen.getByRole('region', { name: en.weldpanel.install.npmTitle }).textContent).toContain('@weldsuite/panel-sdk');
      expect(screen.getByRole('region', { name: en.weldpanel.install.tokenLabel }).textContent).toBe('wpk_abc123');
    });

    it('copies the snippet', async () => {
      const { user } = show();
      await user.click(screen.getByRole('button', { name: `Copy ${en.weldpanel.install.scriptTitle}` }));
      expect(await navigator.clipboard.readText()).toBe(makeInstall().scriptSnippet);
      expect(await screen.findByText(en.weldpanel.install.copied)).toBeTruthy();
    });

    it('shows the status while waiting, and when events arrive', () => {
      const { unmount } = show(makeProject(), makeInstall({ status: 'waiting' }));
      expect(screen.getByText(en.weldpanel.install.waiting)).toBeTruthy();
      unmount();
      show(makeProject(), makeInstall({ status: 'receiving', lastEventAt: '2026-10-27T08:30:00.000Z' }));
      expect(screen.getByText(en.weldpanel.install.receiving)).toBeTruthy();
      expect(screen.getByText(/^Last event /)).toBeTruthy();
    });

    it('never shows a snippet that still carries a rotated-away token', () => {
      show(makeProject({ token: 'wpk_new' }), makeInstall({ token: 'wpk_old' }));
      expect(screen.queryByText(/wpk_old/)).toBeNull();
    });
  });

  describe('without permission to change anything', () => {
    it('shows the general values with no controls', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.general }));
      expect(screen.getByText('example.com')).toBeTruthy();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button', { name: en.weldpanel.general.save })).toBeNull();
    });

    it('shows the privacy settings as values, with no controls', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      const tpv = en.weldpanel.privacy;
      expect(screen.getAllByText(tpv.on)).toHaveLength(2);
      expect(screen.getByText(tpv.consent.required.label)).toBeTruthy();
      expect(screen.getByText(tpv.masking.balanced.label)).toBeTruthy();
      expect(screen.getByText('/admin/*')).toBeTruthy();
      expect(screen.getByText(tpv.ipFiltersNone)).toBeTruthy();
      expect(screen.getByText('100% of consented sessions')).toBeTruthy();
      expect(screen.getByText(tpv.aiLabel)).toBeTruthy();
      expect(screen.getByText(tpv.readOnlyNote)).toBeTruthy();
      expect(screen.queryByRole('switch')).toBeNull();
      expect(screen.queryByRole('radio')).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('spinbutton')).toBeNull();
      expect(screen.queryByRole('button', { name: tpv.save })).toBeNull();
    });

    it('has no danger zone', () => {
      show();
      expect(screen.queryByRole('tab', { name: tp.tabs.danger })).toBeNull();
    });

    it('is not offered the danger zone with only panel_projects:update', () => {
      state.perms = new Set([READ, 'panel_projects:update']);
      show();
      expect(screen.queryByRole('tab', { name: tp.tabs.danger })).toBeNull();
    });
  });

  describe('General tab with panel_projects:update', () => {
    beforeEach(() => {
      state.perms = new Set([READ, 'panel_projects:update']);
    });

    it('saves only what changed', async () => {
      state.update.mockResolvedValue(makeProject({ name: 'Docs' }));
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.general }));

      const save = screen.getByRole('button', { name: en.weldpanel.general.save }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);

      const name = screen.getByLabelText(en.weldpanel.general.nameLabel);
      await user.clear(name);
      await user.type(name, 'Docs');
      expect(save.disabled).toBe(false);
      await user.click(save);

      await waitFor(() => expect(state.update).toHaveBeenCalledWith({ name: 'Docs' }));
      expect(state.toast.success).toHaveBeenCalledWith(en.weldpanel.general.saved);
    });

    it('explains that an empty domain list accepts any site, and edits the list', async () => {
      state.update.mockResolvedValue(makeProject());
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.general }));
      expect(screen.getByText(en.weldpanel.general.domainsHint)).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Remove example.com' }));
      await user.click(screen.getByRole('button', { name: en.weldpanel.general.save }));
      await waitFor(() => expect(state.update).toHaveBeenCalledWith({ allowedDomains: [] }));
    });

    it('tells the user when saving fails', async () => {
      state.update.mockRejectedValue(new Error('nope'));
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.general }));
      await user.type(screen.getByLabelText(en.weldpanel.general.nameLabel), '!');
      await user.click(screen.getByRole('button', { name: en.weldpanel.general.save }));
      await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(en.weldpanel.general.saveFailed));
    });
  });

  describe('Privacy tab with panel_projects:manage', () => {
    beforeEach(() => {
      state.perms = new Set([READ, 'panel_projects:manage']);
    });

    it('shows the controls and explains consent and masking', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      const tpv = en.weldpanel.privacy;
      expect(screen.getByRole('switch', { name: tpv.autocaptureLabel }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByText(tpv.consent.required.description)).toBeTruthy();
      expect(screen.getByText(tpv.maskingDescription)).toBeTruthy();
      expect(screen.getByRole('switch', { name: tpv.aiLabel }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByText(tpv.aiDescription)).toBeTruthy();
      expect((screen.getByLabelText(tpv.recordingRateLabel) as HTMLInputElement).value).toBe('100');
      expect(screen.getByText(tpv.recordingRateDescription)).toBeTruthy();
      expect(screen.getByPlaceholderText(tpv.ipFiltersPlaceholder)).toBeTruthy();
      expect(screen.getByRole('radio', { name: new RegExp(tpv.consent.required.label) }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByRole('radio', { name: new RegExp(tpv.masking.balanced.label) }).getAttribute('aria-checked')).toBe('true');
    });

    it('saves the settings that changed', async () => {
      state.updateSettings.mockResolvedValue(makeProject());
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      const tpv = en.weldpanel.privacy;

      await user.click(screen.getByRole('switch', { name: tpv.autocaptureLabel }));
      await user.click(screen.getByRole('radio', { name: new RegExp(tpv.consent.none.label) }));
      await user.click(screen.getByRole('radio', { name: new RegExp(tpv.masking.strict.label) }));
      await user.click(screen.getByRole('button', { name: tpv.save }));

      await waitFor(() => expect(state.updateSettings).toHaveBeenCalledTimes(1));
      expect(state.updateSettings).toHaveBeenCalledWith({
        settings: { autocapture: false, consentMode: 'none', maskingLevel: 'strict' },
      });
      expect(state.toast.success).toHaveBeenCalledWith(tpv.saved);
    });

    it('refuses an excluded pattern that does not start with a slash', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      await user.type(screen.getByPlaceholderText(en.weldpanel.privacy.excludedPlaceholder), 'admin{Enter}');
      expect(await screen.findByText(en.weldpanel.validation.patternInvalid)).toBeTruthy();
    });

    it('adds and removes excluded patterns', async () => {
      state.updateSettings.mockResolvedValue(makeProject());
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      await user.type(screen.getByPlaceholderText(en.weldpanel.privacy.excludedPlaceholder), '/checkout/*{Enter}');
      await user.click(screen.getByRole('button', { name: 'Remove /admin/*' }));
      await user.click(screen.getByRole('button', { name: en.weldpanel.privacy.save }));
      await waitFor(() => expect(state.updateSettings).toHaveBeenCalledWith({ settings: { excludedUrls: ['/checkout/*'] } }));
    });
  });

  describe('Privacy tab, recordings and IP filters', () => {
    beforeEach(() => {
      state.perms = new Set([READ, 'panel_projects:manage']);
    });

    it('saves the sample rate as a share, the AI switch and the IP filters', async () => {
      state.updateSettings.mockResolvedValue(makeProject());
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      const tpv = en.weldpanel.privacy;

      const rate = screen.getByLabelText(tpv.recordingRateLabel);
      await user.clear(rate);
      await user.type(rate, '25');
      await user.click(screen.getByRole('switch', { name: tpv.aiLabel }));
      await user.type(screen.getByPlaceholderText(tpv.ipFiltersPlaceholder), '203.0.113.0/24{Enter}');
      await user.click(screen.getByRole('button', { name: tpv.save }));

      await waitFor(() =>
        expect(state.updateSettings).toHaveBeenCalledWith({
          settings: { recordingSampleRate: 0.25, aiEnabled: false, ipFilters: ['203.0.113.0/24'] },
        }),
      );
    });

    it('splits several IP filters pasted with commas or spaces, not at the letter s', async () => {
      state.updateSettings.mockResolvedValue(makeProject());
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      await user.type(screen.getByPlaceholderText(en.weldpanel.privacy.ipFiltersPlaceholder), '203.0.113.0/24, 198.51.100.7 192.0.2.1{Enter}');
      await user.click(screen.getByRole('button', { name: en.weldpanel.privacy.save }));
      await waitFor(() =>
        expect(state.updateSettings).toHaveBeenCalledWith(
          expect.objectContaining({ settings: expect.objectContaining({ ipFilters: ['203.0.113.0/24', '198.51.100.7', '192.0.2.1'] }) }),
        ),
      );
    });

    it('refuses an IP filter that is not an address or range', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      await user.type(screen.getByPlaceholderText(en.weldpanel.privacy.ipFiltersPlaceholder), 'office{Enter}');
      expect(await screen.findByText(en.weldpanel.validation.ipInvalid)).toBeTruthy();
    });

    it('refuses a sample rate above 100 and does not save', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      const rate = screen.getByLabelText(en.weldpanel.privacy.recordingRateLabel);
      await user.clear(rate);
      await user.type(rate, '150');
      await user.click(screen.getByRole('button', { name: en.weldpanel.privacy.save }));
      expect(await screen.findByText(en.weldpanel.validation.sampleRateInvalid)).toBeTruthy();
      expect(state.updateSettings).not.toHaveBeenCalled();
    });

    it('points the AI-off hint at the control it names', () => {
      for (const lang of [en, nl]) {
        expect(lang.weldpanel.observe.session.summary.aiDisabled).toContain(lang.weldpanel.privacy.aiLabel);
        expect(lang.weldpanel.observe.session.summary.aiDisabled).toContain(lang.weldpanel.project.tabs.privacy);
      }
    });
  });

  describe('Install tab, own domain and proxy', () => {
    const td = en.weldpanel.collab.domains;
    beforeEach(() => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      state.domains = { data: [], isLoading: false, error: null, refetch: vi.fn() };
      state.createDomain.mockReset();
    });

    it('says custom domains are not available yet where the API answers 503', () => {
      state.domains = { data: [], isLoading: false, error: new ApiError('Unavailable', 503), refetch: vi.fn() };
      show();
      expect(screen.getByText(td.unavailable)).toBeTruthy();
    });

    it('lists the DNS records of a pending domain, and the snippet of an active one', async () => {
      state.domains = {
        data: [
          {
            id: 'pncd_1',
            projectId: 'wpp_1',
            hostname: 'stats.acme.test',
            status: 'pending',
            sslStatus: 'pending_validation',
            records: [{ type: 'CNAME', name: 'stats.acme.test', value: 'collect.weldsuite.org', purpose: 'routing' }],
            lastError: null,
            lastCheckedAt: null,
            scriptUrl: null,
            snippet: null,
            createdAt: '2026-11-01T00:00:00Z',
          },
          {
            id: 'pncd_2',
            projectId: 'wpp_1',
            hostname: 'pnl.acme.test',
            status: 'active',
            sslStatus: 'active',
            records: [],
            lastError: null,
            lastCheckedAt: null,
            scriptUrl: 'https://pnl.acme.test/s.js',
            snippet: '<script async src="https://pnl.acme.test/s.js"></script>',
            createdAt: '2026-11-01T00:00:00Z',
          },
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      };
      const { user } = show();
      expect(screen.getByText(td.statuses.pending)).toBeTruthy();
      await user.click(screen.getAllByRole('button', { name: 'View' })[0]!);
      expect(screen.getByText('collect.weldsuite.org')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: en.common.actions.back }));
      await user.click(screen.getAllByRole('button', { name: 'View' })[1]!);
      expect(screen.getByRole('region', { name: td.snippetTitle.replace('{hostname}', 'pnl.acme.test') }).textContent).toContain('https://pnl.acme.test/s.js');
    });

    it('adds a domain and refuses something that is not a host name', async () => {
      state.createDomain.mockResolvedValue({});
      const { user } = show();
      await user.click(screen.getAllByRole('button', { name: td.add })[0]!);
      const dialog = await screen.findByRole('dialog');
      const input = within(dialog).getByLabelText(td.hostnameLabel);
      await user.type(input, 'not a host');
      await user.click(within(dialog).getByRole('button', { name: td.add }));
      expect(screen.getByText(td.invalid)).toBeTruthy();
      expect(state.createDomain).not.toHaveBeenCalled();
      await user.clear(input);
      await user.type(input, 'Stats.Acme.test');
      await user.click(within(dialog).getByRole('button', { name: td.add }));
      await waitFor(() => expect(state.createDomain).toHaveBeenCalledWith('stats.acme.test'));
    });

    it('hides custom domains from people who cannot manage projects', () => {
      state.perms = new Set([READ]);
      show();
      expect(screen.queryByText(td.title)).toBeNull();
    });

    it('builds the proxy recipe and the snippet for the path typed', async () => {
      const { user } = show();
      const path = screen.getByLabelText(en.weldpanel.collab.proxy.pathLabel);
      await user.clear(path);
      await user.type(path, 'stats/');
      const recipe = screen.getByRole('region', { name: `${en.weldpanel.collab.proxy.recipeTitle} · Next.js` }).textContent ?? '';
      expect(recipe).toContain("source: '/stats/:path*', destination: 'https://pnl.weldsuite.org/:path*'");
      expect(screen.getByRole('region', { name: en.weldpanel.collab.proxy.snippetTitle }).textContent).toContain('src="/stats/s.js"');
    });

    it('shows the React Native install with the project token', () => {
      show();
      expect(screen.getByRole('region', { name: en.weldpanel.collab.reactNative.initTitle }).textContent).toContain("token: 'wpk_abc123'");
    });
  });

  describe('Install tab, server usage', () => {
    it('shows the SDK and HTTP forms the collector accepts, built from the collector URL', () => {
      show();
      const sdk = screen.getByRole('region', { name: en.weldpanel.observe.install.serverTitle }).textContent ?? '';
      expect(sdk).toContain('createPanelServer({');
      expect(sdk).toContain("collectorUrl: 'https://pnl.weldsuite.org'");
      expect(sdk).toContain('panel.track({ name:');
      expect(sdk).not.toContain('createServerClient');
      const http = screen.getByRole('region', { name: en.weldpanel.observe.install.httpTitle }).textContent ?? '';
      expect(http).toContain('curl -X POST https://pnl.weldsuite.org/v1/track');
      expect(http).toContain('"lib":"server"');
      expect(http).toContain('"event_id"');
      expect(http).toContain('"distinct_id":"user_123"');
    });
  });

  describe('Danger zone', () => {
    it('lets a manager pause collection after a confirm', async () => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      state.updateSettings.mockResolvedValue(makeProject({ status: 'paused' }));
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      const td = en.weldpanel.danger;

      expect(screen.queryByRole('button', { name: td.delete.button })).toBeNull();
      await user.click(screen.getByRole('button', { name: td.pause.button }));
      expect(state.updateSettings).not.toHaveBeenCalled();
      await user.click(await screen.findByRole('button', { name: td.pause.confirm }));
      await waitFor(() => expect(state.updateSettings).toHaveBeenCalledWith({ status: 'paused' }));
      expect(state.toast.success).toHaveBeenCalledWith(td.pause.done);
    });

    it('resumes a paused project without asking', async () => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      state.updateSettings.mockResolvedValue(makeProject());
      const { user } = show(makeProject({ status: 'paused' }));
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      await user.click(screen.getByRole('button', { name: en.weldpanel.danger.resume.button }));
      await waitFor(() => expect(state.updateSettings).toHaveBeenCalledWith({ status: 'active' }));
    });

    it('warns that the old snippet stops working before it rotates the token', async () => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      state.rotate.mockResolvedValue(makeProject({ token: 'wpk_new' }));
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      const td = en.weldpanel.danger;

      await user.click(screen.getByRole('button', { name: td.rotate.button }));
      const dialog = await screen.findByRole('dialog', { name: td.rotate.confirmTitle });
      expect(within(dialog).getByText(/stops working at once/)).toBeTruthy();
      expect(state.rotate).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: td.rotate.confirm }));
      await waitFor(() => expect(state.rotate).toHaveBeenCalledTimes(1));
      expect(state.toast.success).toHaveBeenCalledWith(td.rotate.done);
    });

    it('does not rotate when the confirm is cancelled', async () => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      await user.click(screen.getByRole('button', { name: en.weldpanel.danger.rotate.button }));
      await user.click(await screen.findByRole('button', { name: en.weldpanel.danger.cancel }));
      expect(state.rotate).not.toHaveBeenCalled();
    });

    it('asks for the project name before it deletes', async () => {
      state.perms = new Set([READ, 'panel_projects:delete']);
      state.remove.mockResolvedValue(undefined);
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      const td = en.weldpanel.danger;

      // Without manage there is nothing to pause or rotate.
      expect(screen.queryByRole('button', { name: td.pause.button })).toBeNull();
      expect(screen.queryByRole('button', { name: td.rotate.button })).toBeNull();

      await user.click(screen.getByRole('button', { name: td.delete.button }));
      const confirm = (await screen.findByRole('button', { name: td.delete.confirm })) as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);

      const input = screen.getByLabelText('Type Marketing site to confirm');
      await user.type(input, 'Marketing');
      expect(confirm.disabled).toBe(true);
      await user.type(input, ' site');
      expect(confirm.disabled).toBe(false);

      await user.click(confirm);
      await waitFor(() => expect(state.remove).toHaveBeenCalledWith('wpp_1'));
      expect(state.push).toHaveBeenCalledWith('/weldpanel/projects');
      expect(state.toast.success).toHaveBeenCalledWith(td.delete.done);
    });

    it('keeps the project and says so when deleting fails', async () => {
      state.perms = new Set([READ, 'panel_projects:delete']);
      state.remove.mockRejectedValue(new Error('nope'));
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.danger }));
      await user.click(screen.getByRole('button', { name: en.weldpanel.danger.delete.button }));
      await user.type(await screen.findByLabelText('Type Marketing site to confirm'), 'Marketing site');
      await user.click(screen.getByRole('button', { name: en.weldpanel.danger.delete.confirm }));
      await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(en.weldpanel.danger.delete.failed));
      expect(state.push).not.toHaveBeenCalled();
    });
  });

  describe('on an edition without the analytics store (panel-analytics)', () => {
    beforeEach(() => {
      state.perms = new Set([READ, 'panel_projects:manage']);
      setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'panel'], unavailableFeatures: ['panel-analytics'] });
    });
    afterEach(() => setRuntimeConfig(null));

    it('offers no server keys and no server-side snippets', () => {
      show();
      expect(screen.queryByRole('tab', { name: en.weldpanel.observe.keys.title })).toBeNull();
      expect(screen.queryByText(en.weldpanel.observe.install.serverTitle)).toBeNull();
      expect(screen.getByText(en.weldpanel.install.scriptTitle)).toBeTruthy();
    });

    it('leaves out the recording settings and their AI summaries', async () => {
      const { user } = show();
      await user.click(screen.getByRole('tab', { name: tp.tabs.privacy }));
      expect(screen.queryByLabelText(en.weldpanel.privacy.recordingRateLabel)).toBeNull();
      expect(screen.queryByRole('switch', { name: en.weldpanel.privacy.aiLabel })).toBeNull();
      expect(screen.getByRole('switch', { name: en.weldpanel.privacy.autocaptureLabel })).toBeTruthy();
    });
  });

  it('renders in Dutch', async () => {
    state.locale = 'nl';
    state.perms = new Set([READ, 'panel_projects:manage', 'panel_projects:delete']);
    const { user } = show();
    const dutch = nl.weldpanel;
    expect(screen.getByRole('tab', { name: dutch.project.tabs.install })).toBeTruthy();
    expect(screen.getByRole('tab', { name: dutch.project.tabs.privacy })).toBeTruthy();
    expect(screen.getByText(dutch.install.scriptTitle)).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: dutch.project.tabs.privacy }));
    expect(screen.getByText(dutch.privacy.consent.required.label)).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: dutch.project.tabs.danger }));
    expect(screen.getByRole('button', { name: dutch.danger.rotate.button })).toBeTruthy();
  });
});

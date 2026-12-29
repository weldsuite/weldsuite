import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelBotVisit, PanelBotsSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { resetCurrentProjectChoice } from '../lib/use-current-project';
import { makeProject } from '../test-fixtures';
import BotsPage from './page';

const state = vi.hoisted(() => ({
  perms: new Set<string>(),
  botFilter: true,
  query: {} as Record<string, unknown>,
  marks: {} as Record<string, unknown>,
  specs: [] as unknown[],
  mark: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/components/object-panel', () => ({ useObjectPanelNavigationReporter: () => () => undefined }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({
  useWeldPanelProjects: () => {
    const project = makeProject({ id: 'wpp_1' });
    return { data: [{ ...project, settings: { ...project.settings, botFilter: state.botFilter } }], isLoading: false, isError: false, refetch: vi.fn() };
  },
  useWeldPanelBots: (spec: PanelBotsSpec) => {
    state.specs.push(spec);
    return state.query;
  },
  useWeldPanelBotMarks: () => state.marks,
  useSetWeldPanelBotMark: () => ({ mutateAsync: state.mark, isPending: false }),
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const tb = en.weldpanel.observe.bots;

function makeVisit(overrides: Partial<PanelBotVisit> = {}): PanelBotVisit {
  return {
    id: 'v_1',
    sessionId: null,
    visitorId: 'v_1',
    userId: null,
    lasting: false,
    reason: 'crawler',
    botName: 'Googlebot',
    host: 'example.com',
    entryPath: '/pricing',
    country: 'US',
    deviceType: 'desktop',
    browser: 'Chrome',
    os: 'Linux',
    events: 3,
    pageviews: 1,
    startedAt: '2026-12-26T10:00:00.000Z',
    lastSeenAt: '2026-12-26T10:01:00.000Z',
    ...overrides,
  };
}

const answer = (visits: PanelBotVisit[]) => ({
  data: { visits, reasons: [{ reason: 'crawler', visits: 12, events: 36 }, { reason: 'manual', visits: 1, events: 9 }] },
  error: null,
  isLoading: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
});

describe('Bots', () => {
  beforeEach(() => {
    state.perms = new Set(['panel_people:read', 'panel_reports:read', 'panel_projects:manage']);
    state.botFilter = true;
    state.query = answer([makeVisit(), makeVisit({ id: 's_2', visitorId: 'a_4f2a9c', reason: 'manual', botName: null, lasting: true })]);
    state.marks = { data: [], isError: false, refetch: vi.fn() };
    state.specs = [];
    state.mark.mockReset().mockResolvedValue([]);
    state.toast.success.mockReset();
    state.toast.error.mockReset();
    window.localStorage.clear();
    resetCurrentProjectChoice();
  });

  it.each(['panel_people:read', 'panel_reports:read'])('asks for nothing without %s', (missing) => {
    state.perms.delete(missing);
    render(<BotsPage />);
    expect(screen.getByText(en.weldpanel.observe.common.noPermission)).toBeInTheDocument();
    expect(state.specs).toHaveLength(0);
  });

  it('lists the visits with who came and why it is a bot', () => {
    render(<BotsPage />);
    expect(screen.getByText('Googlebot')).toBeInTheDocument();
    expect(screen.getByText(tb.reasons.crawler)).toBeInTheDocument();
    expect(screen.getAllByText('example.com/pricing')).toHaveLength(2);
    // The row's reason, besides the button of the same name.
    expect(screen.getAllByText(tb.reasons.manual)).toHaveLength(2);
    expect(screen.getByText(tb.note)).toBeInTheDocument();
  });

  it('narrows to one reason, each with its count', async () => {
    const user = userEvent.setup();
    render(<BotsPage />);
    await user.click(screen.getByRole('combobox', { name: tb.chooseReason }));
    await user.click(await screen.findByRole('option', { name: `${tb.reasons.crawler} (12)` }));
    expect(state.specs.at(-1)).toMatchObject({ kind: 'bots', projectId: 'wpp_1', reason: 'crawler' });
  });

  it('says a visit is not a bot, and that it holds only today for an id that changes', async () => {
    const user = userEvent.setup();
    render(<BotsPage />);
    const notABot = async (row: number) => {
      await user.click(screen.getAllByRole('button', { name: /actions|menu/i })[row]!);
      await user.click(await screen.findByRole('menuitem', { name: tb.notABot }));
    };
    await notABot(0);
    expect(state.mark).toHaveBeenLastCalledWith({ visitorId: 'v_1', mark: 'not_bot' });
    expect(state.toast.success).toHaveBeenLastCalledWith(tb.markedNotBotToday);
    await notABot(1);
    expect(state.mark).toHaveBeenLastCalledWith({ visitorId: 'a_4f2a9c', mark: 'not_bot' });
    expect(state.toast.success).toHaveBeenLastCalledWith(tb.markedNotBot);
  });

  it('lists the marks and takes one back', async () => {
    state.marks = { data: [{ id: 'a_1', bot: true, at: '2026-12-26T10:00:00.000Z' }, { id: 'a_2', bot: false, at: '2026-12-25T10:00:00.000Z' }], isError: false, refetch: vi.fn() };
    const user = userEvent.setup();
    render(<BotsPage />);
    await user.click(screen.getByRole('button', { name: tb.marks.title }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText(tb.marks.notBot)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: tb.marks.undoLabel.replace('{id}', 'a_1') }));
    expect(state.mark).toHaveBeenCalledWith({ visitorId: 'a_1', mark: null });
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(tb.markRemoved));
  });

  it('says that the project is full of marks', async () => {
    state.mark.mockReset().mockRejectedValue(new ApiError('Full', 400, {}));
    const user = userEvent.setup();
    render(<BotsPage />);
    await user.click(screen.getAllByRole('button', { name: /actions|menu/i })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: tb.notABot }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tb.marksFull));
  });

  it('says why the marks are missing', async () => {
    state.marks = { data: undefined, isError: true, refetch: vi.fn() };
    const user = userEvent.setup();
    render(<BotsPage />);
    await user.click(screen.getByRole('button', { name: tb.marks.title }));
    expect(await screen.findByRole('alert')).toHaveTextContent(tb.marks.loadFailed);
    await user.click(screen.getByRole('button', { name: en.weldpanel.retry }));
    expect(state.marks.refetch).toHaveBeenCalled();
  });

  it('offers no marking without the permission to manage the project', () => {
    state.perms.delete('panel_projects:manage');
    render(<BotsPage />);
    expect(screen.queryByRole('button', { name: tb.marks.title })).toBeNull();
    expect(screen.queryByRole('button', { name: /actions|menu/i })).toBeNull();
  });

  it('says when the filter is off, and when there is nothing', () => {
    state.botFilter = false;
    state.query = answer([]);
    render(<BotsPage />);
    expect(screen.getByRole('status')).toHaveTextContent(tb.offNote);
    expect(screen.getByRole('link', { name: tb.offAction })).toHaveAttribute('href', '/weldpanel/projects/wpp_1');
    expect(screen.getByText(tb.emptyTitle)).toBeInTheDocument();
  });
});

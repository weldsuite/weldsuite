/** Who made something in WeldPanel shows with their member avatar, as everywhere in the platform. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnnotationsListDialog } from './annotation-dialogs';
import { CommentsPanel } from './comments-panel';
import { DeliveryChannelsFields } from './delivery-channels-fields';
import { ReportSidePanel } from './report-side-panel';
import { makeReport } from '../analytics-fixtures';
import { channelsDraft } from '../lib/channels';

const state = vi.hoisted(() => ({
  members: [{ userId: 'user_2', name: 'Sam de Boer', email: 'sam@acme.test', picture: 'https://cdn.test/sam.png' }],
  comments: [] as unknown[],
  annotations: [] as unknown[],
  versions: [] as unknown[],
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => false }));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => ({ isInstalled: false, isLoading: false }) }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ useChannels: () => ({ data: undefined }) }));
vi.mock('@/components/member-avatar', () => ({
  MemberAvatar: ({ userId, name, picture }: { userId: string; name?: string; picture?: string }) => (
    <span data-testid="member-avatar" data-user={userId} data-name={name} data-picture={picture} />
  ),
}));
vi.mock('./use-members', () => ({
  useMembers: () => ({
    members: state.members,
    isLoading: false,
    me: 'user_1',
    nameOf: () => 'Sam de Boer',
    memberOf: (id: string) => state.members.find((m) => m.userId === id),
  }),
}));
vi.mock('@/hooks/queries/use-weldpanel-collab-queries', async (importOriginal) => {
  const idle = () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false });
  const list = (data: unknown) => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
  return {
    ...(await importOriginal<typeof import('@/hooks/queries/use-weldpanel-collab-queries')>()),
    useWeldPanelComments: () => list(state.comments),
    useCreateWeldPanelComment: idle,
    useUpdateWeldPanelComment: idle,
    useDeleteWeldPanelComment: idle,
    useWeldPanelAnnotations: () => list(state.annotations),
    useCreateWeldPanelAnnotation: idle,
    useUpdateWeldPanelAnnotation: idle,
    useDeleteWeldPanelAnnotation: idle,
    useWeldPanelReportVersions: () => list(state.versions),
    useRestoreWeldPanelReportVersion: idle,
  };
});

Element.prototype.scrollIntoView ??= () => undefined;

const at = '2026-11-01T10:00:00Z';

function expectSam() {
  const avatar = screen.getByTestId('member-avatar');
  expect(avatar).toHaveAttribute('data-user', 'user_2');
  expect(avatar).toHaveAttribute('data-name', 'Sam de Boer');
  expect(avatar).toHaveAttribute('data-picture', 'https://cdn.test/sam.png');
}

beforeEach(() => {
  state.comments = [];
  state.annotations = [];
  state.versions = [];
});

describe('member avatars in WeldPanel', () => {
  it("shows a comment's author", () => {
    state.comments = [{ id: 'pncm_1', targetType: 'report', targetId: 'wpr_1', body: 'Hi', authorUserId: 'user_2', edited: false, createdAt: at, updatedAt: at }];
    render(<CommentsPanel target={{ targetType: 'report', targetId: 'wpr_1' }} />);
    expectSam();
  });

  it('shows who added an annotation', () => {
    state.annotations = [{ id: 'pnan_1', projectId: 'wpp_1', reportId: null, label: 'Launch', description: null, occurredAt: at, createdByUserId: 'user_2', createdAt: at, updatedAt: at }];
    render(<AnnotationsListDialog open onOpenChange={vi.fn()} projectId="wpp_1" />);
    expectSam();
  });

  it('shows who saved a report version', () => {
    state.versions = [{ id: 'pnrv_1', reportId: 'wpr_1', version: 1, name: 'Signups', createdByUserId: 'user_2', createdAt: at }];
    render(<ReportSidePanel report={makeReport()} open onOpenChange={vi.fn()} tab="history" />);
    expectSam();
  });

  it('shows the members to email', async () => {
    render(<DeliveryChannelsFields value={{ ...channelsDraft(), emailUserIds: ['user_2'] }} onChange={vi.fn()} />);
    expectSam();
    await userEvent.click(screen.getByRole('combobox'));
    expect(screen.getAllByTestId('member-avatar').length).toBeGreaterThan(1);
  });
});

/** Both compose surfaces set the reminder on the mail that went out, counted from when it goes out. */

import type { ReactNode, RefObject } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  send: vi.fn(),
  schedule: vi.fn(),
  followUpAfterSend: vi.fn(),
  discard: vi.fn(),
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, locale: 'en' }) }));
vi.mock('@/lib/router', () => ({
  useParams: () => ({ accountId: 'acc', labelSlug: 'inbox' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/weldmail',
  useRouter: () => ({ push: state.push }),
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ mailDrafts: {} }),
  useAppApiClient: () => ({ getClient: async () => ({}) }),
}));
vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailAccounts: () => ({ data: { data: [{ id: 'acc', email: 'me@acme.test', isDefault: true }] } }),
  useGenerateEmailDraft: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-mail-group-queries', () => ({ useMailGroups: () => ({ data: { data: [] } }) }));
vi.mock('@/hooks/queries/use-people-queries', () => ({ usePeopleByEmails: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-ai-credits-toast', () => ({ useAiCreditsToast: () => vi.fn() }));
vi.mock('../lib/api-client', () => ({
  mailApi: { messages: { send: state.send }, scheduled: { schedule: state.schedule } },
}));
vi.mock('../lib/use-follow-up-after-send', () => ({ useFollowUpAfterSend: () => state.followUpAfterSend }));
vi.mock('../lib/use-notify-send-error', () => ({
  useNotifySendError: () => (_result: unknown, message: string) => state.toast.error(message),
}));
vi.mock('../lib/use-draft-autosave', () => {
  const autosave = { schedule: vi.fn(), saveNow: vi.fn(), discard: state.discard };
  return { useDraftAutosave: () => autosave };
});

const SCHEDULED = vi.hoisted(() => new Date('2027-01-04T09:00:00.000Z'));

interface SurfaceProps {
  editorRef: RefObject<HTMLDivElement | null>;
  followUpDays: number | null;
  onFollowUpDaysChange: (days: number | null) => void;
  onScheduledTimeChange: (time: Date | null) => void;
  onSend: () => void;
}
// The form itself is not what is tested here: the choices are buttons.
vi.mock('./compose-surface', () => ({
  ComposeSurface: ({ editorRef, followUpDays, onFollowUpDaysChange, onScheduledTimeChange, onSend }: SurfaceProps) => (
    <div>
      <div ref={editorRef} />
      <output>{followUpDays ?? 'none'}</output>
      <button type="button" onClick={() => onFollowUpDaysChange(3)}>remind</button>
      <button type="button" onClick={() => onScheduledTimeChange(SCHEDULED)}>later</button>
      <button type="button" onClick={onSend}>send</button>
    </div>
  ),
}));

import { ComposeProvider, useComposeSafe } from '@/contexts/compose-context';
import ComposePage from '../[accountId]/[labelSlug]/compose/page';
import { FloatingComposePanel } from './floating-compose-panel';

const MAIL = { to: 'jan@acme.test', subject: 'Quote', body: '<p>Hello Jan</p>' };

/** Opens the mail; the page takes it over from the panel, so it stays on screen when the panel closes. */
function Compose({ children }: Readonly<{ children: ReactNode }>) {
  const compose = useComposeSafe();
  return (
    <>
      <button type="button" onClick={() => compose?.openCompose(MAIL)}>open</button>
      {compose && compose.composeSession > 0 && children}
    </>
  );
}

function open(surface: ReactNode) {
  render(
    <ComposeProvider>
      <Compose>{surface}</Compose>
    </ComposeProvider>,
  );
  fireEvent.click(screen.getByText('open'));
}

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByText(name));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  state.send.mockResolvedValue({ success: true, data: { messageId: 'msg_now' } });
  state.schedule.mockResolvedValue({ success: true, data: { messageId: 'msg_later' } });
});

describe.each([
  ['the floating panel', <FloatingComposePanel key="panel" />],
  ['the compose page', <ComposePage key="page" />],
])('%s', (_name, surface) => {
  it('sets the chosen reminder on the sent mail', async () => {
    open(surface);
    expect(screen.getByRole('status')).toHaveTextContent('none');
    await press('remind');
    expect(screen.getByRole('status')).toHaveTextContent('3');
    await press('send');
    await waitFor(() => expect(state.discard).toHaveBeenCalled());
    expect(state.followUpAfterSend).toHaveBeenCalledExactlyOnceWith('msg_now', 3);
  });

  it('counts from the scheduled time of a scheduled mail', async () => {
    open(surface);
    await press('remind');
    await press('later');
    await press('send');
    await waitFor(() => expect(state.discard).toHaveBeenCalled());
    expect(state.send).not.toHaveBeenCalled();
    expect(state.followUpAfterSend).toHaveBeenCalledExactlyOnceWith('msg_later', 3, SCHEDULED);
  });

  it('sets nothing when the mail did not go out', async () => {
    state.send.mockResolvedValue({ success: false, error: 'no' });
    open(surface);
    await press('remind');
    await press('send');
    await waitFor(() => expect(state.toast.error).toHaveBeenCalled());
    expect(state.followUpAfterSend).not.toHaveBeenCalled();
  });
});

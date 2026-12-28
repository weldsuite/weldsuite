/** Sequence and call pages: a missing record reads as missing, a failed request offers a retry. */
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ApiError } from '@weldsuite/api-client';

const env = vi.hoisted(() => ({ query: {} as Record<string, unknown> }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ id: 'seq_1', callId: 'call_1' }) }));
vi.mock('@/hooks/queries/use-sequences-queries', () => ({ useSequence: () => env.query }));
vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({
  useVoipCall: () => env.query,
  useVoipCallTranscription: () => ({ data: undefined }),
}));
vi.mock('@/app/weldconnect/workflows/[id]/settings/page', () => ({ WorkflowSettingsContent: () => <p>the record</p> }));
vi.mock('./sequences/[id]/components/sequence-wizard-nav', () => ({ SequenceWizardNav: () => null }));
vi.mock('./sequences/[id]/people/people-client', () => ({ SequencePeopleClient: () => <p>the record</p> }));
vi.mock('@/app/weldcall/[callId]/call-detail-client', () => ({ CallDetailClient: () => <p>the record</p> }));

vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));

import SequenceSettingsPage from './sequences/[id]/settings/page';
import SequencePeoplePage from './sequences/[id]/people/page';
import WeldCallDetailPage from '@/app/weldcall/[callId]/page';

const pages: [string, ComponentType][] = [
  ['the settings of a sequence', SequenceSettingsPage],
  ['the people of a sequence', SequencePeoplePage],
  ['a call', WeldCallDetailPage],
];
const failed = (status: number) => {
  env.query = { isLoading: false, error: new ApiError('x', status), refetch: vi.fn() };
};

const show = (Page: ComponentType) =>
  render(
    <I18nProvider initialLanguage="en">
      <Page />
    </I18nProvider>,
  );

beforeEach(() => {
  env.query = { data: { data: { id: 'seq_1', name: 'Welcome', status: 'draft' } }, isLoading: false, error: null };
});

describe.each(pages)('%s', (_name, Page) => {
  it('shows the record', () => {
    show(Page);
    expect(screen.getByText('the record')).toBeInTheDocument();
  });

  it('is missing when it does not exist', () => {
    failed(404);
    show(Page);
    expect(screen.getByText(/not found/i)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('can be read again when the request failed', async () => {
    failed(503);
    show(Page);
    expect(screen.queryByText(/not found/i)).toBeNull();
    await userEvent.click(screen.getByRole('button'));
    expect(env.query.refetch).toHaveBeenCalledOnce();
  });
});

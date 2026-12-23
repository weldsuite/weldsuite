import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const useFeedPreview = vi.fn();

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, language: 'en' }) }));
vi.mock('@/hooks/queries/use-automation-queries', () => ({
  useFeedPreview: (url: string, enabled: boolean) => useFeedPreview(url, enabled),
}));

import { TestRunDialog } from './test-run-dialog';

const strings = en.weldconnect.workflowEditorClient.testDialog;
const feedStrings = en.weldconnect.triggerConfigDialog.feed;
const url = 'https://status.example.com/history.rss';
const feedTrigger = { id: 't1', type: 'feed', config: { feedUrl: ` ${url} ` } };
const item = {
  itemId: 'notice-42',
  title: 'Version 1 of the API stops on 1 March',
  link: 'https://status.example.com/notices/42',
  text: 'Move to version 2.',
  author: null,
  publishedAt: '2026-12-21T11:06:41.000Z',
  updatedAt: null,
  categories: [],
};

const onRun = vi.fn();

function open(props: Partial<ComponentProps<typeof TestRunDialog>>) {
  render(
    <TestRunDialog open onOpenChange={vi.fn()} trigger={undefined} hasUnsavedChanges={false} isRunning={false} onRun={onRun} {...props} />,
  );
}

const run = () => screen.getByRole('button', { name: strings.run });

describe('TestRunDialog', () => {
  beforeEach(() => {
    onRun.mockClear();
    useFeedPreview.mockReset();
    useFeedPreview.mockReturnValue({ data: undefined, isFetching: false });
  });

  it('tests a feed workflow with the newest item, in the shape a real check sends', async () => {
    useFeedPreview.mockReturnValue({
      data: { data: { ok: true, title: 'Status', itemCount: 2, items: [item, { ...item, itemId: 'older', title: 'Older' }] } },
      isFetching: false,
    });
    open({ trigger: feedTrigger });

    expect(useFeedPreview).toHaveBeenCalledWith(url, true);
    expect(screen.getByText(item.title)).toBeInTheDocument();
    expect(screen.queryByText('Older')).not.toBeInTheDocument();

    await userEvent.click(run());
    expect(onRun).toHaveBeenCalledWith({
      triggerType: 'feed',
      testData: { ...item, change: 'new', feedTitle: 'Status', feedUrl: url },
    });
  });

  it('waits until the feed is read', () => {
    useFeedPreview.mockReturnValue({ data: undefined, isFetching: true });
    open({ trigger: feedTrigger });
    expect(screen.getByText(strings.feedItemLoading)).toBeInTheDocument();
    expect(run()).toBeDisabled();
  });

  it('says why there is no item, and still runs without one', async () => {
    useFeedPreview.mockReturnValue({ data: { data: { ok: false, error: 'not_a_feed' } }, isFetching: false });
    open({ trigger: feedTrigger });
    expect(screen.getByText(`${feedStrings.errors.not_a_feed} ${strings.feedItemNone}`)).toBeInTheDocument();

    await userEvent.click(run());
    expect(onRun).toHaveBeenCalledWith({ triggerType: 'feed', testData: {} });
  });

  it('reads no feed for another trigger', async () => {
    open({ trigger: { id: 't1', type: 'schedule' } });
    expect(useFeedPreview).toHaveBeenCalledWith('', false);
    expect(screen.queryByText(strings.feedItemTitle)).not.toBeInTheDocument();

    await userEvent.click(run());
    expect(onRun).toHaveBeenCalledWith({ triggerType: 'schedule', testData: {} });
  });

  it('sends the record an entity event would, with the tester as its e-mail address', async () => {
    open({
      trigger: { id: 't1', type: 'entity_event', entityType: 'lead', config: { eventType: 'created' } },
      recordFields: [
        { path: 'email', label: 'Email', sample: 'sample@example.com' },
        { path: 'address.city', label: 'City', sample: 'Utrecht' },
        { path: 'phone', label: 'Phone' },
      ],
      testerEmail: 'tester@example.com',
    });

    await userEvent.click(run());
    expect(onRun).toHaveBeenCalledWith({
      triggerType: 'entity_event',
      testData: {
        entityType: 'lead',
        entityId: 'test-record',
        action: 'created',
        data: { email: 'tester@example.com', address: { city: 'Utrecht' } },
      },
    });
  });

  it('does not run with a sample that is no JSON object', async () => {
    open({ trigger: { id: 't1', type: 'entity_event' } });
    await userEvent.clear(screen.getByLabelText(strings.jsonLabel));
    expect(screen.getByText(strings.jsonInvalid)).toBeInTheDocument();
    expect(run()).toBeDisabled();
  });
});

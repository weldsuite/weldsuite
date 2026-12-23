import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const answers: Record<string, unknown> = {};
const refetch = vi.fn();

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, language: 'en' }) }));
vi.mock('@/hooks/queries/use-automation-queries', () => ({
  useFeedPreview: (url: string, enabled: boolean) => ({
    data: enabled && answers[url] ? { data: answers[url] } : undefined,
    isFetching: false,
    isError: false,
    refetch,
  }),
  useWorkflowFeeds: () => ({
    data: {
      data: [
        { triggerId: 't1', url: 'https://down.example.com/feed', lastCheckedAt: '2026-12-23T10:00:00.000Z', lastSuccessAt: null, lastError: 'http_status:503' },
      ],
    },
  }),
}));

import { FeedTriggerFields } from './feed-trigger-fields';

const strings = en.weldconnect.triggerConfigDialog.feed;
const onChange = vi.fn();

function Harness({ feedUrl = '' }: Readonly<{ feedUrl?: string }>) {
  const [trigger, setTrigger] = useState<Record<string, unknown>>({ id: 't1', type: 'feed', feedUrl });
  return (
    <FeedTriggerFields
      workflowId="wf_1"
      trigger={trigger}
      onChange={(settings) => {
        onChange(settings);
        setTrigger((prev) => ({ ...prev, ...settings }));
      }}
    />
  );
}

const address = () => screen.getByLabelText(strings.urlLabel);
const check = () => screen.getByRole('button', { name: strings.check });

describe('FeedTriggerFields', () => {
  beforeEach(() => {
    onChange.mockClear();
    for (const key of Object.keys(answers)) delete answers[key];
  });

  it('only calls an address wrong once the field is left', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(address(), 'status.example.com');
    expect(screen.queryByText(strings.urlInvalid)).not.toBeInTheDocument();
    expect(check()).toBeDisabled();

    await user.tab();
    expect(screen.getByText(strings.urlInvalid)).toBeInTheDocument();
    expect(address()).toHaveAttribute('aria-invalid', 'true');
    expect(address()).toHaveAccessibleDescription(expect.stringContaining(strings.urlInvalid));
  });

  it('shows what is in a feed that was checked, until the address changes', async () => {
    answers['https://a.example.com/feed'] = {
      ok: true,
      title: 'Status $& page',
      itemCount: 18,
      items: [{ title: 'API v1 stops on 1 March' }],
    };
    const user = userEvent.setup();
    render(<Harness feedUrl="https://a.example.com/feed" />);

    expect(screen.queryByText(/API v1 stops/)).not.toBeInTheDocument();
    await user.click(check());
    expect(screen.getByText('Found "Status $& page". Items in the feed: 18.')).toBeInTheDocument();
    expect(screen.getByText('Newest: API v1 stops on 1 March')).toBeInTheDocument();

    await user.type(address(), '2');
    expect(screen.queryByText(/API v1 stops/)).not.toBeInTheDocument();
  });

  it('says why a feed could not be read', async () => {
    answers['https://a.example.com/'] = { ok: false, error: 'not_a_feed' };
    const user = userEvent.setup();
    render(<Harness feedUrl="https://a.example.com/" />);
    await user.click(check());
    expect(screen.getByText(strings.errors.not_a_feed)).toBeInTheDocument();
  });

  it('starts with new items only and can take changes too', async () => {
    const user = userEvent.setup();
    render(<Harness feedUrl="https://a.example.com/feed" />);
    expect(screen.getByRole('radio', { name: strings.itemsNew })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: strings.itemsAll }));
    expect(onChange).toHaveBeenLastCalledWith({ feedUrl: 'https://a.example.com/feed', feedItems: 'new_and_updated' });
  });

  it('shows how the last check of this address went', () => {
    render(<Harness feedUrl="https://down.example.com/feed" />);
    expect(screen.getByText(/The server answered with error 503\./)).toBeInTheDocument();
  });
});

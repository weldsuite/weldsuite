import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({ publish: vi.fn(), posts: {} as Record<string, object[]> }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/queries/use-social-queries', () => ({
  useSocialAccounts: () => ({ data: { data: [{ id: 'a', name: 'Acme' }] } }),
  useSocialPosts: ({ status }: { status: string }) => ({ data: { data: m.posts[status] ?? [] } }),
  usePublishSocialPost: () => ({ mutateAsync: m.publish, isPending: false }),
}));

import { PublishOutcomes } from './publish-outcomes';

const words = en.social.publishing;

describe('what became of the posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.publish.mockResolvedValue({});
    m.posts = {
      failed: [
        {
          id: 'spo_1',
          content: 'Half',
          platformContent: [
            { platform: 'facebook', accountId: 'a', status: 'published', publishedUrl: 'https://www.facebook.com/1' },
            { platform: 'instagram', accountId: 'b', status: 'failed', error: 'image_required' },
            { platform: 'linkedin', accountId: 'c', status: 'failed', error: 'Text is too long' },
          ],
          lastPublishError: 'image_required',
        },
        { id: 'spo_2', content: 'Planned by an agent', platformContent: null, lastPublishError: 'needs_release' },
      ],
    };
  });

  it('names what went wrong and links to what went out', () => {
    render(<PublishOutcomes onEdit={vi.fn()} />);
    expect(screen.getByRole('link', { name: words.viewPost }).getAttribute('href')).toBe('https://www.facebook.com/1');
    expect(screen.getByText(words.publishErrors.image_required)).toBeTruthy();
    // A network's own words stay as they are.
    expect(screen.getByText('Text is too long')).toBeTruthy();
    expect(screen.getByText(words.publishErrors.needs_release)).toBeTruthy();
    expect(screen.queryByText(words.recentlyPublished)).toBeNull();
  });

  it('has a failed post tried again', async () => {
    render(<PublishOutcomes onEdit={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: words.tryAgain }));
    expect(m.publish).toHaveBeenCalledWith('spo_1');
    // One that was never sent isn't tried again but published.
    await userEvent.click(screen.getByRole('button', { name: words.publishNow }));
    expect(m.publish).toHaveBeenCalledWith('spo_2');
  });
});

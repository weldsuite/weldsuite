import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { applyPatches } from './apply-patches';

const env = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('../components/publish-dialog', () => ({ PublishDialog: () => null }));
vi.mock('../editor/use-preview-bridge', () => ({ usePreviewBridge: () => ({ send: vi.fn(), url: null, state: 'idle' }) }));
vi.mock('@/components/app-assistant/composer', () => ({
  AssistantComposer: ({ onSubmit }: { onSubmit: (text: string) => void }) => (
    <button type="button" onClick={() => onSubmit('a bigger title')}>
      say
    </button>
  ),
}));
vi.mock('@/hooks/queries/use-online-store-queries', () => ({
  revisionConflict: () => null,
  useOnlineStoreSite: () => ({
    data: { data: { id: 's1', channelName: 'Shop', draft: { title: 'Old', sub: 'Keep' }, draftRevision: 3, previewHost: null } },
  }),
  useSaveDraft: () => ({ mutate: env.save, isPending: false }),
}));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  isCommerceAiAvailable: () => true,
  useStoreIdea: () => ({
    isPending: false,
    mutate: (_input: unknown, options: { onSuccess: (value: unknown) => void }) =>
      options.onSuccess({
        reply: 'Two changes.',
        revision: 3,
        changes: [
          { number: 1, title: 'Title', detail: 'New title', sectionId: null, template: null, patches: [{ op: 'replace', path: '/title', value: 'New' }] },
          { number: 2, title: 'Line', detail: 'No line', sectionId: null, template: null, patches: [{ op: 'remove', path: '/sub' }] },
        ],
      }),
  }),
}));

import { StoreWords } from './store-words';

describe('the online store in words', () => {
  it('applies patches to a copy and refuses one that does not fit', () => {
    const document = { sections: ['a', 'b'] };
    expect(applyPatches(document, [{ op: 'move', from: '/sections/1', path: '/sections/0' }])).toEqual({ sections: ['b', 'a'] });
    expect(document.sections).toEqual(['a', 'b']);
    expect(() => applyPatches(document, [{ op: 'remove', path: '/sections/5' }])).toThrow();
    expect(() => applyPatches(document, [{ op: 'add', path: '/__proto__/x', value: 1 }])).toThrow();
  });

  it('shows every change at once and makes the draft again without one that is taken out', async () => {
    render(<StoreWords siteId="s1" />);
    await userEvent.click(screen.getByRole('button', { name: 'say' }));
    expect(env.save).toHaveBeenLastCalledWith({ siteId: 's1', document: { title: 'New' }, revision: 3 }, expect.anything());
    await userEvent.click(screen.getAllByRole('button', { name: 'Take out' })[1]);
    expect(env.save).toHaveBeenLastCalledWith({ siteId: 's1', document: { title: 'New', sub: 'Keep' }, revision: 3 }, expect.anything());
  });
});

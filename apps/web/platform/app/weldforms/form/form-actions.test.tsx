import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  editor: {} as Record<string, unknown>,
  publish: { mutateAsync: vi.fn(), isPending: false },
  reopen: { mutateAsync: vi.fn(), isPending: false },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({
  usePublishForm: () => env.publish,
  useReopenForm: () => env.reopen,
}));
vi.mock('../lib/use-effective-theme', () => ({ useEffectiveTheme: () => ({ tokens: {} }) }));
vi.mock('./editor-context', () => ({ useFormEditor: () => env.editor }));
vi.mock('../components/preview-dialog', () => ({ PreviewDialog: () => null }));
vi.mock('../components/publish-issues-dialog', () => ({ PublishIssuesDialog: () => null }));

import { toast } from 'sonner';
import { FormActions } from './form-actions';

const ta = en.weldforms.actions;

function show(form: { status: string; hasUnpublishedChanges?: boolean }, canPublish = true) {
  env.editor = {
    form: { id: 'frm_1', hasUnpublishedChanges: false, permissions: { publish: canPublish }, ...form },
    draft: { themeId: null },
    definition: { blocks: [] },
    issues: [],
    canEdit: true,
    flush: vi.fn().mockResolvedValue(true),
    acceptRevision: vi.fn(),
  };
  render(<FormActions />);
}
const buttons = () => screen.getAllByRole('button').map((button) => button.textContent);

describe('FormActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.publish.isPending = false;
    env.publish.mutateAsync.mockResolvedValue({ data: { form: { revision: 2 } } });
    env.reopen.mutateAsync.mockResolvedValue({ data: { revision: 3 } });
  });

  it('publishes a draft', async () => {
    show({ status: 'draft' });
    fireEvent.click(screen.getByRole('button', { name: ta.publish }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(en.weldforms.publish.published));
    expect(env.publish.mutateAsync).toHaveBeenCalledWith('frm_1');
  });

  it('has no publish button when a published form has nothing new', () => {
    show({ status: 'published' });
    expect(buttons()).toEqual([ta.preview]);
  });

  it('offers to publish the changes of a published form', () => {
    show({ status: 'published', hasUnpublishedChanges: true });
    expect(buttons()).toEqual([ta.preview, ta.publishChanges]);
  });

  it('says it is publishing, and waits', () => {
    env.publish.isPending = true;
    show({ status: 'published' });
    expect(screen.getByRole('button', { name: ta.publishing })).toBeDisabled();
  });

  it('only reopens a closed form', async () => {
    show({ status: 'closed' });
    expect(buttons()).toEqual([ta.preview, ta.reopen]);
    fireEvent.click(screen.getByRole('button', { name: ta.reopen }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ta.reopened));
  });

  it('is disabled without permission to publish', () => {
    show({ status: 'draft' }, false);
    expect(screen.getByRole('button', { name: ta.publish })).toBeDisabled();
  });
});

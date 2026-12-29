import { expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const { update } = vi.hoisted(() => ({ update: vi.fn(async () => ({})) }));
vi.mock('@/hooks/queries/use-helpdesk-queries', () => ({
  useCreateCannedResponse: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCannedResponse: () => ({ mutateAsync: update, isPending: false }),
}));

import { SavedReplyEditor } from './saved-reply-editor';

it('saves an emptied category and shortcut', async () => {
  const user = userEvent.setup();
  const copy = en.helpdesk.savedReplyEditor;
  render(
    <I18nProvider initialLanguage="en">
      <SavedReplyEditor
        open
        onOpenChange={vi.fn()}
        editingItem={{ id: 'cr_1', name: 'Hi', content: 'Hello', category: 'Sales', scope: 'team', shortcut: 'hi' }}
      />
    </I18nProvider>,
  );
  await user.clear(screen.getByLabelText(copy.categoryLabel));
  await user.clear(screen.getByLabelText(copy.shortcutLabel));
  await user.click(screen.getByRole('button', { name: copy.update }));

  await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: 'cr_1', category: '', shortcut: '' })));
});

/** The header row of the document and presentation editors: the name, renamed in place, and what needs attention. */
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { DocHeader, MissingDoc } from '@/app/welddocs/doc/doc-chrome';
import { DeckHeader, MissingDeck } from '@/app/weldslides/deck/deck-chrome';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => <a href={to} {...rest}>{children}</a>,
}));

const editors = [
  { name: 'document', Header: DocHeader, Missing: MissingDoc, home: '/welddocs', untitled: 'Untitled document', app: 'WeldDocs' },
  { name: 'presentation', Header: DeckHeader, Missing: MissingDeck, home: '/weldslides', untitled: 'Untitled presentation', app: 'WeldSlides' },
];

describe.each(editors)('the header of a $name', ({ Header, Missing, home, untitled, app }) => {
  function show(props: Partial<Parameters<typeof Header>[0]> = {}) {
    const onRename = vi.fn();
    const view = render(<Header name="Plan" canRename onRename={onRename} status="saved" menus={<i>menus</i>} {...props}><b>share</b></Header>, {
      wrapper: ({ children }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>,
    });
    return { ...view, onRename, user: userEvent.setup(), field: screen.getByRole('textbox') };
  }

  it('is renamed in place: Enter keeps the name, Escape puts the old one back', async () => {
    const { user, field, onRename } = show();
    await user.clear(field);
    await user.type(field, 'Plan B{Enter}');
    await waitFor(() => expect(onRename).toHaveBeenCalledWith('Plan B'));
    onRename.mockClear();
    await user.click(field);
    await user.type(field, ' and more{Escape}');
    await waitFor(() => expect(field).not.toHaveFocus());
    expect(field).toHaveValue('Plan');
    expect(onRename).not.toHaveBeenCalled();
    await user.clear(field);
    await user.tab();
    expect(onRename).toHaveBeenCalledWith(untitled);
  });

  it('names the browser tab, and leads back', () => {
    const { unmount } = show({ name: ' ' });
    expect(document.title).toBe(`${untitled} · ${app} · WeldSuite`);
    expect(screen.getByRole('link')).toHaveAttribute('href', home);
    expect(screen.getByText('menus')).toBeInTheDocument();
    expect(screen.getByText('share')).toBeInTheDocument();
    unmount();
    expect(document.title).not.toContain(app);
  });

  it('only says how the changes are doing when that needs attention', () => {
    const { rerender } = show();
    const labels = { saved: null, saving: null, failed: 'Not saved', reconnecting: 'Reconnecting…', 'view-only': 'View only', 'offline-pending': /^Offline/ } as const;
    for (const [status, label] of Object.entries(labels)) {
      rerender(<Header name="Plan" canRename={false} onRename={vi.fn()} status={status as keyof typeof labels} />);
      if (label) expect(screen.getByText(label)).toBeInTheDocument();
      else expect(screen.queryByText(/Not saved|Reconnecting|Offline|View only/)).not.toBeInTheDocument();
    }
  });

  it('is replaced by a message and a way back when it cannot be opened', () => {
    render(<I18nProvider initialLanguage="en"><Missing message="It is gone" /></I18nProvider>);
    expect(screen.getByText('It is gone')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `Back to ${app}` })).toHaveAttribute('href', home);
  });
});

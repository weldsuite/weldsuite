import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DocHeader } from './doc-chrome';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => false }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: {
      welddocs: {
        home: { untitled: 'Untitled document', backHome: 'Back' },
      },
    },
  }),
}));

function renderHeader(name: string) {
  return render(<DocHeader name={name} canRename onRename={vi.fn()} status="saved" />);
}

describe('DocHeader', () => {
  beforeEach(() => {
    document.title = 'Before';
  });
  afterEach(() => {
    document.title = '';
  });

  it('takes the name and the way back of the app it is in', () => {
    const { unmount } = renderHeader('Budget plan');
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/welddocs');
    unmount();
    render(<DocHeader name="Agreement" canRename onRename={vi.fn()} status="saved" host={{ app: 'WeldSign', back: { to: '/weldsign/sgn_1', label: 'Back to the request' } }} />);
    expect(document.title).toBe('Agreement · WeldSign · WeldSuite');
    expect(screen.getByRole('link', { name: 'Back to the request' })).toHaveAttribute('href', '/weldsign/sgn_1');
  });

  it('names the tab after the document and renders an sr-only h1', () => {
    renderHeader('Budget plan');
    expect(document.title).toBe('Budget plan · WeldDocs · WeldSuite');
    const h1 = screen.getByRole('heading', { level: 1, name: 'Budget plan' });
    expect(h1).toHaveClass('sr-only');
  });

  it('falls back to "Untitled document" for a blank name', () => {
    renderHeader('   ');
    expect(document.title).toBe('Untitled document · WeldDocs · WeldSuite');
    expect(screen.getByRole('heading', { level: 1, name: 'Untitled document' })).toBeInTheDocument();
  });

  it('takes its name off the tab on unmount', () => {
    const { unmount } = renderHeader('Budget plan');
    unmount();
    expect(document.title).toBe('WeldSuite');
  });
});

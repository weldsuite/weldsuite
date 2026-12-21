/**
 * The composer's Knowledge button: suggested or searched help articles. Enter
 * puts an article's public link in the reply, ⌘/Ctrl+Enter or the row's icon
 * opens it, and without a public help center it points to the setup.
 */

import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskArticleSuggestion, DeskArticleSuggestions } from '@weldsuite/app-api-client/schemas/desk-knowledge';

interface SuggestionsResult {
  data: DeskArticleSuggestions | undefined;
  isLoading: boolean;
  isError: boolean;
}

const m = vi.hoisted(() => ({
  result: { data: undefined, isLoading: false, isError: false } as SuggestionsResult,
  calls: [] as { conversationId: string; q: string; enabled: boolean }[],
  push: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: strings, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: m.push }),
  // The app's Link navigates in the router; here it is a plain link that stays on the page.
  Link: ({ href, children, onClick, ...rest }: ComponentProps<'a'>) => (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        e.preventDefault();
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));
// The search goes out as typed: the debounce is the hook's own business.
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@/hooks/queries/use-desk-knowledge-queries', () => ({
  useDeskArticleSuggestions: (conversationId: string, q: string, enabled: boolean) => {
    m.calls.push({ conversationId, q, enabled });
    return m.result;
  },
}));

import { KnowledgeButton } from './knowledge-panel';

const k = en.helpdesk.knowledgeInbox;
const HELP = 'https://help.acme.com';

function article(overrides: Partial<DeskArticleSuggestion> = {}): DeskArticleSuggestion {
  return {
    id: 'dart_refunds',
    title: 'Refunds',
    slug: 'refunds',
    excerpt: null,
    visibility: 'public',
    locale: null,
    url: `${HELP}/articles/refunds`,
    ...overrides,
  };
}

const refunds = article({ excerpt: 'How refunds reach your account.', locale: 'en' });
const shipping = article({
  id: 'dart_shipping',
  title: 'Shipping times',
  slug: 'shipping',
  visibility: 'logged_in',
  url: `${HELP}/articles/shipping`,
});

function suggestions(articles: DeskArticleSuggestion[], helpCenterUrl: string | null = HELP, query = ''): SuggestionsResult {
  return { data: { helpCenterUrl, query, articles }, isLoading: false, isError: false };
}

function renderButton(onInsert = vi.fn()) {
  const view = render(<KnowledgeButton conversationId="dconv_1" onInsert={onInsert} />);
  return { ...view, onInsert };
}

function trigger() {
  return screen.getByTestId('desk-inbox-composer-knowledge');
}

function open() {
  fireEvent.click(trigger());
  return screen.getByPlaceholderText(k.searchPlaceholder);
}

function results() {
  return screen.getByTestId('desk-knowledge-results');
}

function highlighted() {
  return document.querySelector('[cmdk-item][aria-selected="true"]');
}

function row(title: string) {
  const item = screen.getByText(title).closest('[cmdk-item]');
  if (!(item instanceof HTMLElement)) throw new Error(`no row for ${title}`);
  return item;
}

function openIcon(title: string) {
  const icon = row(title).querySelector(`a[title="${k.openArticle}"]`);
  if (!(icon instanceof HTMLElement)) throw new Error(`no open icon for ${title}`);
  return icon;
}

beforeEach(() => {
  m.result = suggestions([refunds, shipping]);
  m.calls = [];
  m.push.mockReset();
  vi.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('KnowledgeButton', () => {
  it('asks for nothing until it is opened, then for the conversation’s suggestions', () => {
    renderButton();

    expect(trigger()).toHaveAccessibleName(k.button);
    expect(m.calls.at(-1)).toEqual({ conversationId: 'dconv_1', q: '', enabled: false });
    expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull();

    open();
    expect(m.calls.at(-1)).toEqual({ conversationId: 'dconv_1', q: '', enabled: true });
  });

  it('lists the suggestions with their audience, language and excerpt, the first highlighted', async () => {
    m.result = suggestions([
      refunds,
      shipping,
      article({ id: 'dart_vip', title: 'VIP returns', visibility: 'groups' }),
      article({ id: 'dart_beta', title: 'Beta features', visibility: 'partners' }),
    ]);
    renderButton();
    open();

    expect(within(results()).getByText(k.suggested)).toBeInTheDocument();
    expect(row('Refunds')).toHaveTextContent(`Refunds${k.visibility.public}en`);
    expect(row('Refunds')).toHaveTextContent('How refunds reach your account.');
    expect(row('Shipping times')).toHaveTextContent(`Shipping times${k.visibility.logged_in}`);
    expect(row('VIP returns')).toHaveTextContent(k.visibility.groups);
    // An audience the menu has no name for shows as the server sent it.
    expect(row('Beta features')).toHaveTextContent('partners');
    await waitFor(() => expect(highlighted()).toHaveTextContent('Refunds'));
  });

  it('searches as the agent types and heads the list as search results', () => {
    renderButton();
    const input = open();

    fireEvent.change(input, { target: { value: 'refund' } });

    expect(m.calls.at(-1)).toEqual({ conversationId: 'dconv_1', q: 'refund', enabled: true });
    expect(within(results()).getByText(k.results)).toBeInTheDocument();
  });

  it('says when nothing is suggested, and when a search finds nothing', () => {
    m.result = suggestions([]);
    renderButton();
    const input = open();

    expect(results()).toHaveTextContent(k.noSuggestions);

    fireEvent.change(input, { target: { value: 'warranty' } });
    expect(results()).toHaveTextContent(k.empty);
  });

  it('shows a spinner while the articles load', () => {
    m.result = { data: undefined, isLoading: true, isError: false };
    renderButton();
    open();

    expect(within(results()).getByRole('status')).toHaveTextContent(k.loading);
  });

  it('says when the articles could not be loaded', () => {
    m.result = { data: undefined, isLoading: false, isError: true };
    renderButton();
    open();

    expect(results()).toHaveTextContent(k.loadError);
    // Nothing loaded, so nothing is said about the help center either.
    expect(screen.queryByText(k.setUpHelpCenter)).toBeNull();
  });

  it('puts the highlighted article’s link in the reply on Enter, and closes', async () => {
    const { onInsert } = renderButton();
    const input = open();
    await waitFor(() => expect(highlighted()).toHaveTextContent('Refunds'));

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    await waitFor(() => expect(highlighted()).toHaveTextContent('Shipping times'));
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onInsert).toHaveBeenCalledWith(`Shipping times: ${HELP}/articles/shipping`);
    expect(window.open).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());
  });

  it('puts an article’s link in the reply when it is clicked', () => {
    const { onInsert } = renderButton();
    open();

    fireEvent.click(row('Refunds'));

    expect(onInsert).toHaveBeenCalledWith(`Refunds: ${HELP}/articles/refunds`);
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['⌘', { metaKey: true }],
  ])('opens the highlighted article on its help-center page with %s+Enter, and inserts nothing', async (_key, modifier) => {
    const { onInsert } = renderButton();
    const input = open();
    await waitFor(() => expect(highlighted()).toHaveTextContent('Refunds'));

    fireEvent.keyDown(input, { key: 'Enter', ...modifier });

    expect(window.open).toHaveBeenCalledWith(`${HELP}/articles/refunds`, '_blank', 'noopener,noreferrer');
    expect(onInsert).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());
  });

  it('does nothing on Ctrl+Enter with no article to open', () => {
    m.result = suggestions([]);
    const { onInsert } = renderButton();
    const input = open();

    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });

    expect(window.open).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    expect(onInsert).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(k.searchPlaceholder)).toBeInTheDocument();
  });

  it('describes Enter and ⌘/Ctrl+Enter to screen readers when articles have a public link', () => {
    renderButton();
    const input = open();

    const hintId = input.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    const hint = document.getElementById(hintId ?? '');
    expect(hint).toHaveTextContent(k.insertLink);
    expect(hint).toHaveTextContent(k.openArticle);
    expect(screen.queryByText(k.setUpHelpCenter)).toBeNull();
  });

  it('points to the help-center settings when there is no public help center', () => {
    m.result = suggestions([article({ url: null })], null);
    renderButton();
    const input = open();

    expect(input).not.toHaveAttribute('aria-describedby');
    expect(screen.getByText(k.noHelpCenter, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: k.setUpHelpCenter })).toHaveAttribute('href', '/settings/apps/welddesk/help-center');
  });

  it('opens an article with no public link in WeldDesk instead of inserting it', () => {
    m.result = suggestions([article({ url: null })], null);
    const { onInsert } = renderButton();
    open();

    fireEvent.click(row('Refunds'));

    expect(m.push).toHaveBeenCalledWith('/welddesk/help-center/articles/dart_refunds');
    expect(onInsert).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens an article with no public link in WeldDesk on Ctrl+Enter', async () => {
    m.result = suggestions([article({ url: null })], null);
    renderButton();
    const input = open();
    await waitFor(() => expect(highlighted()).toHaveTextContent('Refunds'));

    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });

    expect(m.push).toHaveBeenCalledWith('/welddesk/help-center/articles/dart_refunds');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens the article from the row’s icon on its help-center page, without inserting it', async () => {
    const { onInsert } = renderButton();
    open();
    const icon = openIcon('Refunds');
    // The test stays on the page; the link itself opens in a new tab.
    icon.addEventListener('click', (e) => e.preventDefault());

    expect(icon).toHaveAttribute('href', `${HELP}/articles/refunds`);
    expect(icon).toHaveAttribute('target', '_blank');
    expect(icon).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.pointerDown(icon);
    fireEvent.click(icon);

    expect(onInsert).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());
  });

  it('links the row’s icon to the article in WeldDesk when it has no public link', async () => {
    m.result = suggestions([article({ url: null })], null);
    const { onInsert } = renderButton();
    open();
    const icon = openIcon('Refunds');

    expect(icon).toHaveAttribute('href', '/welddesk/help-center/articles/dart_refunds');
    expect(icon).not.toHaveAttribute('target');
    fireEvent.pointerDown(icon);
    fireEvent.click(icon);

    expect(onInsert).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());
  });

  it('starts fresh, with no search, each time it is opened', async () => {
    renderButton();
    const input = open();
    fireEvent.change(input, { target: { value: 'refund' } });

    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());

    expect(open()).toHaveValue('');
    expect(m.calls.at(-1)).toEqual({ conversationId: 'dconv_1', q: '', enabled: true });
  });

  it('closes and forgets the search when the agent moves to another conversation', async () => {
    const { rerender, onInsert } = renderButton();
    const input = open();
    fireEvent.change(input, { target: { value: 'refund' } });

    rerender(<KnowledgeButton conversationId="dconv_2" onInsert={onInsert} />);

    await waitFor(() => expect(screen.queryByPlaceholderText(k.searchPlaceholder)).toBeNull());
    expect(m.calls.at(-1)).toEqual({ conversationId: 'dconv_2', q: '', enabled: false });
  });
});

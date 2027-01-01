import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const client = vi.hoisted(() => vi.fn((_props: { items: { lastUpdated: Date }[] }) => null));

vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('./knowledge-client', () => ({ KnowledgeClient: client }));
vi.mock('@/hooks/queries/use-helpdesk-queries', () => ({
  useAllArticles: () => ({
    data: { data: [{ id: 'a1', title: 'Hello', updatedAt: '2026-12-01T10:00:00.000Z' }] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

import KnowledgePage from './page';

it('gives the list a real date: the API sends updatedAt as text, which crashed the page', () => {
  render(<KnowledgePage />);
  expect(client.mock.calls[0]?.[0].items[0]?.lastUpdated).toEqual(new Date('2026-12-01T10:00:00.000Z'));
});

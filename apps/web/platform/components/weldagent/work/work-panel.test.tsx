import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useWork, WorkProvider } from './work-context';
import { WorkPanel } from './work-panel';

vi.mock('./work-item', async (original) => ({
  ...(await original<typeof import('./work-item')>()),
  useWorkItem: () => ({ status: 'ready', name: 'Findings' }),
}));
// The real editor names its page's trail the same way.
vi.mock('@/app/weldslides/deck/live-deck', () => ({
  LiveDeck: function LiveDeck({ deckId }: Readonly<{ deckId: string }>) {
    useBreadcrumbs([{ label: 'Slides' }], { enabled: false });
    return <p>Deck {deckId}</p>;
  },
}));

const deck: WorkVisual = { type: 'work', kind: 'presentation', id: 'prs_1', title: 'Findings' };

function WithOpenDeck() {
  const show = useWork()?.show;
  useEffect(() => show?.(deck), [show]);
  return <WorkPanel />;
}

describe('WorkPanel', () => {
  it('opens a presentation on a page without breadcrumbs, such as Home', async () => {
    render(
      <WorkProvider agentName="Triage">
        <WithOpenDeck />
      </WorkProvider>,
    );
    expect(await screen.findByText('Deck prs_1')).toBeInTheDocument();
  });
});

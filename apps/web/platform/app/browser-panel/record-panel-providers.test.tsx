import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ mail: true }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isModuleOffered: (module: string) => module !== 'mail' || env.mail }));
vi.mock('@/contexts/call-context', () => ({ CallProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/contexts/compose-context', () => ({ ComposeProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/contexts/pinned-note-context', () => ({ PinnedNoteProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/app/weldmail/components/floating-compose-panel', () => ({
  FloatingComposePanel: ({ canExpand = true }: { canExpand?: boolean }) => <p>{canExpand ? 'Mail, full page too' : 'Mail'}</p>,
}));
vi.mock('@/components/weldcrm/notes/global-pinned-note', () => ({ GlobalPinnedNote: () => <p>Note</p> }));
vi.mock('@/components/weldcrm/calls/global-call-panel', () => ({ GlobalCallPanel: () => <p>Call</p> }));

import { RecordPanelProviders } from './record-panel-providers';

describe('what a record next to a website can do', () => {
  beforeEach(() => {
    env.mail = true;
  });

  it('is write a mail, pin a note and call, without a full page for the mail', async () => {
    render(<RecordPanelProviders>Acme</RecordPanelProviders>);
    expect(screen.getByText('Acme')).toBeTruthy();
    for (const part of ['Mail', 'Note', 'Call']) expect(await screen.findByText(part)).toBeTruthy();
  });

  it('leaves mail out where there is no WeldMail', async () => {
    env.mail = false;
    render(<RecordPanelProviders>Acme</RecordPanelProviders>);
    expect(await screen.findByText('Call')).toBeTruthy();
    expect(screen.queryByText('Mail')).toBeNull();
  });
});

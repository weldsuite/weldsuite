import { useMemo } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { encodeVisualMarker, type WorkChangeVisual, type WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { AgentQuestion } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import { setChangeState } from './change-state';
import { useWorkChat, type WorkChat } from './lead';
import { LeadIsland } from './lead-island';
import { useWork, WorkProvider } from './work-context';
import { WorkLead } from './work-lead';
import { getWorkStrings } from './work-text';

const t = getWorkStrings();
const work: WorkVisual = {
  type: 'work',
  kind: 'sheet',
  id: 'sht_1',
  title: 'Tickets',
  finding: 'Two customers wait too long',
  points: [{ label: 'Jansen waits 6.4 hours' }, { label: 'Rotterdam waits 7.9 hours' }],
  next: [
    { label: 'Find out why', prompt: 'Find out why they wait.' },
    { label: 'Make a task', prompt: 'Make a task.' },
  ],
};
const change: WorkChangeVisual = {
  type: 'work-change',
  changeId: 'chg_lead',
  kind: 'sheet',
  id: 'sht_1',
  title: 'Tickets',
  range: 'E1:E9',
  before: [[null]],
  after: [['Late']],
  proposal: true,
};
const send = vi.fn();

function Chat({ chat }: Readonly<{ chat: Partial<WorkChat> }>) {
  useWorkChat({ busy: false, reply: null, question: null, needsYou: false, send, ...chat });
  const context = useWork();
  const open = useMemo(() => work, []);
  return context && <WorkLead context={{ ...context, open }} open={open} />;
}
const lead = (chat: Partial<WorkChat> = {}) =>
  render(
    <WorkProvider agentName="Triage">
      <Chat chat={chat} />
    </WorkProvider>,
  );

beforeEach(() => {
  send.mockReset();
  setChangeState(change.changeId, null);
});

describe('WorkLead', () => {
  it('says what the agent found, and sends what a button stands for', async () => {
    lead();
    expect(screen.getByText('Two customers wait too long')).toBeInTheDocument();
    expect(screen.getByText('Jansen waits 6.4 hours')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Find out why' }));
    expect(send).toHaveBeenCalledWith('Find out why they wait.');
  });

  it('reads out an answer in full until the person walks on', async () => {
    lead({ reply: { id: 'm2', content: 'Travel in March was 2,100. That is twice as much as in May.' } });
    expect(screen.getByText('That is twice as much as in May.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t.next }));
    expect(screen.queryByText('That is twice as much as in May.')).not.toBeInTheDocument();
    expect(screen.getByText(/waits [\d.]+ hours/)).toBeInTheDocument();
  });

  it('asks about an unasked change before anything else', async () => {
    lead({ reply: { id: 'm1', content: `${encodeVisualMarker(work)}${encodeVisualMarker(change)}` } });
    expect(screen.getByRole('button', { name: t.takeOut })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find out why' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t.keep }));
    expect(screen.getByRole('button', { name: 'Find out why' })).toBeInTheDocument();
  });

  it('puts the question of the agent on the buttons', async () => {
    const question: AgentQuestion = { question: 'Fresh every Monday?', options: [{ label: 'Yes, every Monday' }, { label: 'No thanks' }] };
    lead({ question });
    expect(screen.getByText('Fresh every Monday?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, every Monday' }));
    expect(send).toHaveBeenCalledWith('Yes, every Monday');
  });

  it('sends what the person types, and nothing while the agent is busy', async () => {
    const { unmount } = lead();
    await userEvent.type(screen.getByRole('textbox', { name: t.say }), 'Sort by hours{Enter}');
    expect(send).toHaveBeenCalledWith('Sort by hours');
    unmount();
    lead({ busy: true });
    expect(screen.getByText(t.busy)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find out why' })).not.toBeInTheDocument();
  });

  it('points at the chat when the agent waits for an approval', () => {
    lead({ needsYou: true });
    expect(screen.getByText(t.needsYou)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.showChat })).toBeInTheDocument();
  });
});

describe('LeadIsland', () => {
  it('folds away to its headline and back', async () => {
    render(<LeadIsland headline="Ready to file" />);
    await userEvent.click(screen.getByRole('button', { name: t.fold }));
    expect(screen.queryByTestId('work-lead')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ready to file' }));
    expect(screen.getByTestId('work-lead')).toBeInTheDocument();
  });

  it('says why an action cannot be done yet', () => {
    render(<LeadIsland headline="Ready" actions={[{ label: 'File it', onSelect: vi.fn(), blocked: 'One receipt is missing.' }]} />);
    expect(screen.getByRole('button', { name: 'File it' })).toBeDisabled();
    expect(screen.getByText('One receipt is missing.')).toBeInTheDocument();
  });
});

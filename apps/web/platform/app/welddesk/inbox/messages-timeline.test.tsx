/**
 * The inbox conversation timeline: chat bubbles, notes, day lines, the event
 * sentences it builds, email rows that open and close, and the jump button.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { format } from 'date-fns';
import type {
  DeskAttributeChange,
  DeskConversation,
  DeskEventType,
  DeskMessage,
} from '@/hooks/queries/use-desk-queries';
import type { DeskWorkspaceMember } from '@/hooks/queries/use-desk-workspace-members';

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});
vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({ useMintVoipCallRecordingLink: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('./translation/message-translation', () => ({ MessageTranslation: () => null }));
// The avatar as a marker: who it is for, their picture, and the online dot's label.
vi.mock('./message-avatar', () => ({
  MessageAvatar: (props: { label: string; memberPicture?: string | null; isBot: boolean; onlineLabel?: string }) => (
    <span
      data-testid="message-avatar"
      data-label={props.label}
      data-picture={props.memberPicture ?? undefined}
      data-bot={String(props.isBot)}
      data-online={props.onlineLabel}
    />
  ),
}));
// An email row as a stand-in: open or closed, newest or not, its toggle and its retry.
vi.mock('./email-message-card', () => ({
  messageDateLabel: () => 'Dec 20, 9:05 AM',
  EmailMessageCard: (props: {
    message: DeskMessage;
    authorName: string;
    memberPicture?: string | null;
    expanded: boolean;
    newest: boolean;
    onToggle: () => void;
    onRetry: (message: DeskMessage) => void;
  }) => (
    <div
      data-testid="desk-email-message"
      data-message={props.message.id}
      data-expanded={String(props.expanded)}
      data-newest={String(props.newest)}
      data-picture={props.memberPicture ?? undefined}
    >
      <button type="button" aria-expanded={props.expanded} onClick={props.onToggle}>
        {props.authorName}
      </button>
      {props.expanded && <p>{props.message.body}</p>}
      <button type="button" onClick={() => props.onRetry(props.message)}>
        Send {props.message.id} again
      </button>
    </div>
  ),
}));

import { MessagesTimeline } from './messages-timeline';

const NOW = new Date('2026-12-21T12:00:00.000Z');

/** An ISO time this long before NOW. */
function ago(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString();
}
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The time an event row ends with ("9:05 AM"), in the machine's timezone as the component formats it. */
function clock(iso: string): string {
  return format(new Date(iso), 'p');
}

const members: DeskWorkspaceMember[] = [
  {
    id: 'user_ada',
    userId: 'user_ada',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    picture: 'https://example.com/ada.png',
    role: 'admin',
    status: 'active',
  },
  { id: 'user_ben', userId: 'user_ben', name: 'Ben Jansen', email: 'ben@example.com', picture: null, role: 'member', status: 'active' },
];

function conversation(overrides: Partial<DeskConversation> = {}): DeskConversation {
  return {
    id: 'dconv_1',
    createdAt: ago(10 * DAY),
    updatedAt: ago(MINUTE),
    conversationNumber: 7,
    title: 'Charged twice',
    state: 'open',
    channel: 'messenger',
    visitorId: 'dvis_1',
    name: 'Pieter Visser',
    email: 'pieter@example.com',
    contactId: null,
    assigneeId: 'user_ada',
    waitingSince: null,
    lastMessageAt: ago(MINUTE),
    lastMessagePreview: null,
    ...overrides,
  };
}

let sequence = 0;
function message(overrides: Partial<DeskMessage> = {}): DeskMessage {
  sequence += 1;
  return {
    id: `dmsg_${sequence}`,
    createdAt: ago(4 * MINUTE),
    conversationId: 'dconv_1',
    kind: 'message',
    body: 'Hello',
    authorType: 'visitor',
    authorId: null,
    attachments: null,
    metadata: null,
    ...overrides,
  };
}

type Metadata = NonNullable<DeskMessage['metadata']>;

function event(eventType: DeskEventType, metadata: Metadata = {}, overrides: Partial<DeskMessage> = {}): DeskMessage {
  return message({
    kind: 'event',
    body: null,
    authorType: 'agent',
    authorId: 'user_ada',
    metadata: { ...metadata, eventType },
    ...overrides,
  });
}

function changes(...list: DeskAttributeChange[]): DeskMessage {
  return event('attributes_changed', { changes: list });
}

interface RenderOptions {
  conversation?: DeskConversation;
  typing?: string[];
  visitorOnline?: boolean;
  onRetry?: (message: DeskMessage) => void;
  footer?: ReactNode;
}

function renderTimeline(messages: DeskMessage[], options: RenderOptions = {}) {
  const onRetry = options.onRetry ?? vi.fn();
  const onDiscard = vi.fn();
  const props = (next: DeskMessage[], extra: RenderOptions = {}) => ({
    conversation: extra.conversation ?? options.conversation ?? conversation(),
    messages: next,
    members,
    typing: extra.typing ?? options.typing ?? [],
    visitorOnline: options.visitorOnline,
    onRetry,
    onDiscard,
    footer: options.footer,
  });
  const view = render(<MessagesTimeline {...props(messages)} />);
  return {
    onRetry,
    onDiscard,
    rerender: (next: DeskMessage[], extra: RenderOptions = {}) => view.rerender(<MessagesTimeline {...props(next, extra)} />),
  };
}

/** The bubble row a text is in: the customer's sit left (`flex-row`), the team's right (`flex-row-reverse`). */
function bubbleRow(text: string): HTMLElement {
  const row = screen.getByText(text).closest<HTMLElement>('.flex-row, .flex-row-reverse');
  if (!row) throw new Error(`No bubble row holds "${text}"`);
  return row;
}

function bubble(text: string): HTMLElement {
  const element = screen.getByText(text).closest<HTMLElement>('.rounded-xl');
  if (!element) throw new Error(`No bubble holds "${text}"`);
  return element;
}

function emailRow(id: string): HTMLElement {
  const row = screen.getAllByTestId('desk-email-message').find((element) => element.dataset.message === id);
  if (!row) throw new Error(`No email row for ${id}`);
  return row;
}

/** Puts the timeline at a scroll position and lets it hear about it. */
function scrollTimeline(scrollTop: number) {
  const timeline = screen.getByTestId('desk-inbox-timeline');
  Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 });
  Object.defineProperty(timeline, 'scrollTop', { configurable: true, value: scrollTop });
  fireEvent.scroll(timeline);
}

// jsdom has no element scrolling; the timeline scrolls itself to the latest message.
const scrollTo = vi.fn();

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
});

afterAll(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollTo');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  scrollTo.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MessagesTimeline in a chat conversation', () => {
  it('says there are no messages yet', () => {
    renderTimeline([]);
    expect(screen.getByText('No messages yet')).toBeInTheDocument();
    expect(screen.getByTestId('desk-inbox-timeline')).toHaveAttribute('data-variant', 'chat');
  });

  it('puts the customer on the left and the team on the right, each named for screen readers', () => {
    renderTimeline([
      message({ body: 'I was charged twice' }),
      message({ body: 'Let me look into it', authorType: 'agent', authorId: 'user_ada' }),
      message({ body: 'Here is what I found', authorType: 'bot' }),
      message({ body: 'Refund sent', authorType: 'agent', authorId: 'user_gone' }),
    ]);

    const customer = bubbleRow('I was charged twice');
    expect(customer).toHaveClass('flex-row');
    expect(customer).toHaveTextContent('Pieter Visser: I was charged twice');

    const agent = bubbleRow('Let me look into it');
    expect(agent).toHaveClass('flex-row-reverse');
    expect(agent).toHaveTextContent('Ada Lovelace: Let me look into it');
    expect(within(agent).getByTestId('message-avatar')).toHaveAttribute('data-picture', 'https://example.com/ada.png');

    const bot = bubbleRow('Here is what I found');
    expect(bot).toHaveClass('flex-row-reverse');
    expect(bot).toHaveTextContent('AI: Here is what I found');
    expect(within(bot).getByTestId('message-avatar')).toHaveAttribute('data-bot', 'true');

    // A teammate who has left the workspace is still "Agent".
    expect(bubbleRow('Refund sent')).toHaveTextContent('Agent: Refund sent');
  });

  it('names the customer by email, or as "Visitor", when the conversation has no name', () => {
    const msg = message({ body: 'Anyone there?' });
    const { rerender } = renderTimeline([msg], { conversation: conversation({ name: null }) });
    expect(bubbleRow('Anyone there?')).toHaveTextContent('pieter@example.com: Anyone there?');

    rerender([msg], { conversation: conversation({ name: null, email: null }) });
    expect(bubbleRow('Anyone there?')).toHaveTextContent('Visitor: Anyone there?');
  });

  it('marks an internal note in amber with "Internal note"', () => {
    renderTimeline([message({ kind: 'note', body: 'Checked with finance', authorType: 'agent', authorId: 'user_ben' })]);

    expect(bubble('Checked with finance')).toHaveClass('bg-amber-50');
    expect(within(bubble('Checked with finance')).getByText('Internal note')).toBeInTheDocument();
    expect(bubbleRow('Checked with finance')).toHaveClass('flex-row-reverse');
  });

  it('shows "Sending…" in place of the time while a reply is on its way', () => {
    renderTimeline([message({ body: 'On it', authorType: 'agent', authorId: 'user_ada', pending: 'sending' })]);

    expect(within(bubble('On it')).getByText('Sending…')).toBeInTheDocument();
    expect(within(bubble('On it')).queryByText('4min')).toBeNull();
  });

  it('offers to send a reply again when it was not sent', () => {
    const failed = message({ body: 'Refund sent', authorType: 'agent', authorId: 'user_ada', pending: 'failed' });
    const { onRetry, onDiscard } = renderTimeline([failed]);

    expect(screen.getByText(/Not sent/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledWith(failed);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onDiscard).toHaveBeenCalledWith(failed);
  });

  it('says how long ago each message came in, and moves the clock on while the conversation is open', () => {
    const tenDays = ago(10 * DAY);
    renderTimeline([
      message({ body: 'Ten days', createdAt: tenDays }),
      message({ body: 'Two days', createdAt: ago(2 * DAY) }),
      message({ body: 'Three hours', createdAt: ago(3 * HOUR) }),
      message({ body: 'Four minutes', createdAt: ago(4 * MINUTE) }),
      message({ body: 'Just now', createdAt: ago(30 * SECOND) }),
    ]);

    // Older than a week: the date ("Dec 11").
    expect(within(bubble('Ten days')).getByText(format(new Date(tenDays), 'MMM d'))).toBeInTheDocument();
    expect(within(bubble('Two days')).getByText('2d')).toBeInTheDocument();
    expect(within(bubble('Three hours')).getByText('3h')).toBeInTheDocument();
    expect(within(bubble('Four minutes')).getByText('4min')).toBeInTheDocument();
    expect(within(bubble('Just now')).getByText('Now')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(MINUTE);
    });
    expect(within(bubble('Four minutes')).getByText('5min')).toBeInTheDocument();
    expect(within(bubble('Just now')).getByText('1min')).toBeInTheDocument();
  });

  it('draws a line with the date where a new day starts, above messages, events and calls alike', () => {
    const first = ago(2 * DAY);
    const second = ago(DAY);
    const third = ago(4 * MINUTE);
    renderTimeline([
      message({ body: 'Day one', createdAt: first }),
      message({ body: 'Still day one', createdAt: ago(2 * DAY - MINUTE) }),
      event('closed', {}, { createdAt: second }),
      message({ authorType: 'system', body: 'Call answered', metadata: { event: 'call_answered' }, createdAt: third }),
    ]);

    for (const iso of [first, second, third]) {
      expect(screen.getByText(format(new Date(iso), 'PPP'))).toBeInTheDocument();
    }
    expect(screen.getAllByText(/\w+ \d+(st|nd|rd|th), 2026/)).toHaveLength(3);
  });

  it('shows images as thumbnails and other files as links with their size', () => {
    renderTimeline([
      message({
        body: 'See attached',
        attachments: [{ name: 'screenshot.png', url: 'https://files.example.com/s.png', contentType: 'image/png', filesize: 52_000 }],
      }),
      message({
        body: null,
        attachments: [{ name: 'invoice.pdf', url: 'https://files.example.com/i.pdf', contentType: 'application/pdf', filesize: 2_048 }],
      }),
    ]);

    const image = screen.getByRole('img', { name: 'screenshot.png' });
    expect(image).toHaveAttribute('src', 'https://files.example.com/s.png');
    // Under text, the attachments keep a gap from it.
    expect(image.closest('a')?.parentElement).toHaveClass('mt-2');

    const file = screen.getByRole('link', { name: /invoice\.pdf/ });
    expect(file).toHaveAttribute('href', 'https://files.example.com/i.pdf');
    expect(file).toHaveTextContent('· 2 KB');
    expect(file.parentElement).not.toHaveClass('mt-2');
  });

  it('puts the online dot on the customer’s latest message while they have the widget open', () => {
    renderTimeline(
      [
        message({ body: 'First question' }),
        message({ body: 'Second question' }),
        message({ body: 'Answer', authorType: 'agent', authorId: 'user_ada' }),
        event('assigned', { assigneeId: 'user_ben' }),
        message({ authorType: 'system', body: 'Call missed', metadata: { event: 'call_missed' } }),
      ],
      { visitorOnline: true },
    );

    expect(within(bubbleRow('Second question')).getByTestId('message-avatar')).toHaveAttribute('data-online', 'Online');
    expect(within(bubbleRow('First question')).getByTestId('message-avatar')).not.toHaveAttribute('data-online');
    expect(within(bubbleRow('Answer')).getByTestId('message-avatar')).not.toHaveAttribute('data-online');
  });

  it('shows no online dot while the customer is away', () => {
    renderTimeline([message({ body: 'Hello?' })]);
    expect(within(bubbleRow('Hello?')).getByTestId('message-avatar')).not.toHaveAttribute('data-online');
  });

  it('shows the typing dots while the customer types, named for screen readers', () => {
    renderTimeline([message({})], { typing: ['Pieter'] });
    expect(screen.getByTestId('desk-inbox-typing')).toHaveTextContent('Pieter is typing…');
  });

  it('shows phone events as timeline lines, not as bubbles', () => {
    renderTimeline([message({ authorType: 'system', body: 'Call answered by Ada', metadata: { event: 'call_answered' } })]);

    expect(screen.getByTestId('desk-inbox-phone-event')).toHaveTextContent('Call answered by Ada');
    expect(screen.queryByTestId('message-avatar')).toBeNull();
  });
});

describe('MessagesTimeline event lines', () => {
  it('says who assigned the conversation to whom', () => {
    const named = event('assigned', { assigneeId: 'user_ben' });
    const unknown = event('assigned', { assigneeId: 'user_gone' }, { authorId: null });
    const nobody = event('assigned', {}, { authorId: 'user_ben' });
    renderTimeline([named, unknown, nobody]);

    expect(screen.getByText(`Ada Lovelace assigned this to Ben Jansen · ${clock(named.createdAt)}`)).toBeInTheDocument();
    // A teammate no longer in the workspace: their id, and "Someone" for an actor nobody knows.
    expect(screen.getByText(`Someone assigned this to a former member · ${clock(unknown.createdAt)}`)).toBeInTheDocument();
    expect(screen.getByText(`Ben Jansen assigned this to Someone · ${clock(nobody.createdAt)}`)).toBeInTheDocument();
  });

  it('says when the conversation was assigned automatically', () => {
    const auto = event('assigned', { assigneeId: 'user_ben', auto: true });
    renderTimeline([auto]);
    expect(screen.getByText(`Automatically assigned to Ben Jansen · ${clock(auto.createdAt)}`)).toBeInTheDocument();
  });

  it.each<[DeskEventType, string]>([
    ['closed', 'Ada Lovelace closed this conversation'],
    ['reopened', 'Ada Lovelace reopened this conversation'],
    ['unassigned', 'Ada Lovelace unassigned this conversation'],
  ])('says when a teammate %s it', (eventType, sentence) => {
    const row = event(eventType);
    renderTimeline([row]);
    expect(screen.getByText(`${sentence} · ${clock(row.createdAt)}`)).toBeInTheDocument();
  });

  it('shows the customer’s rating with their comment under it', () => {
    const rated = event('rated', { rating: 4, ratingComment: 'Quick and friendly' }, { authorType: 'visitor', authorId: null });
    renderTimeline([rated]);

    expect(screen.getByText(`Pieter Visser rated this conversation 4/5 · ${clock(rated.createdAt)}`)).toBeInTheDocument();
    expect(screen.getByTestId('desk-inbox-rating-comment')).toHaveTextContent('“Quick and friendly”');
  });

  it('shows a rating without a score or comment as a plain line', () => {
    const rated = event('rated', {}, { authorType: 'visitor', authorId: null });
    renderTimeline([rated]);

    expect(screen.getByText(`Pieter Visser rated this conversation ?/5 · ${clock(rated.createdAt)}`)).toBeInTheDocument();
    expect(screen.queryByTestId('desk-inbox-rating-comment')).toBeNull();
  });

  it('says who an escalation rule handed the conversation to', () => {
    const escalated = event('escalated', { condition: 'no_response', assigneeId: 'user_ben' }, { authorType: 'system', authorId: null });
    renderTimeline([escalated]);
    expect(
      screen.getByText(`Escalated to Ben Jansen because the customer waited too long · ${clock(escalated.createdAt)}`),
    ).toBeInTheDocument();
  });

  it('shows an SLA warning in amber and a breach in red, for the team only', () => {
    const warning = event('sla_warning', { metric: 'first_response' }, { authorType: 'system', authorId: null });
    const breach = event('sla_breached', {}, { authorType: 'system', authorId: null });
    renderTimeline([warning, breach]);

    const [warningRow, breachRow] = screen.getAllByTestId('desk-inbox-sla-event');
    expect(warningRow).toHaveTextContent(`First response target is due soon · ${clock(warning.createdAt)}`);
    expect(warningRow).toHaveClass('text-amber-600');
    // Without a metric it is just "SLA".
    expect(breachRow).toHaveTextContent(`SLA target was missed · ${clock(breach.createdAt)}`);
    expect(breachRow).toHaveClass('text-red-600');
  });

  it('says who an email was forwarded to, with the note the agent sent', () => {
    const forwarded = event(
      'forwarded',
      { to: ['billing@example.com', 42], cc: ['anna@example.com'] },
      { body: 'Can you check this?' },
    );
    renderTimeline([forwarded]);

    const row = screen.getByTestId('desk-inbox-forward-event');
    expect(
      within(row).getByText(`Ada Lovelace forwarded an email to billing@example.com, anna@example.com · ${clock(forwarded.createdAt)}`),
    ).toBeInTheDocument();
    expect(within(row).getByText('“Can you check this?”')).toBeInTheDocument();
  });

  it('shows a forward without a note as the line alone', () => {
    const forwarded = event('forwarded', { to: 'billing@example.com' });
    renderTimeline([forwarded]);

    const row = screen.getByTestId('desk-inbox-forward-event');
    expect(row).toHaveTextContent(`Ada Lovelace forwarded an email to · ${clock(forwarded.createdAt)}`);
    expect(within(row).queryByText(/“/)).toBeNull();
  });

  it('shows linked tickets, problems and service requests as internal lines', () => {
    const linked = event('linked', { linkRole: 'parent', linkedConversationNumber: 12 });
    const problem = event('problem_linked', { problemNumber: 4 });
    const approval = event('approval_requested', { approverId: 'user_ben', stepName: 'Budget approval' });
    renderTimeline([linked, problem, approval]);

    const rows = screen.getAllByTestId('desk-inbox-link-event');
    expect(rows.map((row) => row.textContent)).toEqual([
      `Ada Lovelace linked this ticket to #12 · ${clock(linked.createdAt)}`,
      `Ada Lovelace linked this ticket to problem #4 · ${clock(problem.createdAt)}`,
      `Approval requested from Ben Jansen (Budget approval) · ${clock(approval.createdAt)}`,
    ]);
  });

  it('shows an event’s own text when the inbox has no sentence for it', () => {
    const imported = message({ kind: 'event', body: 'Conversation imported from Zendesk', authorType: 'system' });
    renderTimeline([imported]);
    expect(screen.getByText(`Conversation imported from Zendesk · ${clock(imported.createdAt)}`)).toBeInTheDocument();
  });

  it('names an event the inbox does not know yet', () => {
    // A newer server can send an event type this build has no sentence for.
    const snoozed = message({
      kind: 'event',
      body: null,
      authorType: 'agent',
      authorId: 'user_ada',
      metadata: { eventType: 'snoozed' } as unknown as DeskMessage['metadata'],
    });
    const bare = message({ kind: 'event', body: null, authorType: 'agent', authorId: 'user_ben', metadata: {} });
    renderTimeline([snoozed, bare]);

    expect(screen.getByText(`Ada Lovelace snoozed · ${clock(snoozed.createdAt)}`)).toBeInTheDocument();
    expect(screen.getByText(`Ben Jansen event · ${clock(bare.createdAt)}`)).toBeInTheDocument();
  });
});

describe('MessagesTimeline ticket field changes', () => {
  it('lists each field a teammate changed, with the time', () => {
    const row = changes(
      { field: 'ticketType', from: null, to: 'Billing' },
      { field: 'ticketType', from: 'Billing', to: null },
      { field: 'team', from: null, to: 'Finance' },
      { field: 'team', from: 'Finance', to: '' },
      { field: 'priority', from: null, to: 'high' },
      { field: 'priority', from: 'high', to: null },
      { field: 'priority', from: null, to: 'critical' },
      { field: 'impact', from: null, to: 'high' },
      { field: 'urgency', from: 'low', to: null },
    );
    renderTimeline([row]);

    const time = clock(row.createdAt);
    const lines = within(screen.getByTestId('desk-inbox-attributes-event')).getAllByText(/· \d{1,2}:\d{2} [AP]M$/);
    expect(lines.map((line) => line.textContent)).toEqual([
      `Ada Lovelace set the type to Billing · ${time}`,
      `Ada Lovelace removed the type · ${time}`,
      `Ada Lovelace moved this to Finance · ${time}`,
      `Ada Lovelace removed the team · ${time}`,
      `Ada Lovelace set the priority to High · ${time}`,
      `Ada Lovelace removed the priority · ${time}`,
      // A priority this build has no label for reads as it came.
      `Ada Lovelace set the priority to critical · ${time}`,
      `Ada Lovelace set the impact to High · ${time}`,
      `Ada Lovelace cleared the urgency · ${time}`,
    ]);
  });

  it('says which tags were added and which were removed', () => {
    const row = changes(
      { field: 'tags', from: ['vip', 'refund'], to: ['vip', 'late'] },
      { field: 'tags', from: null, to: ['billing', 'urgent'] },
      { field: 'tags', from: ['spam'], to: null },
      { field: 'tags', from: ['same'], to: ['same'] },
    );
    renderTimeline([row]);

    const time = clock(row.createdAt);
    const lines = within(screen.getByTestId('desk-inbox-attributes-event')).getAllByText(/· \d{1,2}:\d{2} [AP]M$/);
    expect(lines.map((line) => line.textContent)).toEqual([
      `Ada Lovelace added late · ${time}`,
      `Ada Lovelace removed refund · ${time}`,
      `Ada Lovelace added billing, urgent · ${time}`,
      `Ada Lovelace removed spam · ${time}`,
    ]);
  });

  it('names custom fields by label, or by key without one, and reads yes/no values', () => {
    const row = changes(
      { field: 'customField', key: 'order_number', label: 'Order number', from: null, to: 'A-1001' },
      { field: 'customField', key: 'vip', from: false, to: true },
      { field: 'customField', key: 'vip', from: true, to: false },
      { field: 'customField', key: 'seats', label: 'Seats', from: 1, to: 42 },
      { field: 'customField', key: 'regions', label: 'Regions', from: ['EU'], to: [] },
      { field: 'customField', key: 'notes', label: 'Notes', from: 'x', to: undefined },
    );
    renderTimeline([row]);

    const time = clock(row.createdAt);
    const lines = within(screen.getByTestId('desk-inbox-attributes-event')).getAllByText(/· \d{1,2}:\d{2} [AP]M$/);
    expect(lines.map((line) => line.textContent)).toEqual([
      `Ada Lovelace set Order number to A-1001 · ${time}`,
      `Ada Lovelace set vip to Yes · ${time}`,
      `Ada Lovelace set vip to No · ${time}`,
      `Ada Lovelace set Seats to 42 · ${time}`,
      `Ada Lovelace cleared Regions · ${time}`,
      `Ada Lovelace cleared Notes · ${time}`,
    ]);
  });

  it('leaves out a field it has no sentence for, and an event without changes', () => {
    const unknownField = { field: 'status', from: 'open', to: 'closed' } as unknown as DeskAttributeChange;
    renderTimeline([changes(unknownField), event('attributes_changed', {}, { authorId: null })]);

    for (const row of screen.getAllByTestId('desk-inbox-attributes-event')) {
      expect(row).toBeEmptyDOMElement();
    }
  });
});

describe('MessagesTimeline in an email conversation', () => {
  const Timeline = (props: { conversation: DeskConversation; footer?: ReactNode }) => (
    <MessagesTimeline messages={[]} members={members} typing={[]} onRetry={vi.fn()} onDiscard={vi.fn()} {...props} />
  );
  const email = conversation({ channel: 'email' });

  it('shows the emails as rows, the latest and what follows it open, the earlier ones closed', () => {
    const first = message({ body: 'I was charged twice', createdAt: ago(2 * DAY) });
    const reply = message({ body: 'Looking into it', authorType: 'agent', authorId: 'user_ada', createdAt: ago(DAY) });
    const latest = message({ body: 'Any news?', createdAt: ago(HOUR) });
    const note = message({ kind: 'note', body: 'Asked finance', authorType: 'agent', authorId: 'user_ben', createdAt: ago(MINUTE) });
    renderTimeline([first, reply, latest, note], { conversation: email });

    expect(screen.getByTestId('desk-inbox-timeline')).toHaveAttribute('data-variant', 'email');
    expect(emailRow(first.id)).toHaveAttribute('data-expanded', 'false');
    expect(emailRow(reply.id)).toHaveAttribute('data-expanded', 'false');
    expect(emailRow(latest.id)).toHaveAttribute('data-expanded', 'true');
    expect(emailRow(note.id)).toHaveAttribute('data-expanded', 'true');
    // The last row is the newest, and the agent's picture comes along.
    expect(emailRow(note.id)).toHaveAttribute('data-newest', 'true');
    expect(emailRow(latest.id)).toHaveAttribute('data-newest', 'false');
    expect(emailRow(reply.id)).toHaveAttribute('data-picture', 'https://example.com/ada.png');
    // No bubbles and no day lines in an email thread.
    expect(screen.queryByTestId('message-avatar')).toBeNull();
    expect(screen.queryByText(format(new Date(first.createdAt), 'PPP'))).toBeNull();
  });

  it('keeps a reply that failed to send open, and sends it again from there', () => {
    const failed = message({ body: 'Refund sent', authorType: 'agent', authorId: 'user_ada', pending: 'failed', createdAt: ago(DAY) });
    const latest = message({ body: 'Thanks', createdAt: ago(HOUR) });
    const { onRetry } = renderTimeline([failed, latest], { conversation: email });

    expect(emailRow(failed.id)).toHaveAttribute('data-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: `Send ${failed.id} again` }));
    expect(onRetry).toHaveBeenCalledWith(failed);
  });

  it('opens and closes a row on a click', () => {
    const first = message({ body: 'I was charged twice', createdAt: ago(DAY) });
    const latest = message({ body: 'Any news?', createdAt: ago(HOUR), clientId: 'tmp_1' });
    renderTimeline([first, latest], { conversation: email });

    const [firstToggle, latestToggle] = screen.getAllByRole('button', { name: 'Pieter Visser' });
    fireEvent.click(firstToggle);
    expect(emailRow(first.id)).toHaveAttribute('data-expanded', 'true');
    expect(screen.getByText('I was charged twice')).toBeInTheDocument();
    fireEvent.click(firstToggle);
    expect(emailRow(first.id)).toHaveAttribute('data-expanded', 'false');

    // The newest closes too.
    fireEvent.click(latestToggle);
    expect(emailRow(latest.id)).toHaveAttribute('data-expanded', 'false');
  });

  it('shows an event as a row of its own, with a line under it, and then no email is the newest', () => {
    const latest = message({ body: 'Any news?', createdAt: ago(HOUR) });
    const closed = event('closed', {}, { createdAt: ago(MINUTE) });
    renderTimeline([latest, closed], { conversation: email });

    const line = screen.getByText('Ada Lovelace closed this conversation · Dec 20, 9:05 AM');
    expect(line.parentElement).toHaveClass('border-b');
    expect(emailRow(latest.id)).toHaveAttribute('data-newest', 'false');
    expect(emailRow(latest.id)).toHaveAttribute('data-expanded', 'true');
  });

  it('leaves no strip under a reply bar at the bottom', () => {
    const { rerender } = render(<Timeline conversation={email} />);
    expect(screen.getByTestId('desk-inbox-timeline')).toHaveClass('pb-2');
    rerender(<Timeline conversation={email} footer={<p>Reply</p>} />);
    expect(screen.getByTestId('desk-inbox-timeline')).not.toHaveClass('pb-2');
  });

  it('opens every row when the thread holds no email yet', () => {
    const note = message({ kind: 'note', body: 'Waiting for the customer', authorType: 'agent', authorId: 'user_ada' });
    renderTimeline([note], { conversation: email });
    expect(emailRow(note.id)).toHaveAttribute('data-expanded', 'true');
  });

  it('shows the reply bar after the last email, and no typing dots', () => {
    renderTimeline([message({ body: 'Any news?' })], {
      conversation: email,
      typing: ['Pieter'],
      footer: <div data-testid="reply-bar">Reply</div>,
    });

    expect(within(screen.getByTestId('desk-inbox-timeline')).getByTestId('reply-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('desk-inbox-typing')).toBeNull();
  });
});

describe('MessagesTimeline following the conversation', () => {
  it('opens on the latest message, and lands there again when another conversation opens', () => {
    const msg = message({});
    const { rerender } = renderTimeline([msg]);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });

    scrollTo.mockClear();
    scrollTimeline(0);
    rerender([msg], { conversation: conversation({ id: 'dconv_2' }) });
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
  });

  it('follows new messages while the agent is at the bottom', () => {
    const first = message({ body: 'First' });
    const { rerender } = renderTimeline([first]);
    scrollTimeline(700);

    scrollTo.mockClear();
    rerender([first, message({ body: 'Second' })]);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(screen.queryByRole('button', { name: 'New messages' })).toBeNull();
  });

  it('offers a jump to new messages when the agent has scrolled up, and jumps on a click', () => {
    const first = message({ body: 'First' });
    const { rerender } = renderTimeline([first]);
    scrollTimeline(0);

    scrollTo.mockClear();
    rerender([first, message({ body: 'Second' })]);
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'New messages' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(screen.queryByRole('button', { name: 'New messages' })).toBeNull();
  });

  it('drops the jump button once the agent scrolls back down', () => {
    const first = message({ body: 'First' });
    const { rerender } = renderTimeline([first]);
    scrollTimeline(0);
    rerender([first, message({ body: 'Second' })]);
    expect(screen.getByRole('button', { name: 'New messages' })).toBeInTheDocument();

    scrollTimeline(650);
    expect(screen.queryByRole('button', { name: 'New messages' })).toBeNull();
  });

  it('follows the agent’s own reply even when scrolled up', () => {
    const first = message({ body: 'First' });
    const { rerender } = renderTimeline([first]);
    scrollTimeline(0);

    scrollTo.mockClear();
    rerender([first, message({ body: 'My reply', authorType: 'agent', authorId: 'user_ada', pending: 'sending' })]);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(screen.queryByRole('button', { name: 'New messages' })).toBeNull();
  });
});

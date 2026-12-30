/** The questions: what each says, what an answer sends, and how it is taken back. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { CountQuestion, ExpiryQuestion, LateDeliveryQuestion, ParcelQuestion, StashAnswerHow, StashQuestion } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  ai: true,
  api: { questions: vi.fn(), answer: vi.fn(), undo: vi.fn(), read: vi.fn(), message: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<object>()),
  isFeatureAvailable: (feature: string) => feature !== 'stash-assistant-ai' || env.ai,
}));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import QuestionsPage from './page';
import { rememberAmount } from './question-lead';

const work = en.common.ai.work;
const mug = { productId: 'p1', variantId: null, name: 'Slate mug', sku: 'MUG-1', imageUrl: null };

const count = (over: Partial<CountQuestion> = {}): CountQuestion => ({
  id: 'q_count', kind: 'count_difference', area: 'stock', item: mug, since: '2026-12-20T09:00:00Z', mine: true, locationCode: 'A-02-1', expected: 35, counted: 23,
  difference: -12, value: -48, currency: 'EUR', countedAt: '2026-12-20', countedByName: 'Joris', movedSince: { date: '2026-12-01', picked: 4, received: 2 }, ...over,
});
const expiry = (over: Partial<ExpiryQuestion> = {}): ExpiryQuestion => ({
  id: 'q_expiry', kind: 'expires_first', area: 'stock', item: { ...mug, name: 'Oat milk' }, since: '2026-12-18', mine: true, inStock: 60, expiring: 24, expiresOn: '2027-01-15',
  expiringLocationCode: 'B-01', otherLocationCode: 'B-04', ...over,
});
const parcel = (over: Partial<ParcelQuestion> = {}): ParcelQuestion => ({
  id: 'q_parcel', kind: 'parcel_still', area: 'shipping', item: null, since: '2026-12-22', mine: true, parcelId: 'par_1', orderId: 'ord_1', orderNumber: 'WC-9', customerName: 'Lena',
  customerEmail: 'lena@example.test', city: 'Bonn', carrier: 'DHL', trackingNumber: '3S', trackingUrl: 'https://track.test/3S', lastScanAt: '2026-12-22', expectedOn: '2026-12-24', daysStill: 5, ...over,
});
const late = (over: Partial<LateDeliveryQuestion> = {}): LateDeliveryQuestion => ({
  id: 'q_late', kind: 'late_delivery', area: 'buying', item: null, since: '2026-12-27', mine: true, purchaseOrderId: 'po_1', poNumber: 'PO-7', supplierName: 'Atelier Noord', supplierEmail: null,
  expectedDate: '2026-12-27', daysLate: 3, runsOut: [mug], ...over,
});

async function open(...questions: StashQuestion[]) {
  env.api.questions.mockResolvedValue({ data: questions });
  renderWithProviders(<QuestionsPage />);
  await screen.findByRole('list', { name: 'Questions' });
  return userEvent.setup();
}

/** The island with the question that is up. */
const lead = () => within(screen.getByTestId('work-lead'));
const rowOf = (name: string) => screen.getAllByRole('listitem').find((item) => item.textContent?.includes(name)) as HTMLElement;
const say = async (user: ReturnType<typeof userEvent.setup>, text: string) => user.type(screen.getByRole('textbox', { name: work.say }), `${text}{Enter}`);

beforeEach(() => {
  env.denied = new Set();
  env.ai = true;
  Object.values(env.api).forEach((call) => call.mockReset());
  env.api.answer.mockImplementation(async (id: string, input: { how: StashAnswerHow }) => ({ data: { id, how: input.how, doneId: `done_${id}` } }));
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('rememberAmount', () => {
  it('offers the first round amount that covers the difference', () => {
    expect([null, 0, -48, 100, 101, 1000, -1001].map(rememberAmount)).toEqual([null, 10, 50, 100, 250, 1000, null]);
  });
});

describe('what a question says', () => {
  it('a count that found less', async () => {
    await open(count());
    expect(screen.getByRole('heading', { name: 'One thing I cannot decide alone' })).toBeInTheDocument();
    expect(lead().getByText('12 of Slate mug are missing. Write them off?')).toBeInTheDocument();
    expect(lead().getByText('The count found 23, the books say 35. Since December 1: 4 picked and 2 received. It costs €48.00. Counted by Joris.')).toBeInTheDocument();
    expect(rowOf('Slate mug')).toHaveTextContent('Bin A-02-1Books35Counted23Difference-12Counted December 20');
  });

  it('a count that found more, with nothing else known about it', async () => {
    await open(count({ difference: 3, counted: 38, value: null, countedByName: null, movedSince: null, locationCode: null }));
    expect(lead().getByText('There are 3 more of Slate mug than the books say. Book them?')).toBeInTheDocument();
    expect(lead().getByText('The count found 38, the books say 35.')).toBeInTheDocument();
    expect(lead().getByRole('button', { name: 'Yes, book 3' })).toBeInTheDocument();
    expect(rowOf('Slate mug')).toHaveTextContent('MUG-1Books35Counted38Difference+3');
    // Without a cost price there is no amount to allow from now on.
    expect(lead().queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('stock that expires while newer stock is picked', async () => {
    await open(expiry());
    expect(lead().getByText('24 of Oat milk expire on January 15. Pick those first?')).toBeInTheDocument();
    expect(lead().getByText('Pickers now go to B-04, where the newer ones are. I would send them to B-01 until the older ones are gone.')).toBeInTheDocument();
    expect(rowOf('Oat milk')).toHaveTextContent('B-01, B-04In stock60Expires Jan 1524Expires later36Since December 18');
  });

  it('stock that expires in an unknown bin, asked this morning', async () => {
    await open(expiry({ expiringLocationCode: null, otherLocationCode: null, since: new Date().toISOString() }));
    expect(lead().getByText('Newer stock is picked while older stock expires. I would pick the older stock first.')).toBeInTheDocument();
    expect(rowOf('Oat milk')).toHaveTextContent('Since this morning');
  });

  it('a parcel that stands still, with its tracking page', async () => {
    await open(parcel());
    expect(lead().getByText('The parcel to Lena has not moved for 5 days. What now?')).toBeInTheDocument();
    expect(lead().getByText('No scan since December 22. DHL carries it.')).toBeInTheDocument();
    expect(lead().getByRole('link', { name: 'Track it' })).toHaveAttribute('href', 'https://track.test/3S');
    expect(rowOf('Order WC-9')).toHaveTextContent('Parcel to Lena, BonnCarrierDHLLast scanDec 22ExpectedDec 24No scan for 5 days');
  });

  it('a parcel of which nothing is known', async () => {
    await open(parcel({ orderNumber: null, customerName: null, city: null, carrier: null, lastScanAt: null, expectedOn: null, trackingUrl: null }));
    expect(lead().getByText('A parcel has not moved for 5 days. What now?')).toBeInTheDocument();
    expect(lead().getByText('It was never scanned.')).toBeInTheDocument();
    expect(lead().queryByRole('link')).not.toBeInTheDocument();
    expect(rowOf('A parcel')).toHaveTextContent('A parcelCarrier—Last scan—Expected—');
  });

  it('a parcel without a known carrier', async () => {
    await open(parcel({ carrier: null }));
    expect(lead().getByText('No scan since December 22.')).toBeInTheDocument();
  });

  it('a late delivery, with what runs out meanwhile', async () => {
    await open(late());
    expect(lead().getByText('Atelier Noord is 3 days late with order PO-7. What now?')).toBeInTheDocument();
    expect(lead().getByText('It was expected on December 27. While you wait, Slate mug runs out.')).toBeInTheDocument();
    expect(rowOf('Atelier Noord')).toHaveTextContent('Order PO-7ExpectedDec 27Runs out meanwhile13 days late');
  });

  it('a late delivery nobody waits for, of an unnamed supplier', async () => {
    await open(late({ runsOut: [], supplierName: null, daysLate: 1 }));
    expect(lead().getByText('A supplier is 1 day late with order PO-7. What now?')).toBeInTheDocument();
    expect(lead().getByText('It was expected on December 27.')).toBeInTheDocument();
    expect(rowOf('PO-7')).toHaveTextContent('1 day late');
  });
});

describe('answering', () => {
  it.each<[string, StashQuestion, StashAnswerHow, string]>([
    ['Yes, write off 12', count(), 'write_off', 'Slate mug'],
    ['Count again first', count(), 'count_again', 'Slate mug'],
    ['Yes, oldest first', expiry(), 'oldest_first', 'Oat milk'],
    ['No, leave it', expiry(), 'leave', 'Oat milk'],
    ['Wait another day', parcel(), 'wait', 'WC-9'],
    ['I took care of it', parcel(), 'handled', 'WC-9'],
    ['Wait another day', late(), 'wait', 'PO-7'],
    ['I took care of it', late(), 'handled', 'PO-7'],
  ])('"%s" sends that answer', async (label, question, how, row) => {
    const user = await open(question);
    await user.click(lead().getByRole('button', { name: label }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved'));
    expect(env.api.answer).toHaveBeenCalledWith(question.id, { how });
    expect(rowOf(row)).toHaveTextContent(en.weldstashAssistant.questions.answered[how]);
    expect(screen.getByRole('heading', { name: 'No questions' })).toBeInTheDocument();
  });

  it('writes off this much without asking next time, when that is ticked', async () => {
    const user = await open(count());
    await user.click(lead().getByRole('checkbox', { name: 'Next time, write off up to €50.00 without asking me' }));
    await user.click(lead().getByRole('button', { name: 'Yes, write off 12' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q_count', { how: 'write_off', remember: true, countValue: 50 }));
  });

  it('does it for everything with an expiry date, when that is ticked', async () => {
    const user = await open(expiry());
    await user.click(lead().getByRole('checkbox', { name: 'Do this for everything with an expiry date' }));
    await user.click(lead().getByRole('button', { name: 'Yes, oldest first' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q_expiry', { how: 'oldest_first', remember: true }));
  });

  it('does not offer to stop asking to a person who may not change the rules', async () => {
    env.denied = new Set(['inventory:manage']);
    await open(count());
    expect(lead().queryByRole('checkbox')).not.toBeInTheDocument();
    expect(lead().getByRole('button', { name: 'Yes, write off 12' })).toBeInTheDocument();
  });

  it('saves the day a late delivery comes', async () => {
    const user = await open(late());
    await user.type(lead().getByLabelText('It comes on'), '2099-01-10');
    await user.click(lead().getByRole('button', { name: 'Save the new date' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q_late', { how: 'new_date', date: '2099-01-10' }));
  });

  it('keeps the question when the answer was not saved', async () => {
    env.api.answer.mockRejectedValue(new Error('Someone else answered it'));
    const user = await open(count());
    await user.click(lead().getByRole('button', { name: 'Count again first' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save your answer', { description: 'Someone else answered it' }));
    expect(lead().getByRole('button', { name: 'Count again first' })).toBeInTheDocument();
  });

  it('lets a person who may only look read them, and nothing more', async () => {
    env.denied = new Set(['inventory:update']);
    await open(late());
    expect(lead().getByText(/You can read the questions but not answer them\.$/)).toBeInTheDocument();
    expect(lead().queryByRole('button', { name: 'Wait another day' })).not.toBeInTheDocument();
    expect(lead().queryByLabelText('It comes on')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: work.say })).not.toBeInTheDocument();
  });
});

describe('going through them', () => {
  it('asks your own first, and brings up the next one after an answer', async () => {
    const user = await open(expiry({ mine: false }), count(), late());
    expect(screen.getByRole('heading', { name: '3 things I cannot decide alone' })).toBeInTheDocument();
    expect(rowOf('Oat milk')).toHaveTextContent('For someone else');
    expect(lead().getByText(/^12 of Slate mug/)).toBeInTheDocument();
    await user.click(lead().getByRole('button', { name: 'Count again first' }));
    expect(await lead().findByText(/^Atelier Noord is/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2 things I cannot decide alone' })).toBeInTheDocument();
  });

  it('steps to the next and back, or goes to the row that is pressed', async () => {
    const user = await open(count(), late(), parcel());
    await user.click(lead().getByRole('button', { name: work.next }));
    expect(lead().getByText(/^Atelier Noord is/)).toBeInTheDocument();
    await user.click(lead().getByRole('button', { name: work.previous }));
    expect(lead().getByText(/^12 of Slate mug/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Order WC-9' }));
    expect(lead().getByText(/^The parcel to Lena/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Order WC-9' })).toHaveAttribute('aria-current', 'true');
  });

  it('takes an answer back and asks again', async () => {
    env.api.undo.mockResolvedValue({ data: { id: 'done_q_count' } });
    const user = await open(count());
    await user.click(lead().getByRole('button', { name: 'Yes, write off 12' }));
    await user.click(await screen.findByRole('button', { name: 'Undo: Slate mug' }));
    expect(await lead().findByText(/^12 of Slate mug/)).toBeInTheDocument();
    expect(env.api.undo).toHaveBeenCalledWith('done_q_count');
    expect(toast.success).toHaveBeenLastCalledWith('Taken back');
  });

  it('keeps the answer when it could not be taken back', async () => {
    env.api.undo.mockRejectedValue(new Error('Too late'));
    const user = await open(count());
    await user.click(lead().getByRole('button', { name: 'Yes, write off 12' }));
    await user.click(await screen.findByRole('button', { name: 'Undo: Slate mug' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not take it back', { description: 'Too late' }));
    expect(rowOf('Slate mug')).toHaveTextContent('Written off');
  });

  it('keeps an answered question in the list after the server let go of it, without an undo when there is none', async () => {
    env.api.answer.mockResolvedValue({ data: { id: 'q_count', how: 'count_again', doneId: null } });
    const user = await open(count(), late());
    env.api.questions.mockResolvedValue({ data: [late()] });
    await user.click(lead().getByRole('button', { name: 'Count again first' }));
    await waitFor(() => expect(env.api.questions).toHaveBeenCalledTimes(2));
    expect(rowOf('Slate mug')).toHaveTextContent('To count again');
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
  });

  it('says when there are none', async () => {
    env.api.questions.mockResolvedValue({ data: [] });
    renderWithProviders(<QuestionsPage />);
    expect(await screen.findByText('When I cannot decide something alone, I ask you here.')).toBeInTheDocument();
  });

  it('tries again after a failed load', async () => {
    env.api.questions.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: [count()] });
    renderWithProviders(<QuestionsPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Slate mug' })).toBeInTheDocument();
  });
});

describe('answering in your own words', () => {
  it('reads them back first, and answers only on a press', async () => {
    env.api.read.mockResolvedValue({ data: { how: 'write_off', params: {}, reply: 'They broke, so I take them off.' } });
    const user = await open(count());
    await say(user, 'they broke on Monday');
    expect(await lead().findByText('They broke, so I take them off.')).toBeInTheDocument();
    expect(lead().getByText('I read that as: Written off')).toBeInTheDocument();
    expect(env.api.read).toHaveBeenCalledWith('q_count', { text: 'they broke on Monday', locale: 'en' });
    expect(env.api.answer).not.toHaveBeenCalled();
    await user.click(lead().getByRole('checkbox'));
    await user.click(lead().getByRole('button', { name: 'Yes, do that' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q_count', { how: 'write_off', note: 'they broke on Monday', remember: true, countValue: 50 }));
  });

  it('takes the day along that was said', async () => {
    env.api.read.mockResolvedValue({ data: { how: 'new_date', params: { date: '2027-01-10' }, reply: 'It comes on the 10th.' } });
    const user = await open(late());
    await say(user, 'the tenth');
    await user.click(await lead().findByRole('button', { name: 'Yes, do that' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q_late', { how: 'new_date', note: 'the tenth', date: '2027-01-10' }));
  });

  it('says that it made no answer of it, and lets go of it', async () => {
    env.api.read.mockResolvedValue({ data: { how: null, params: {}, reply: 'Hm.' } });
    const user = await open(count());
    await say(user, 'maybe');
    expect(await lead().findByText('I could not make an answer of that. Use the buttons, or say it another way.')).toBeInTheDocument();
    expect(lead().queryByRole('button', { name: 'Yes, do that' })).not.toBeInTheDocument();
    await user.click(lead().getByRole('button', { name: 'Not that' }));
    expect(lead().queryByText('Hm.')).not.toBeInTheDocument();
  });

  it('says so when the words could not be read', async () => {
    env.api.read.mockRejectedValue(new Error('down'));
    const user = await open(count());
    await say(user, 'broken');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save your answer'));
  });

  it('has no field and writes no messages without AI', async () => {
    env.ai = false;
    await open(parcel());
    expect(screen.queryByRole('textbox', { name: work.say })).not.toBeInTheDocument();
    expect(lead().queryByRole('button', { name: 'Write to the customer' })).not.toBeInTheDocument();
    expect(lead().getByRole('button', { name: 'Wait another day' })).toBeInTheDocument();
  });
});

describe('writing a message', () => {
  const draft = { to: 'lena@example.test', subject: 'Your parcel', body: 'It stands still.' };

  it('opens the draft in the person\'s own mail, with their changes', async () => {
    env.api.message.mockResolvedValue({ data: draft });
    const user = await open(parcel());
    await user.click(lead().getByRole('button', { name: 'Write to the customer' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'A message to send' }));
    expect(env.api.message).toHaveBeenCalledWith('q_parcel', { to: 'customer', locale: 'en' });
    expect(dialog.getByText('To lena@example.test')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Subject'), ' & more');
    await user.type(dialog.getByLabelText('Message'), ' Sorry!');
    expect(dialog.getByRole('link', { name: 'Open in my mail' })).toHaveAttribute(
      'href',
      'mailto:lena@example.test?subject=Your%20parcel%20%26%20more&body=It%20stands%20still.%20Sorry!',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('copies the message, also when there is no address', async () => {
    env.api.message.mockResolvedValue({ data: { ...draft, to: null } });
    const user = await open(late());
    await user.click(lead().getByRole('button', { name: 'Write to the supplier' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'A message to send' }));
    expect(dialog.getByText('No email address on file')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied'));
    expect(await navigator.clipboard.readText()).toBe('Your parcel\n\nIt stands still.');
  });

  it('says so when copying is not allowed', async () => {
    env.api.message.mockResolvedValue({ data: draft });
    const user = await open(parcel());
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await user.click(lead().getByRole('button', { name: 'Write to the carrier' }));
    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That did not work'));
  });

  it('says so when no message could be written', async () => {
    env.api.message.mockRejectedValue(new Error('down'));
    const user = await open(parcel());
    await user.click(lead().getByRole('button', { name: 'Write to the customer' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not write the message'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

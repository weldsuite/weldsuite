/**
 * The custom fields editor (ADR PASS-012): adding, moving and removing
 * fields, where focus goes after each, and the one announcement of a move.
 */

import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomFieldFormValue } from '@weldsuite/app-api-client/schemas/weldpass-templates';

vi.mock('@weldsuite/i18n/client', () => ({
  // Keys echo back with their params, so labels and announcements are visible.
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));

import { CustomFieldsEditor } from './custom-fields-editor';

const k = (key: string) => `weldpass.passwords.customFields.${key}`;

function Harness({
  initial,
  withValues = true,
  max,
}: Readonly<{ initial: CustomFieldFormValue[]; withValues?: boolean; max?: number }>) {
  const [fields, setFields] = useState(initial);
  return (
    <>
      <CustomFieldsEditor fields={fields} onChange={setFields} withValues={withValues} max={max} />
      <div data-testid="order">{fields.map((field) => field.label).join(',')}</div>
    </>
  );
}

const three: CustomFieldFormValue[] = [
  { id: 'a', label: 'Host', kind: 'text', value: 'db.acme.test' },
  { id: 'b', label: 'Port', kind: 'text', value: '5432' },
  { id: 'c', label: 'Secret', kind: 'hidden', value: 's3cret' },
];

const order = () => screen.getByTestId('order').textContent;

beforeAll(() => {
  // Radix Select needs pointer capture, which jsdom lacks.
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
});

describe('CustomFieldsEditor', () => {
  it('adds an empty text field and puts focus in its label', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[]} />);

    await user.click(screen.getByRole('button', { name: k('add') }));

    const label = screen.getByRole('textbox', { name: k('label') });
    expect(label).toHaveValue('');
    expect(label).toHaveFocus();
  });

  it('moves a field, keeps what it holds and focus on the button, and says so once', async () => {
    const user = userEvent.setup();
    render(<Harness initial={three} />);

    const down = screen.getByRole('button', { name: `${k('moveDown')} {"label":"Host"}` });
    await user.click(down);

    expect(order()).toBe('Port,Host,Secret');
    expect(screen.getByRole('status')).toHaveTextContent(
      `${k('moved')} {"label":"Host","position":2,"count":3}`,
    );
    expect(screen.getByRole('button', { name: `${k('moveDown')} {"label":"Host"}` })).toHaveFocus();
    expect(screen.getByDisplayValue('db.acme.test')).toBeInTheDocument();
  });

  it('hands focus to the other arrow when a field reaches the end', async () => {
    const user = userEvent.setup();
    render(<Harness initial={three} />);

    await user.click(screen.getByRole('button', { name: `${k('moveDown')} {"label":"Port"}` }));

    expect(order()).toBe('Host,Secret,Port');
    expect(screen.getByRole('button', { name: `${k('moveDown')} {"label":"Port"}` })).toBeDisabled();
    expect(screen.getByRole('button', { name: `${k('moveUp')} {"label":"Port"}` })).toHaveFocus();
  });

  it('removes a field and moves focus to the next one', async () => {
    const user = userEvent.setup();
    render(<Harness initial={three} />);

    await user.click(screen.getByRole('button', { name: `${k('remove')} {"label":"Port"}` }));

    expect(order()).toBe('Host,Secret');
    expect(screen.getByRole('button', { name: `${k('remove')} {"label":"Secret"}` })).toHaveFocus();
  });

  it('masks a hidden value until it is shown', async () => {
    const user = userEvent.setup();
    render(<Harness initial={three} />);

    const secret = screen.getByDisplayValue('s3cret');
    expect(secret).toHaveAttribute('type', 'password');
    const show = screen.getByRole('button', { name: `${k('show')} {"label":"Secret"}` });
    expect(show).toHaveAttribute('aria-pressed', 'false');

    await user.click(show);
    expect(secret).toHaveAttribute('type', 'text');
  });

  it('edits a template without values', () => {
    render(<Harness initial={three.map((field) => ({ ...field, value: '' }))} withValues={false} />);
    expect(screen.getAllByRole('textbox', { name: k('label') })).toHaveLength(3);
    expect(screen.queryByLabelText('Host')).not.toBeInTheDocument();
  });

  it('stops adding at the limit and says why', () => {
    render(<Harness initial={three} max={3} />);
    expect(screen.getByRole('button', { name: k('add') })).toBeDisabled();
    expect(screen.getByText(`${k('limit')} {"max":3}`)).toBeInTheDocument();
  });

  it('edits each kind of value with the input that suits it', () => {
    render(
      <Harness
        initial={[
          { id: 'm', label: 'Key', kind: 'multiline', value: 'line 1\nline 2' },
          { id: 'u', label: 'Admin', kind: 'url', value: 'https://acme.test' },
          { id: 'e', label: 'Owner', kind: 'email', value: 'it@acme.test' },
          { id: 'p', label: 'Hotline', kind: 'phone', value: '+31 20 123' },
          { id: 'd', label: 'Expires', kind: 'date', value: '2027-01-31' },
        ]}
      />,
    );

    expect(screen.getByLabelText('Key').tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText('Admin')).toHaveAttribute('inputmode', 'url');
    expect(screen.getByLabelText('Owner')).toHaveAttribute('inputmode', 'email');
    expect(screen.getByLabelText('Hotline')).toHaveAttribute('type', 'tel');
    expect(screen.getByLabelText('Expires')).toHaveAttribute('type', 'date');
  });

  it('changes a field and its kind', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[{ id: 'a', label: '', kind: 'text', value: '' }]} />);

    await user.type(screen.getByRole('textbox', { name: k('label') }), 'Port');
    await user.type(screen.getByLabelText('Port'), '5432');

    expect(order()).toBe('Port');
    expect(screen.getByLabelText('Port')).toHaveValue('5432');

    await user.click(screen.getByRole('combobox', { name: `${k('kind')}: Port` }));
    await user.click(await screen.findByRole('option', { name: k('kinds.multiline') }));
    expect(screen.getByLabelText('Port').tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText('Port')).toHaveValue('5432');
  });

  it('fills a hidden value from the generator and shows it', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[{ id: 'c', label: 'Secret', kind: 'hidden', value: '' }]} />);

    const open = screen.getByRole('button', { name: 'weldpass.passwords.generator.open' });
    await user.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.generator.use' }));

    const secret = screen.getByLabelText('Secret');
    expect(secret).toHaveAttribute('type', 'text');
    expect((secret as HTMLInputElement).value.length).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: 'weldpass.passwords.generator.use' }),
    ).not.toBeInTheDocument();
  });

  it('shows the errors it is given, tied to their inputs', () => {
    render(
      <CustomFieldsEditor
        fields={[{ id: 'd', label: '', kind: 'date', value: 'soon' }]}
        onChange={() => undefined}
        errors={() => ({ label: 'Enter a label.', value: 'Use YYYY-MM-DD.' })}
      />,
    );

    const label = screen.getByRole('textbox', { name: k('label') });
    expect(label).toHaveAttribute('aria-invalid', 'true');
    expect(label).toHaveAccessibleDescription('Enter a label.');
    expect(screen.getByLabelText(k('unnamed'))).toHaveAccessibleDescription('Use YYYY-MM-DD.');
  });
});

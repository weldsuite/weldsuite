/**
 * The custom fields editor (ADR PASS-012): adding, moving and removing
 * fields, where focus goes after each, and the one announcement of a move.
 */

import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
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
});

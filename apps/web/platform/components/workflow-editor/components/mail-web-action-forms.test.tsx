import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { getMissingRequiredFields } from '@weldsuite/ui/components/workflow-canvas';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
// The variable picker is its own component; a plain text field stands in for it here.
vi.mock('./localized-variable-input', () => ({
  VariableInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

import { ActionConfigForm } from './action-config-form';
import { getConfigSummary, type NodeSummaryLabels } from '../lib/node-summary';

const fields = en.weldconnect.actionConfigForm;

function change(actionType: string, config: Record<string, unknown>, role: string, index: number, value: string) {
  const onChange = vi.fn();
  render(<ActionConfigForm actionType={actionType} config={config} onChange={onChange} />);
  fireEvent.change(screen.getAllByRole(role)[index]!, { target: { value } });
  return onChange;
}

describe('the email and web page steps', () => {
  it('Read Email asks for the email and says what it gives', () => {
    const onChange = change('read_email', {}, 'textbox', 0, '{{trigger.recordId}}');
    expect(onChange).toHaveBeenCalledWith({ emailId: '{{trigger.recordId}}' });
    expect(screen.getByText(fields.mailWebFields.readOutputHint)).toBeInTheDocument();
  });

  it.each([
    [0, { emailId: 'new' }],
    [1, { subject: 'new' }],
    [2, { body: 'new' }],
  ])('Reply to Email writes field %i', (index, changed) => {
    const config = { emailId: 'msg_1', body: 'Hello' };
    expect(change('reply_email', config, 'textbox', index, 'new')).toHaveBeenCalledWith({ ...config, ...changed });
  });

  it('Read Web Pages shows a list as lines and keeps its number', () => {
    const urls = ['https://a.test', 'https://b.test'];
    const onChange = change('read_web_pages', { urls }, 'spinbutton', 0, '9000');
    expect(screen.getByRole('textbox')).toHaveValue('https://a.test\nhttps://b.test');
    expect(onChange).toHaveBeenCalledWith({ urls, maxCharacters: 9000 });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://c.test' } });
    expect(onChange).toHaveBeenLastCalledWith({ urls: 'https://c.test' });
  });

  it('Read Web Pages goes back to the default when the number is cleared', () => {
    const onChange = change('read_web_pages', { urls: 'x', maxCharacters: 9000 }, 'spinbutton', 0, '');
    expect(onChange).toHaveBeenCalledWith({ urls: 'x', maxCharacters: undefined });
  });

  it('say on their card what they work on, and what is missing', () => {
    expect(getMissingRequiredFields('read_email', {})).toEqual([{ labelKey: 'emailToRead' }]);
    expect(getMissingRequiredFields('reply_email', {})).toEqual([{ labelKey: 'emailToAnswer' }, { labelKey: 'replyText' }]);
    expect(getMissingRequiredFields('read_web_pages', { urls: [] })).toEqual([{ labelKey: 'webPages' }]);
    expect(getMissingRequiredFields('read_web_pages', { urls: ['https://a.test'] })).toEqual([]);
    const labels = {} as NodeSummaryLabels;
    expect(getConfigSummary('read_email', { emailId: 'msg_1' }, labels)).toBe('msg_1');
    expect(getConfigSummary('reply_email', { body: 'Thanks' }, labels)).toBe('Thanks');
    expect(getConfigSummary('read_web_pages', { urls: 'https://a.test' }, labels)).toBe('https://a.test');
  });
});

import { describe, expect, it } from 'vitest';
import {
  SAVED_REPLY_VARIABLES,
  buildSavedReplyVariables,
  remainingPlaceholders,
  savedReplyVariableHint,
} from './saved-reply-variables';

describe('buildSavedReplyVariables', () => {
  it('passes every advertised variable when all are known', () => {
    const variables = buildSavedReplyVariables({
      customerName: 'Jane Doe',
      customerEmail: 'jane@example.com',
      agentName: 'Sam Agent',
      agentFirstName: 'Sam',
      conversationId: 'conv_1',
      conversationNumber: 42,
    });
    const flat = Object.entries(variables).flatMap(([group, values]) =>
      Object.keys(values as Record<string, string>).map((key) => `${group}.${key}`),
    );
    expect(flat.sort()).toEqual([...SAVED_REPLY_VARIABLES].sort());
    expect(variables).toMatchObject({ conversation: { number: '42' }, customer: { firstName: 'Jane' } });
  });

  it('leaves out what is unknown instead of sending an empty string', () => {
    const variables = buildSavedReplyVariables({ customerName: '', customerEmail: null, conversationId: 'conv_1' });
    expect(variables).toEqual({ conversation: { id: 'conv_1' } });
  });

  it('joins the contact first and last name, trimmed', () => {
    const variables = buildSavedReplyVariables({ customerFirstName: ' Jane ', customerLastName: ' Doe ', customerName: 'ignored' });
    expect(variables).toEqual({ customer: { name: 'Jane Doe', firstName: 'Jane' } });
  });

  it('uses the first name alone when there is no last name', () => {
    expect(buildSavedReplyVariables({ customerFirstName: 'e2e-visitor', customerLastName: '' })).toEqual({
      customer: { name: 'e2e-visitor', firstName: 'e2e-visitor' },
    });
  });

  it('falls back to the email local part when the conversation has no name', () => {
    const variables = buildSavedReplyVariables({ customerName: null, customerEmail: 'e2e-visitor@example.com' });
    expect(variables).toEqual({
      customer: { name: 'e2e-visitor', firstName: 'e2e-visitor', email: 'e2e-visitor@example.com' },
    });
  });

  it('derives the agent first name from the full name', () => {
    expect(buildSavedReplyVariables({ agentName: 'Sam Agent' })).toEqual({ agent: { name: 'Sam Agent', firstName: 'Sam' } });
  });
});

describe('remainingPlaceholders', () => {
  it('lists each unresolved placeholder once', () => {
    expect(remainingPlaceholders('Hi {{customer.name}}, ticket {{conversation.id}} {{customer.name}}')).toEqual([
      '{{customer.name}}',
      '{{conversation.id}}',
    ]);
  });
  it('is empty when nothing is left', () => {
    expect(remainingPlaceholders('Hi Jane')).toEqual([]);
  });
});

describe('savedReplyVariableHint', () => {
  it('names every variable', () => {
    for (const path of SAVED_REPLY_VARIABLES) expect(savedReplyVariableHint()).toContain(`{{${path}}}`);
  });
});

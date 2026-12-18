import { describe, expect, it } from 'vitest';
import { getDefaultAgentSuggestions } from './agent-chat-input';

describe('getDefaultAgentSuggestions', () => {
  it('offers chips the general assistant can answer from the user\'s own data', () => {
    expect(getDefaultAgentSuggestions()).toEqual([
      "What's on my plate today?",
      'Show my open tasks',
      'Find a contact in the CRM',
    ]);
  });
});
